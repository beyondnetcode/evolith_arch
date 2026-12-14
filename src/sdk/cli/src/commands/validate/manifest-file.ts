import * as fs from 'node:fs';
import * as path from 'node:path';
import type { EvaluationFacts } from '@beyondnet/evolith-core-domain/domain/satellite-manifest';
import { parseFactsDocument } from './facts-file';

/**
 * C-22 — `validate --manifest <path>` used to declare a file and never open it:
 * the manifest handed to the pipeline was rebuilt from flags alone, so a
 * `SatelliteManifest` JSON carrying `facts.satellite`, a composition or a phase
 * was silently ignored. This reads it.
 *
 * Every field is optional. `satellitePath` and `corePath` resolve against the
 * manifest's own directory, like any path written in a file.
 */
export class ManifestFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestFileError';
  }
}

export interface ManifestFile {
  readonly satellitePath?: string;
  readonly corePath?: string;
  readonly topologies?: readonly string[];
  readonly phase?: string;
  readonly facts?: EvaluationFacts;
}

const KEYS = ['satellitePath', 'corePath', 'topology', 'topologies', 'phase', 'facts'] as const;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

type Fail = (why: string) => never;

function failer(source: string): Fail {
  return (why: string): never => {
    throw new ManifestFileError(`--manifest ${source}: ${why}`);
  };
}

function parseObject(text: string, fail: Fail): Record<string, unknown> {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    return fail(`not valid JSON (${(err as Error).message})`);
  }
  if (!isPlainObject(doc)) return fail('the document must be a JSON object (a SatelliteManifest)');
  return doc;
}

function checkShape(doc: Record<string, unknown>, fail: Fail): void {
  const unknown = Object.keys(doc).filter((k) => !(KEYS as readonly string[]).includes(k));
  if (unknown.length) {
    fail(`unknown key(s) ${unknown.map((k) => `'${k}'`).join(', ')}; a SatelliteManifest accepts ${KEYS.join(', ')}`);
  }
  for (const key of ['satellitePath', 'corePath', 'topology', 'phase'] as const) {
    if (doc[key] !== undefined && (typeof doc[key] !== 'string' || doc[key] === '')) {
      fail(`'${key}' must be a non-empty string`);
    }
  }
  const list = doc.topologies;
  if (list !== undefined && (!Array.isArray(list) || list.some((t) => typeof t !== 'string' || t === ''))) {
    fail("'topologies' must be an array of non-empty strings");
  }
}

/** GT-688: `topology` is only ever the first member of the composition. */
function resolveTopologies(doc: Record<string, unknown>, fail: Fail): string[] | undefined {
  const topologies = doc.topologies as string[] | undefined;
  const topology = doc.topology as string | undefined;
  if (topology === undefined) return topologies;
  if (!topologies?.length) return [topology];
  if (topologies[0] !== topology) {
    fail(`'topology' (${topology}) must be the first member of 'topologies' (${topologies.join(', ')})`);
  }
  return topologies;
}

function resolveFacts(raw: unknown, source: string, fail: Fail): EvaluationFacts | undefined {
  if (raw === undefined) return undefined;
  try {
    return parseFactsDocument(JSON.stringify(raw), `${source} (facts)`);
  } catch (err) {
    return fail((err as Error).message.replace(/^--facts /, ''));
  }
}

/** Parse and check a `SatelliteManifest` document. Throws `ManifestFileError` with the reason. */
export function parseManifestDocument(text: string, source: string): ManifestFile {
  const fail = failer(source);
  const doc = parseObject(text, fail);
  checkShape(doc, fail);
  const topologies = resolveTopologies(doc, fail);
  const facts = resolveFacts(doc.facts, source, fail);
  const base = path.dirname(path.resolve(source));
  return {
    ...(doc.satellitePath ? { satellitePath: path.resolve(base, doc.satellitePath as string) } : {}),
    ...(doc.corePath ? { corePath: path.resolve(base, doc.corePath as string) } : {}),
    ...(topologies?.length ? { topologies } : {}),
    ...(doc.phase ? { phase: doc.phase as string } : {}),
    ...(facts ? { facts } : {}),
  };
}

/** Read `file` and return its manifest fields. Throws `ManifestFileError` when it is missing or malformed. */
export function readManifestFile(file: string): ManifestFile {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    throw new ManifestFileError(`--manifest ${file}: cannot be read (${(err as NodeJS.ErrnoException).code ?? (err as Error).message})`);
  }
  return parseManifestDocument(text, file);
}

type GivenManifest = {
  readonly satellitePath: string;
  readonly corePath?: string;
  readonly topologies?: readonly string[];
  readonly phase?: string;
  readonly facts?: EvaluationFacts;
};

function checkNoConflict(file: ManifestFile, given: GivenManifest, fail: Fail): void {
  if (file.satellitePath && path.resolve(file.satellitePath) !== path.resolve(given.satellitePath)) {
    fail(`declares satellitePath ${file.satellitePath}, but this run validates ${given.satellitePath}; pass --satellite ${file.satellitePath} or remove the key`);
  }
  if (file.corePath && given.corePath && path.resolve(file.corePath) !== path.resolve(given.corePath)) {
    fail(`declares corePath ${file.corePath}, but this run resolved the Core at ${given.corePath}; pass --core ${file.corePath} or remove the key`);
  }
  if (file.topologies && given.topologies?.length) fail("declares a topology, and so does -t; keep one of them");
  if (file.phase && given.phase) fail('declares a phase, and so does --phase; keep one of them');
  if (file.facts && given.facts) fail('declares facts, and so does --facts; keep one of them');
}

/**
 * Join the file with what the command line said. A field set in BOTH places is
 * refused rather than resolved by a precedence rule the caller cannot see: the
 * two disagreeing silently is the defect this file exists to remove.
 */
export function mergeManifest(
  file: ManifestFile,
  given: GivenManifest,
  source: string,
): { topologies?: readonly string[]; phase?: string; facts?: EvaluationFacts } {
  checkNoConflict(file, given, failer(source));
  const topologies = given.topologies?.length ? given.topologies : file.topologies;
  const phase = given.phase ?? file.phase;
  const facts = given.facts ?? file.facts;
  return {
    ...(topologies?.length ? { topologies } : {}),
    ...(phase ? { phase } : {}),
    ...(facts ? { facts } : {}),
  };
}
