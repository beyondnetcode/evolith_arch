import * as path from 'node:path';
import { IFileSystem, ILogger } from '../../domain/interfaces';
import { PhaseGateDefinition, EvidenceRequirement, EvidenceValidationResult } from './phase-gate-validator.types';
import yaml from 'yaml';
import { resolveArtifactPath } from './artifact-path-resolver';
import { readArtifactPathOverrides } from './satellite-contract';
import { probeRulesetsLocation } from '../paths/rulesets-location';

/**
 * A field value that records an open decision instead of the value itself.
 * Artifacts mark them in the satellite's own language, so both are accepted.
 *
 * Two sets, because they answer different questions:
 *  - UNAMBIGUOUS markers flag a field even when the schema accepts the value: a
 *    `type: string` field holding "TBD — decision required" is schema-valid but
 *    not decided, and letting it through would pass an incomplete artifact.
 *  - The BROAD set adds words that are also legitimate values elsewhere
 *    (`"Pending"` is an enum value in prd.schema.json), so it only reclassifies a
 *    value the schema has already rejected.
 */
const UNAMBIGUOUS_PENDING_MARKER = /^\s*(TBD|TBC|to be (decided|defined|confirmed)|por (decidir|definir|confirmar))\b/i;
const PENDING_MARKER = /^\s*(TBD|TBC|TODO|pending|pendiente|to be (decided|defined|confirmed)|por (decidir|definir|confirmar))\b/i;

/** Leading YAML frontmatter block of a Markdown document. */
const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Outcome of checking one artifact against its schema. */
interface SchemaCheck {
  valid: boolean;
  status: 'valid' | 'invalid' | 'pending';
  /** Human-readable reason, already prefixed for the validation message. */
  detail?: string;
  pendingFields?: string[];
  /**
   * What AJV said about the artifact, independent of the gate's verdict. A
   * free-text field may accept a TBD marker, so an artifact can be
   * schema-valid and still pending; reporting `schemaValid: false` for it
   * would read as a schema error. Absent when no schema was evaluated.
   */
  schemaValid?: boolean;
  /** The parsed artifact (JSON document or Markdown frontmatter), when it was read. */
  data?: unknown;
}

export class EvidenceValidator {
  /** C-02 — `spec.artifacts.paths` per satellite root, read once per run. */
  private readonly artifactOverrides = new Map<string, Record<string, string>>();

  constructor(
    private readonly fs: IFileSystem,
    private readonly logger: ILogger,
    private readonly rulesetPath: string,
    /** Optional path to the Evolith Core repository, used as template fallback */
    private readonly corePath?: string
  ) {}

  async validateEvidence(gate: PhaseGateDefinition, projectPath: string): Promise<EvidenceValidationResult[]> {
    await this.primeArtifactOverrides(projectPath);
    const results: EvidenceValidationResult[] = [];

    for (const evidence of gate.mandatoryEvidence) {
      const result = await this.validateSingleEvidence(evidence, projectPath);
      results.push(result);
    }

    return results;
  }

  private async validateSingleEvidence(evidence: EvidenceRequirement, projectPath: string): Promise<EvidenceValidationResult> {
    const artifactPath = this.resolveArtifactPath(evidence.artifact, projectPath);
    const exists = await this.fs.exists(artifactPath);

    if (!exists) {
      return {
        artifact: evidence.artifact,
        passed: false,
        found: false,
        schemaValid: false,
        evidenceStatus: 'missing',
        validationMessage: `Artifact not found: ${artifactPath}`,
        required: true,
      };
    }

    if (!evidence.schemaRef) {
      const statusGap = evidence.status ? await this.checkRequiredStatus(evidence.status, artifactPath) : undefined;
      if (statusGap) return { artifact: evidence.artifact, passed: false, found: true, schemaValid: true, evidenceStatus: 'pending', validationMessage: `${statusGap}: ${artifactPath}`, required: true };
      return {
        artifact: evidence.artifact,
        passed: true,
        found: true,
        schemaValid: true,
        evidenceStatus: 'valid',
        validationMessage: `Artifact found and valid: ${artifactPath}`,
        required: true,
      };
    }

    let check = await this.validateSchema(evidence.schemaRef, artifactPath);
    // The gate may require a lifecycle status (gate F1: PRD `status: Approved`).
    // A schema-valid Draft used to pass, so the business sign-off was never checked.
    if (check.valid && evidence.status) {
      const actual = statusOf(check.data);
      if (!sameStatus(actual, evidence.status)) {
        check = { valid: false, status: 'pending', schemaValid: true, detail: `status is ${actual ?? 'not set'}, ${evidence.status} required` };
      }
    }

    let validationMessage: string;
    if (check.valid) {
      validationMessage = `Artifact found and valid: ${artifactPath}`;
    } else if (check.status === 'pending' && !check.pendingFields?.length) {
      validationMessage = `Artifact found but not signed off: ${artifactPath} — ${check.detail}`;
    } else if (check.status === 'pending') {
      validationMessage = `Artifact found but has ${check.pendingFields?.length ?? 0} pending decision(s) (TBD): ${artifactPath} — ${check.detail}`;
    } else {
      validationMessage = `Artifact found but schema validation failed: ${artifactPath}${check.detail ? ` — ${check.detail}` : ''}`;
    }

    return {
      artifact: evidence.artifact,
      passed: check.valid,
      found: true,
      schemaValid: check.schemaValid ?? check.valid,
      evidenceStatus: check.status,
      ...(check.pendingFields?.length ? { pendingFields: check.pendingFields } : {}),
      validationMessage,
      required: true,
    };
  }

