import {
  collectCoverageFacts,
  CoverageReportError,
  detectFormat,
  globToRegExp,
  parseCobertura,
  parseCoverageReport,
  parseIstanbulSummary,
  parseLayerSpec,
  parseLcov,
  relativeToRoot,
} from './coverage-facts';

const LCOV = [
  'TN:',
  'SF:/repo/src/domain/order.ts',
  'DA:1,1',
  'DA:2,0',
  'LF:4',
  'LH:3',
  'end_of_record',
  'SF:src/api/orders.controller.ts',
  'DA:1,1',
  'DA:2,0',
  'end_of_record',
].join('\n');

const COBERTURA = `<?xml version="1.0"?>
<coverage line-rate="0.5">
  <sources><source>/repo</source></sources>
  <packages><package name="Domain"><classes>
    <class name="Order" filename="src/Domain/Order.cs" line-rate="0.5">
      <lines><line number="1" hits="2"/><line number="2" hits="0"/></lines>
    </class>
    <class name="Order+Line" filename="src/Domain/Order.cs" line-rate="1">
      <lines><line number="2" hits="1"/><line number="3" hits="0"/></lines>
    </class>
  </classes></package></packages>
</coverage>`;

describe('ADR-0133 · coverage report readers', () => {
  it('recognises the format by content, not by file name', () => {
    expect(detectFormat(LCOV)).toBe('lcov');
    expect(detectFormat(COBERTURA)).toBe('cobertura');
    expect(detectFormat('{"total":{}}')).toBe('istanbul-summary');
    expect(detectFormat('<html></html>')).toBeNull();
    expect(detectFormat('hello')).toBeNull();
  });

  it('lcov: LF/LH when present, else the DA lines', () => {
    expect(parseLcov(LCOV)).toEqual([
      { file: '/repo/src/domain/order.ts', total: 4, covered: 3 },
      { file: 'src/api/orders.controller.ts', total: 2, covered: 1 },
    ]);
  });

  it('Istanbul summary: one entry per file, the total skipped', () => {
    const text = JSON.stringify({
      total: { lines: { total: 10, covered: 5 } },
      '/repo/src/app/use-case.ts': { lines: { total: 10, covered: 5 } },
      broken: { statements: {} },
    });
    expect(parseIstanbulSummary(text)).toEqual([{ file: '/repo/src/app/use-case.ts', total: 10, covered: 5 }]);
    expect(() => parseIstanbulSummary('{')).toThrow(CoverageReportError);
  });

  it('Cobertura: a file split over classes counts each line once, covered if any class hit it', () => {
    expect(parseCobertura(COBERTURA)).toEqual([{ file: '/repo/src/Domain/Order.cs', total: 3, covered: 2 }]);
  });

  it('refuses an unrecognised report or one with no source file', () => {
    expect(() => parseCoverageReport('<html/>')).toThrow(/unrecognised coverage report/);
    expect(() => parseCoverageReport('{}')).toThrow(/lists no source file/);
  });
});

describe('ADR-0133 · layers', () => {
  it('parses --layer and refuses an unknown layer or a missing glob', () => {
    expect(parseLayerSpec('domain=src/domain/**')).toEqual({ layer: 'domain', glob: 'src/domain/**' });
    expect(() => parseLayerSpec('core=src/**')).toThrow(/unknown layer 'core'/);
    expect(() => parseLayerSpec('domain=')).toThrow(/expected <layer>=<glob>/);
    expect(() => parseLayerSpec('src/**')).toThrow(/expected <layer>=<glob>/);
  });

  it('globs: ** crosses directories, * stays in one, dots are literal', () => {
    expect(globToRegExp('src/**/Domain/**').test('src/a/b/Domain/x/Order.cs')).toBe(true);
    expect(globToRegExp('src/**/Domain/**').test('src/Domain/Order.cs')).toBe(true);
    expect(globToRegExp('src/*.ts').test('src/a/b.ts')).toBe(false);
    expect(globToRegExp('src/*.ts').test('src/bxts')).toBe(false);
  });

  it('report paths are made relative to the satellite root', () => {
    expect(relativeToRoot('/repo/src/a.ts', '/repo')).toBe('src/a.ts');
    expect(relativeToRoot('./src/a.ts', '/repo')).toBe('src/a.ts');
    expect(relativeToRoot('src\\Domain\\a.cs', '/repo')).toBe('src/Domain/a.cs');
  });
});

describe('ADR-0133 · collectCoverageFacts', () => {
  const report = [
    { file: '/repo/src/domain/order.ts', total: 100, covered: 96 },
    { file: '/repo/src/application/place-order.ts', total: 100, covered: 80 },
    { file: '/repo/src/api/orders.controller.ts', total: 50, covered: 25 },
    { file: '/repo/src/infra/db.ts', total: 0, covered: 0 },
  ];

  it('measures each declared layer and business logic as domain ∪ application', () => {
    const got = collectCoverageFacts(
      report,
      [
        { layer: 'domain', glob: 'src/domain/**' },
        { layer: 'application', glob: 'src/application/**' },
        { layer: 'api', glob: 'src/api/**' },
        { layer: 'infrastructure', glob: 'src/infra/**' },
      ],
      '/repo',
    );
    expect(got.testing).toEqual({ domainCoverage: 96, applicationCoverage: 80, apiCoverage: 50, businessLogicCoverage: 88 });
    expect(got.omitted).toEqual([
      { facet: 'testing.infrastructureCoverage', reason: 'no file of the report with executable lines matches --layer infrastructure' },
    ]);
    expect(got.summary).toMatchObject({ files: 4, percent: 80.4 });
  });

  it('emits the fact at full precision; only the summary is rounded (79.995% is below 80)', () => {
    const got = collectCoverageFacts(
      [{ file: '/repo/src/domain/a.ts', total: 20000, covered: 15999 }],
      [{ layer: 'domain', glob: 'src/domain/**' }],
      '/repo',
    );
    expect(got.testing.businessLogicCoverage).toBeCloseTo(79.995, 10);
    expect(got.testing.businessLogicCoverage).toBeLessThan(80);
    expect(got.summary.layers.businessLogic.percent).toBe(80);
  });

  it('a layer nobody declared is omitted, never inferred from folder names', () => {
    const got = collectCoverageFacts(report, [], '/repo');
    expect(got.testing).toEqual({});
    expect(got.omitted.map((o) => o.facet)).toEqual([
      'testing.domainCoverage',
      'testing.applicationCoverage',
      'testing.infrastructureCoverage',
      'testing.apiCoverage',
      'testing.businessLogicCoverage',
    ]);
  });

  it('a file matched by both business layers counts once in business logic', () => {
    const got = collectCoverageFacts(
      report,
      [
        { layer: 'domain', glob: 'src/**' },
        { layer: 'application', glob: 'src/application/**' },
      ],
      '/repo',
    );
    expect(got.summary.layers.businessLogic).toMatchObject({ files: 4, lines: 250, covered: 201 });
  });
});
