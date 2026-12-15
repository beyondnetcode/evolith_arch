import * as path from 'node:path';
import { parseDocument, isMap } from 'yaml';
import type { IFileSystem } from '../../domain/interfaces';

/**
 * #877 — the single writer of a satellite's lifecycle phase in `evolith.yaml`.
 *
 * Two manifest shapes exist in the wild:
 *  - legacy (`evolith init`): JSON content with `product.phase: "phase-N"`;
 *  - v1 (`evolith docs`): YAML with `spec.sdlc.currentPhase` (usually a number).
 *
 * `metadata.phase` in the v1 shape is the PROGRESSIVE-axis phase (F1/F2/F3),
 * not the lifecycle phase, so it is deliberately never touched here.
 *
 * The file keeps its format (JSON stays JSON, YAML stays YAML with comments),
 * every other key is preserved, and the phase never moves backwards.
 */

export type ManifestShape = 'legacy' | 'v1';
export type ManifestFormat = 'json' | 'yaml';

export type PhasePersistenceStatus =
  | 'written'
  | 'unchanged'
  | 'would-regress'
  | 'missing-manifest'
  | 'unrecognized-phase'
  | 'dry-run';

export interface PhasePersistenceResult {
  status: PhasePersistenceStatus;
  /** Lifecycle phase found before the update, normalized to `phase-N`. */
  previousPhase?: string;
  /** Lifecycle phase requested, normalized to `phase-N`. */
  targetPhase: string;
  shape?: ManifestShape;
  format?: ManifestFormat;
  /** Dotted key that holds (or would hold) the phase. */
  field?: string;
  manifestPath?: string;
}

export interface ApplyPhaseOutcome {
  content: string;
  result: PhasePersistenceResult;
}

/** Parse `phase-N`, `N` or a number into N; undefined otherwise. */
export function parsePhaseNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) return raw;
  if (typeof raw === 'string') {
    const m = /^(?:phase-)?(\d+)$/i.exec(raw.trim());
    if (m) return Number(m[1]);
  }
  return undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function detectShape(root: Record<string, unknown>): ManifestShape {
  if (record(root['spec']) || (typeof root['apiVersion'] === 'string' && typeof root['kind'] === 'string')) {
    return 'v1';
  }
  return 'legacy';
}

/** Read the lifecycle phase a parsed manifest declares, normalized to `phase-N`. */
export function readManifestPhase(doc: unknown): string | undefined {
  const root = record(doc);
  if (!root) return undefined;
  const n =
    parsePhaseNumber(record(record(root['spec'])?.['sdlc'])?.['currentPhase']) ??
    parsePhaseNumber(record(root['product'])?.['phase']);
  return n === undefined ? undefined : `phase-${n}`;
}

function encodeLike(existing: unknown, n: number): string | number {
  if (typeof existing === 'string') return /^phase-/i.test(existing.trim()) ? `phase-${n}` : String(n);
  if (typeof existing === 'number') return n;
  return n;
}

function detectJsonIndent(content: string): string | number {
  const m = /^\{\s*\n([ \t]+)\S/.exec(content);
  return m ? m[1] : 2;
}

/**
 * Pure transformation: return the manifest content with the lifecycle phase set
 * to `targetPhase`. The content is returned unchanged when the phase would move
 * backwards, is already current, or the target is not a `phase-N` id.
 */
export function applyPhaseToManifest(content: string, targetPhase: string): ApplyPhaseOutcome {
  const targetN = parsePhaseNumber(targetPhase);
  if (targetN === undefined) {
    return { content, result: { status: 'unrecognized-phase', targetPhase } };
  }
  const target = `phase-${targetN}`;

  const trimmed = content.trimStart();
  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      parsed = undefined;
    }
    const root = record(parsed);
    if (root) return applyToJson(content, root, targetN, target);
  }
  return applyToYaml(content, targetN, target);
}

function decide(
  previousRaw: unknown,
  targetN: number,
): { status: 'written' | 'unchanged' | 'would-regress'; previousPhase?: string } {
  const prevN = parsePhaseNumber(previousRaw);
  const previousPhase = prevN === undefined ? undefined : `phase-${prevN}`;
  if (prevN !== undefined && prevN > targetN) return { status: 'would-regress', previousPhase };
  if (prevN !== undefined && prevN === targetN) return { status: 'unchanged', previousPhase };
  return { status: 'written', previousPhase };
}