  /**
   * Resolves the filesystem path for an artifact.
   *
   * Delegates to the shared {@link resolveArtifactPath} cascade in
   * `artifact-path-resolver` — the single source of truth for the
   * satellite-native-first / Core-template-fallback ordering.
   */
  resolveArtifactPath(artifact: string, satelliteBasePath: string): string {
    return resolveArtifactPath(artifact, satelliteBasePath, { corePath: this.corePath, overrides: this.artifactOverrides.get(satelliteBasePath) });
  }

  /**
   * C-02 — read the satellite's declared artifact locations
   * (`spec.artifacts.paths` in its `evolith.yaml`) so that
   * {@link resolveArtifactPath} honours them. Idempotent per satellite root;
   * an absent or unreadable manifest declares nothing and the Core defaults
   * apply.
   */
  async primeArtifactOverrides(satelliteBasePath: string): Promise<void> {
    if (this.artifactOverrides.has(satelliteBasePath)) return;
    let declared: Record<string, string> = {};
    const manifest = path.join(satelliteBasePath, 'evolith.yaml');
    try {
      if (await this.fs.exists(manifest)) {
        declared = readArtifactPathOverrides(yaml.parse(await this.fs.readFile(manifest)));
      }
    } catch (error) {
      this.logger.warn(`Could not read spec.artifacts.paths from ${manifest}: ${(error as Error).message}`);
    }
    this.artifactOverrides.set(satelliteBasePath, declared);
  }

  /**
   * Locates `schemaRef` — a path relative to the ruleset's `sdlc/` directory, e.g.
   * `../schema/prd.schema.json`.
   *
   * The ruleset corpus lives at `<core>/rulesets` in the published package and at
   * `<core>/src/rulesets` in the Core monorepo, where `<core>/rulesets` also exists
   * but is the satellite-side agents directory. The corpus root is therefore found
   * by content ({@link probeRulesetsLocation}), not by the legacy `rulesetPath`,
   * which only fits the first layout. `rulesetPath` stays as the last candidate so
   * callers that construct the validator without a core path keep working.
   */
  private async resolveSchemaPath(schemaRef: string): Promise<{ path?: string; tried: string[] }> {
    const candidates: string[] = [];
    if (this.corePath) {
      const { rulesetsRoot } = await probeRulesetsLocation(this.corePath, this.fs, path.sep);
      if (rulesetsRoot) candidates.push(path.join(rulesetsRoot, 'sdlc', schemaRef));
    }
    candidates.push(path.join(path.dirname(this.rulesetPath), schemaRef));

    const tried = Array.from(new Set(candidates));
    for (const candidate of tried) {
      if (await this.fs.exists(candidate)) return { path: candidate, tried };
    }
    return { tried };
  }

  /**
   * Reads the schema-bearing part of an artifact: the whole document for JSON,
   * the YAML frontmatter for Markdown (the body is free prose and is not
   * validated). Returns an error string instead of throwing so the reason
   * reaches the gate's violation message.
   */
  /** For an artifact with no schema: the reason it misses the required status, or undefined when it has it. */
  private async checkRequiredStatus(required: string, artifactPath: string): Promise<string | undefined> {
    const content = await this.fs.readFile(artifactPath);
    const { data } = await this.readArtifactData(artifactPath, content ?? '');
    const actual = statusOf(data);
    return sameStatus(actual, required) ? undefined : `Artifact found but not signed off — status is ${actual ?? 'not set'}, ${required} required`;
  }

