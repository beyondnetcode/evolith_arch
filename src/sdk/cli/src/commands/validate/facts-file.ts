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

/**
 * The shape of each field the policies read, so a malformed entry such as
 * `{"waiver":[{}]}` is refused here (exit 3) instead of reaching OPA. `!` marks
 * a required field; a nested object or array of objects carries its own shape.
 */
type Shape = { readonly [field: string]: 'string' | 'string!' | 'number' | Shape | readonly [Shape] };

const SHAPES: { readonly [K in keyof EvaluationFacts]?: Shape | readonly [Shape] } = {
  gate: {
    phase: 'number',
    mandatoryEvidence: [{ artifact: 'string!' }],
    blockingCriteria: [{ criterion: 'string!' }],
  },
  evidence: [{ artifact: 'string!', status: 'string' }],
  waiver: [{ criterion: 'string!', status: 'string!', expirationDate: 'string' }],
  qualityEvidence: [
    {
      source: 'string',
      dimension: 'string',
      determinism: 'string',
      calibration: {
        truePositiveRate: 'number',
        trueNegativeRate: 'number',
        measuredAt: 'string',
        sampleSize: 'number',
        method: 'string',
        labelledBy: 'string',
      },
    },
  ],
  qualityAdmissibilityPolicy: {
    minTruePositiveRate: 'number',
    minTrueNegativeRate: 'number',
    maxCalibrationAgeDays: 'number',
  },
};

/** The first way `value` breaks `shape`, as a sentence naming its path; `null` when it fits. */
function checkShape(value: unknown, shape: Shape | readonly [Shape], at: string): string | null {
  if (Array.isArray(shape)) {
    if (!Array.isArray(value)) return `'${at}' must be an array`;
    for (const [i, entry] of value.entries()) {
      const why = checkShape(entry, shape[0], `${at}[${i}]`);
      if (why) return why;
    }
    return null;
  }
  if (!isPlainObject(value)) return `'${at}' must be an object`;
  for (const [field, rule] of Object.entries(shape as Shape)) {
    const why = checkField(value[field], rule, `${at}.${field}`);
    if (why) return why;
  }
  return null;
}

function checkField(value: unknown, rule: Shape[string], at: string): string | null {
  if (typeof rule !== 'string') return value === undefined ? null : checkShape(value, rule, at);
  const required = rule.endsWith('!');
  if (value === undefined) return required ? `'${at}' is required` : null;
  const type = required ? rule.slice(0, -1) : rule;
  return typeof value === type ? null : `'${at}' must be a ${type}`;
}

/** Parse and check an `EvaluationFacts` document. Throws `FactsFileError` with the reason. */
export function parseFactsDocument(text: string, source: string): EvaluationFacts {
  const fail = (why: string): never => {
    throw new FactsFileError(`--facts ${source}: ${why}`);
  };
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    return fail(`not valid JSON (${(err as Error).message})`);
  }
  if (!isPlainObject(doc)) return fail('the document must be a JSON object (an EvaluationFacts document)');
  const unknown = Object.keys(doc).filter((k) => !(EVALUATION_FACTS_KEYS as readonly string[]).includes(k));
  if (unknown.length) {
    fail(
      `unknown key(s) ${unknown.map((k) => `'${k}'`).join(', ')}; ` +
        `an EvaluationFacts document accepts ${EVALUATION_FACTS_KEYS.join(', ')}`,
    );
  }
  for (const key of ['satellite', 'context'] as const) {
    if (doc[key] !== undefined && !isPlainObject(doc[key])) fail(`'${key}' must be an object`);
  }
  for (const key of ['tenantId', 'evaluationDate'] as const) {
    if (doc[key] !== undefined && typeof doc[key] !== 'string') fail(`'${key}' must be a string`);
  }
  for (const [key, shape] of Object.entries(SHAPES)) {
    const why = doc[key] === undefined || !shape ? null : checkShape(doc[key], shape, key);
    if (why) fail(why);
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