function applyToJson(content: string, root: Record<string, unknown>, targetN: number, target: string): ApplyPhaseOutcome {
  const shape = detectShape(root);
  const field = shape === 'v1' ? 'spec.sdlc.currentPhase' : 'product.phase';
  const spec = record(root['spec']);
  const sdlc = record(spec?.['sdlc']);
  const product = record(root['product']);
  const previousRaw = shape === 'v1' ? sdlc?.['currentPhase'] : product?.['phase'];
  const { status, previousPhase } = decide(previousRaw, targetN);
  const base = { previousPhase, targetPhase: target, shape, format: 'json' as const, field };
  if (status !== 'written') return { content, result: { status, ...base } };

  if (shape === 'v1') {
    const nextSdlc = { ...(sdlc ?? {}), currentPhase: encodeLike(previousRaw, targetN) };
    root['spec'] = { ...(spec ?? {}), sdlc: nextSdlc };
  } else {
    root['product'] = { ...(product ?? {}), phase: target };
  }
  const trailing = content.endsWith('\n') ? '\n' : '';
  const next = JSON.stringify(root, null, detectJsonIndent(content)) + trailing;
  return { content: next, result: { status, ...base } };
}

function applyToYaml(content: string, targetN: number, target: string): ApplyPhaseOutcome {
  const doc = parseDocument(content);
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    throw new Error(`evolith.yaml is not a valid mapping: ${doc.errors.map((e) => e.message).join('; ') || 'unexpected root'}`);
  }
  const shape = detectShape(record(doc.toJS()) ?? {});
  const fieldPath = shape === 'v1' ? ['spec', 'sdlc', 'currentPhase'] : ['product', 'phase'];
  const field = fieldPath.join('.');
  const previousRaw = doc.getIn(fieldPath);
  const { status, previousPhase } = decide(previousRaw, targetN);
  const base = { previousPhase, targetPhase: target, shape, format: 'yaml' as const, field };
  if (status !== 'written') return { content, result: { status, ...base } };

  doc.setIn(fieldPath, shape === 'v1' ? encodeLike(previousRaw, targetN) : target);
  return { content: doc.toString(), result: { status, ...base } };
}

/**
 * Read `<cwd>/evolith.yaml`, set the lifecycle phase and write it back.
 * With `dryRun`, compute the outcome but write nothing.
 */
export async function persistManifestPhase(
  fs: Pick<IFileSystem, 'exists' | 'readFile' | 'writeFile'>,
  cwd: string,
  targetPhase: string,
  options: { dryRun?: boolean } = {},
): Promise<PhasePersistenceResult> {
  const manifestPath = path.join(cwd, 'evolith.yaml');
  if (!(await fs.exists(manifestPath))) {
    return { status: 'missing-manifest', targetPhase, manifestPath };
  }
  const content = await fs.readFile(manifestPath);
  const outcome = applyPhaseToManifest(content, targetPhase);
  const result = { ...outcome.result, manifestPath };
  if (result.status !== 'written') return result;
  if (options.dryRun) return { ...result, status: 'dry-run' };
  await fs.writeFile(manifestPath, outcome.content);
  return result;
}

/** One human sentence for a persistence outcome that did not write. */
export function describePhasePersistence(result: PhasePersistenceResult): string | undefined {
  switch (result.status) {
    case 'would-regress':
      return `evolith.yaml declares ${result.previousPhase}; refusing to move ${result.field} back to ${result.targetPhase}.`;
    case 'missing-manifest':
      return `evolith.yaml not found; the phase ${result.targetPhase} was not persisted.`;
    case 'unrecognized-phase':
      return `Phase "${result.targetPhase}" is not a phase-N id; evolith.yaml was not updated.`;
    case 'dry-run':
      return `Dry run: ${result.field} would move from ${result.previousPhase ?? '(unset)'} to ${result.targetPhase}.`;
    default:
      return undefined;
  }
}
