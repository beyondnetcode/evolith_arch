import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FactsFileError, parseFactsDocument, readFactsFile } from './facts-file';

/**
 * C-22 — `validate --facts`. A declared-facts document that is wrong must be
 * REFUSED, never ignored: a run that silently drops the facts is exactly as
 * uncovered as one that never received them, while the caller believes otherwise.
 */
describe('facts-file · C-22', () => {
  it('returns an EvaluationFacts document unchanged', () => {
    const doc = { satellite: { branchProtection: { requiredReviews: 2 } }, tenantId: 'acme' };
    expect(parseFactsDocument(JSON.stringify(doc), 'f.json')).toEqual(doc);
  });

  it('accepts an empty object (nothing declared)', () => {
    expect(parseFactsDocument('{}', 'f.json')).toEqual({});
  });

  it('refuses invalid JSON', () => {
    expect(() => parseFactsDocument('{satellite', 'f.json')).toThrow(FactsFileError);
    expect(() => parseFactsDocument('{satellite', 'f.json')).toThrow(/not valid JSON/);
  });

  it.each(['[]', '"x"', '3', 'null'])('refuses a document that is not an object: %s', (text) => {
    expect(() => parseFactsDocument(text, 'f.json')).toThrow(/must be a JSON object/);
  });

  it('REFUSES AN UNKNOWN KEY, so a typo cannot drop every declared fact', () => {
    expect(() => parseFactsDocument('{"satelite": {"x": 1}}', 'f.json')).toThrow(/unknown key\(s\) 'satelite'/);
  });

  it.each([
    ['satellite', '[]', /'satellite' must be an object/],
    ['gate', '"x"', /'gate' must be an object/],
    ['evidence', '{}', /'evidence' must be an array/],
    ['waiver', '1', /'waiver' must be an array/],
    ['tenantId', '1', /'tenantId' must be a string/],
    ['evaluationDate', '{}', /'evaluationDate' must be a string/],
  ])('refuses a mistyped %s', (key, value, message) => {
    expect(() => parseFactsDocument(`{"${key}": ${value}}`, 'f.json')).toThrow(message);
  });

  it.each([
    ['{"waiver": [{}]}', /'waiver\[0\]\.criterion' is required/],
    ['{"waiver": [{"criterion": "C1"}]}', /'waiver\[0\]\.status' is required/],
    ['{"evidence": [{"artifact": 7}]}', /'evidence\[0\]\.artifact' must be a string/],
    ['{"evidence": ["prd.md"]}', /'evidence\[0\]' must be an object/],
    ['{"gate": {"mandatoryEvidence": [{}]}}', /'gate\.mandatoryEvidence\[0\]\.artifact' is required/],
    ['{"gate": {"phase": "3"}}', /'gate\.phase' must be a number/],
    ['{"qualityEvidence": [{"calibration": {"sampleSize": "10"}}]}', /'qualityEvidence\[0\]\.calibration\.sampleSize' must be a number/],
    ['{"qualityAdmissibilityPolicy": {"minTruePositiveRate": "0.9"}}', /'qualityAdmissibilityPolicy\.minTruePositiveRate' must be a number/],
  ])('REFUSES A MALFORMED ENTRY, so it never reaches OPA: %s', (text, message) => {
    expect(() => parseFactsDocument(text, 'f.json')).toThrow(message);
  });

  it('accepts well-formed nested entries unchanged', () => {
    const doc = {
      gate: { phase: 3, mandatoryEvidence: [{ artifact: 'prd.md' }], blockingCriteria: [{ criterion: 'C1' }] },
      evidence: [{ artifact: 'prd.md', status: 'approved' }],
      waiver: [{ criterion: 'C1', status: 'approved', expirationDate: '2027-01-01' }],
      qualityEvidence: [{ source: 's', calibration: { truePositiveRate: 0.9, sampleSize: 10 } }],
      qualityAdmissibilityPolicy: { minTruePositiveRate: 0.8 },
    };
    expect(parseFactsDocument(JSON.stringify(doc), 'f.json')).toEqual(doc);
  });

  it('reads a file from disk', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c22-'));
    const file = path.join(dir, 'facts.json');
    fs.writeFileSync(file, JSON.stringify({ satellite: { a: 1 } }));
    expect(readFactsFile(file)).toEqual({ satellite: { a: 1 } });
  });

  it('refuses a file that does not exist, naming the path', () => {
    const missing = path.join(os.tmpdir(), 'c22-does-not-exist', 'facts.json');
    expect(() => readFactsFile(missing)).toThrow(FactsFileError);
    expect(() => readFactsFile(missing)).toThrow(/cannot be read \(ENOENT\)/);
  });
});