  private async readArtifactData(artifactPath: string, content: string): Promise<{ data?: unknown; error?: string }> {
    if (/\.(md|markdown)$/i.test(artifactPath)) {
      const match = FRONTMATTER.exec(content);
      if (!match) {
        return {
          error: 'the Markdown artifact has no YAML frontmatter; its schema fields must be declared in a leading `---` block',
        };
      }
      try {
        const { parse } = await import('yaml');
        const data: unknown = parse(match[1]);
        if (data === null || typeof data !== 'object' || Array.isArray(data)) {
          return { error: 'the YAML frontmatter is not a mapping of fields' };
        }
        return { data };
      } catch (err: unknown) {
        return { error: `the YAML frontmatter does not parse: ${err instanceof Error ? err.message : String(err)}` };
      }
    }
    try {
      return { data: JSON.parse(content) };
    } catch (err: unknown) {
      return { error: `the artifact is not valid JSON: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  private async validateSchema(schemaRef: string, artifactPath: string): Promise<SchemaCheck> {
    try {
      const schemaPath = await this.resolveSchemaPath(schemaRef);
      if (!schemaPath.path) {
        this.logger.warn(`Schema file not found: ${schemaRef} (tried: ${schemaPath.tried.join(', ')})`);
        return { valid: false, status: 'invalid', detail: `schema ${schemaRef} not found (tried: ${schemaPath.tried.join(', ')})` };
      }

      const schemaContent = await this.fs.readFile(schemaPath.path);
      const artifactContent = await this.fs.readFile(artifactPath);
      if (!artifactContent || artifactContent.trim().length === 0) {
        return { valid: false, status: 'invalid', detail: 'the artifact is empty' };
      }

      const artifact = await this.readArtifactData(artifactPath, artifactContent);
      if (artifact.error) return { valid: false, status: 'invalid', detail: artifact.error };

      const schema = JSON.parse(schemaContent) as object;
      const { default: Ajv } = await import('ajv');
      const { default: addFormats } = await import('ajv-formats');
      const ajv = new Ajv({ strict: false, allErrors: true });
      addFormats(ajv);
      const validate = ajv.compile(schema);
      const schemaValid = validate(artifact.data);
      const errors = schemaValid ? [] : validate.errors ?? [];
      // An error is a pending decision when the offending value is a TBD marker:
      // the author knows the field and has not decided it yet. The gate still
      // fails — an undecided NFR is an unmet requirement — but the report can tell
      // "decide these" apart from "this artifact is malformed".
      const pending = new Set<string>(markedLeaves(artifact.data, UNAMBIGUOUS_PENDING_MARKER));
      const malformed: string[] = [];
      for (const e of errors) {
        const value = valueAt(artifact.data, e.instancePath);
        if (typeof value === 'string' && PENDING_MARKER.test(value)) {
          pending.add(e.instancePath);
        } else {
          malformed.push(describeError(e));
        }
      }
      const pendingFields = [...pending].sort();

      if (malformed.length === 0 && pendingFields.length === 0) return { valid: true, status: 'valid', data: artifact.data };
      if (malformed.length === 0) {
        return { valid: false, status: 'pending', schemaValid, pendingFields, detail: `decide ${pendingFields.join(', ')}` };
      }

      const summary = malformed.slice(0, 5).join('; ') + (malformed.length > 5 ? `; … (${malformed.length} errors)` : '');
      this.logger.warn(`Schema validation failed for ${artifactPath}: ${summary}`);
      return {
        valid: false,
        status: 'invalid',
        ...(pendingFields.length ? { pendingFields } : {}),
        detail: summary + (pendingFields.length ? `; also pending: ${pendingFields.join(', ')}` : ''),
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Schema validation error: ${msg}`);
      return { valid: false, status: 'invalid', detail: msg };
    }
  }
}

/** JSON Pointers of every string leaf matching `marker`. */
function markedLeaves(node: unknown, marker: RegExp, pointer = ''): string[] {
  if (typeof node === 'string') return marker.test(node) ? [pointer] : [];
  if (node === null || typeof node !== 'object') return [];
  const out: string[] = [];
  for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
    out.push(...markedLeaves(child, marker, `${pointer}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`));
  }
  return out;
}

/** Value at a JSON Pointer (`/a/0/b`), or undefined. */
function valueAt(root: unknown, pointer: string): unknown {
  if (!pointer) return root;
  let node: unknown = root;
  for (const raw of pointer.split('/').slice(1)) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

/** One ajv error as `<path> <message>`, naming the property for required/additional errors. */
function describeError(e: { instancePath: string; message?: string; keyword: string; params: Record<string, unknown> }): string {
  const where = e.instancePath || '/';
  if (e.keyword === 'required') return `${where} must have required property '${String(e.params.missingProperty)}'`;
  if (e.keyword === 'additionalProperties') return `${where} must NOT have additional property '${String(e.params.additionalProperty)}'`;
  return `${where} ${e.message ?? e.keyword}`;
}

/** `metadata.status` (the PRD/registry shape) or a top-level `status`. */
function statusOf(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const d = data as { status?: unknown; metadata?: { status?: unknown } };
  const value = d.metadata?.status ?? d.status;
  return typeof value === 'string' ? value : undefined;
}

function sameStatus(actual: string | undefined, required: string): boolean {
  return actual !== undefined && actual.trim().toLowerCase() === required.trim().toLowerCase();
}
