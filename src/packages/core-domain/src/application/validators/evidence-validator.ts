import * as path from 'node:path';
import { IFileSystem, ILogger } from '../../domain/interfaces';
import { PhaseGateDefinition, EvidenceRequirement, EvidenceValidationResult } from './phase-gate-validator.types';
import yaml from 'yaml';
import { resolveArtifactPath } from './artifact-path-resolver';
import { readArtifactPathOverrides } from './satellite-contract';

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
        validationMessage: `Artifact not found: ${artifactPath}`,
        required: true,
      };
    }

    let schemaValid = true;
    if (evidence.schemaRef) {
      schemaValid = await this.validateSchema(evidence.schemaRef, artifactPath, projectPath);
    }

    const validationMessage = schemaValid
      ? `Artifact found and valid: ${artifactPath}`
      : `Artifact found but schema validation failed: ${artifactPath}`;

    return {
      artifact: evidence.artifact,
      passed: exists && schemaValid,
      found: true,
      schemaValid,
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

  private async validateSchema(schemaRef: string, artifactPath: string, _projectPath: string): Promise<boolean> {
    try {
      const schemaPath = path.join(path.dirname(this.rulesetPath), schemaRef);
      if (!await this.fs.exists(schemaPath)) {
        this.logger.warn(`Schema file not found: ${schemaPath}`);
        return false;
      }

      const schemaContent = await this.fs.readFile(schemaPath);
      const artifactContent = await this.fs.readFile(artifactPath);
      if (!artifactContent || artifactContent.trim().length === 0) return false;

      const schema = JSON.parse(schemaContent) as object;
      const artifact = JSON.parse(artifactContent) as object;

      const { default: Ajv } = await import('ajv');
      const { default: addFormats } = await import('ajv-formats');
      const ajv = new Ajv({ strict: false, allErrors: true });
      addFormats(ajv);
      const validate = ajv.compile(schema);
      const valid = validate(artifact);

      if (!valid && validate.errors) {
        const summary = validate.errors.slice(0, 3).map((e: any) => `${e.instancePath} ${e.message}`).join('; ');
        this.logger.warn(`Schema validation failed for ${artifactPath}: ${summary}`);
      }

      return Boolean(valid);
    } catch (err: unknown) {
      this.logger.warn(`Schema validation error: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
}
