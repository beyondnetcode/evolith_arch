import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ManifestFileError, mergeManifest, parseManifestDocument, readManifestFile } from './manifest-file';

/**
 * C-22 — `validate --manifest <file>` declared a file and never opened it. These
 * pin that it is read, that a wrong file is refused, and that a field given both
 * in the file and on the command line is refused instead of silently resolved.
 */
describe('manifest-file · C-22', () => {
  const src = '/work/sat/manifest.json';

  it('reads the composition, phase and facts', () => {
    const m = parseManifestDocument(
      JSON.stringify({ topologies: ['modular-monolith', 'agentic-ai'], phase: 'construction', facts: { satellite: { ci: {} } } }),
      src,
    );
    expect(m).toEqual({
      topologies: ['modular-monolith', 'agentic-ai'],
      phase: 'construction',
      facts: { satellite: { ci: {} } },
    });
  });

  it('turns a lone topology into a one-member composition', () => {
    expect(parseManifestDocument('{"topology":"modular-monolith"}', src).topologies).toEqual(['modular-monolith']);
  });

  it('refuses a topology that is not the first member of topologies', () => {
    expect(() => parseManifestDocument('{"topology":"b","topologies":["a","b"]}', src)).toThrow(/must be the first member/);
  });

  it('resolves satellitePath and corePath against the manifest directory', () => {
    const m = parseManifestDocument('{"satellitePath":".","corePath":"../core"}', src);
    expect(m.satellitePath).toBe(path.resolve('/work/sat'));
    expect(m.corePath).toBe(path.resolve('/work/core'));
  });

  it.each([
    ['{oops', /not valid JSON/],
    ['[]', /must be a JSON object/],
    ['{"topolgy":"x"}', /unknown key\(s\) 'topolgy'/],
    ['{"phase":3}', /'phase' must be a non-empty string/],
    ['{"topologies":"x"}', /'topologies' must be an array/],
    ['{"facts":{"satelite":{}}}', /unknown key\(s\) 'satelite'/],
  ])('refuses %s', (text, message) => {
    expect(() => parseManifestDocument(text, src)).toThrow(ManifestFileError);
    expect(() => parseManifestDocument(text, src)).toThrow(message);
  });

  it('refuses a file that does not exist', () => {
    expect(() => readManifestFile(path.join(os.tmpdir(), 'c22-none', 'm.json'))).toThrow(/cannot be read \(ENOENT\)/);
  });

  it('reads a file from disk', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c22m-'));
    const file = path.join(dir, 'm.json');
    fs.writeFileSync(file, '{"phase":"qa"}');
    expect(readManifestFile(file)).toEqual({ phase: 'qa' });
  });

  describe('joined with the flags', () => {
    const given = { satellitePath: '/work/sat', corePath: '/work/core' };

    it('takes what only the file declares', () => {
      expect(mergeManifest({ topologies: ['a'], phase: 'qa', facts: { tenantId: 't' } }, given, src)).toEqual({
        topologies: ['a'],
        phase: 'qa',
        facts: { tenantId: 't' },
      });
    });

    it('takes what only the flags declare', () => {
      expect(mergeManifest({}, { ...given, topologies: ['b'], phase: 'design' }, src)).toEqual({ topologies: ['b'], phase: 'design' });
    });

    it.each([
      [{ topologies: ['a'] }, { topologies: ['b'] }, /and so does -t/],
      [{ phase: 'qa' }, { phase: 'design' }, /and so does --phase/],
      [{ facts: {} }, { facts: {} }, /and so does --facts/],
    ])('REFUSES a field given in both places: %j', (file, flags, message) => {
      expect(() => mergeManifest(file, { ...given, ...flags }, src)).toThrow(message);
    });

    it('accepts a satellitePath that names the satellite being validated', () => {
      expect(() => mergeManifest({ satellitePath: '/work/sat' }, given, src)).not.toThrow();
    });

    it('refuses a satellitePath that names another repository', () => {
      expect(() => mergeManifest({ satellitePath: '/elsewhere' }, given, src)).toThrow(/pass --satellite/);
    });

    it('refuses a corePath other than the resolved Core', () => {
      expect(() => mergeManifest({ corePath: '/other-core' }, given, src)).toThrow(/pass --core/);
    });
  });
});
