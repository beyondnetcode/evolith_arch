import * as fs from 'node:fs';
import type { EvaluationFacts } from '@beyondnet/evolith-core-domain/domain/satellite-manifest';

/**
 * C-22 — `validate --facts <file>`: the facts a satellite DECLARES about itself
 * that the Core cannot observe (branch protection, CI gate configuration,
 * tenancy, DORA numbers…), as an `EvaluationFacts` document.
 *
 * The validator already accepted them (`declared.facts`, GT-688/GT-694) and every
 * `needs-supplied-facts` skip told the user to "supply it through
 * `facts.satellite`", but no `validate` path could: this file is that channel.
 *
 * A malformed document is the caller's input being wrong, so it is refused
 * (exit 3) rather than ignored: a typo such as `satelite` silently dropping
 * every declared fact would leave the run exactly as uncovered as before while
 * the caller believed otherwise.
 */
export class FactsFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FactsFileError';
  }
}

/** The top-level keys of `EvaluationFacts`; anything else is refused as a likely typo. */
export const EVALUATION_FACTS_KEYS: readonly (keyof EvaluationFacts)[] = [
  'context',
  'gate',
  'evidence',
  'waiver',
  'satellite',
  'tenantId',
  'evaluationDate',
  'qualityEvidence',
  'qualityAdmissibilityPolicy',
];

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parse and check an `EvaluationFacts` document. Throws `FactsFileError` with the reason. */
export function parseFactsDocument(text: string, source: string): EvaluationFacts {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    throw new FactsFileError(`--facts ${source}: not valid JSON (${(err as Error).message})`);
  }
  if (!isPlainObject(doc)) {
    throw new FactsFileError(`--facts ${source}: the document must be a JSON object (an EvaluationFacts document)`);
  }
  const unknown = Object.keys(doc).filter((k) => !(EVALUATION_FACTS_KEYS as readonly string[]).includes(k));
  if (unknown.length) {
    throw new FactsFileError(
      `--facts ${source}: unknown key(s) ${unknown.map((k) => `'${k}'`).join(', ')}; ` +
        `an EvaluationFacts document accepts ${EVALUATION_FACTS_KEYS.join(', ')}`,
    );
  }
  for (const key of ['satellite', 'context', 'gate', 'qualityAdmissibilityPolicy'] as const) {
    if (doc[key] !== undefined && !isPlainObject(doc[key])) {
      throw new FactsFileError(`--facts ${source}: '${key}' must be an object`);
    }
  }
  for (const key of ['evidence', 'waiver', 'qualityEvidence'] as const) {
    if (doc[key] !== undefined && !Array.isArray(doc[key])) {
      throw new FactsFileError(`--facts ${source}: '${key}' must be an array`);
    }
  }
  for (const key of ['tenantId', 'evaluationDate'] as const) {
    if (doc[key] !== undefined && typeof doc[key] !== 'string') {
      throw new FactsFileError(`--facts ${source}: '${key}' must be a string`);
    }
  }
  return doc as EvaluationFacts;
}

/** Read `path` and return its `EvaluationFacts`. Throws `FactsFileError` when it is missing or malformed. */
export function readFactsFile(path: string): EvaluationFacts {
  let text: string;
  try {
    text = fs.readFileSync(path, 'utf8');
  } catch (err) {
    throw new FactsFileError(`--facts ${path}: cannot be read (${(err as NodeJS.ErrnoException).code ?? (err as Error).message})`);
  }
  return parseFactsDocument(text, path);
}
