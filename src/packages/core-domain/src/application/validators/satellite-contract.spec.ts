/**
 * C-01..C-04 — a satellite contract that can describe a real satellite.
 *
 * The fixture is the shape that motivated the change: a .NET + Nx monorepo
 * whose package workspace lives under `src/`, tests co-located with the code,
 * a Spanish-only documentation taxonomy under `docs/01-concepcion..05-entrega`,
 * and a manifest written in the canonical `apiVersion`/`spec` shape. Before
 * these changes INH-02 failed it (coreRef read at the root), TAX-06/GIT-08/
 * SSDF-PW.4.1 looked for the workspace at the root, the gates asked for
 * `docs/prd.md`, `init` could only write bilingual pairs, and TAX-07/08
 * blocked it for the Core's own ADRs.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yamlLib from 'yaml';
import { IFileSystem } from '../../domain/interfaces';
import {
  normalizeDocumentationLanguages,
  readArtifactPathOverrides,
  readCoreRef,
  readDocumentationLanguages,
  readTestsLayout,
  readWorkspaceRoot,
  installsFromWorkspace,
  readEvidencePath,
  DEFAULT_EVIDENCE_PATH,
  resolveEvidenceDir,
} from './satellite-contract';
import { resolveArtifactPath } from './artifact-path-resolver';
import { EvidenceValidator } from './evidence-validator';
import { GovernanceRuleHandler } from './evaluators/handlers/governance-rule.handler';
import { TaxonomyRuleHandler } from './evaluators/handlers/taxonomy-rule.handler';
import { SsdfRuleHandler } from './evaluators/handlers/ssdf-rule.handler';
import { notApplicableReason } from './rule-applicability';
import { NormalizedRule } from '../../domain/models/normalized-rule';
import { InitializeProjectUseCase } from '../use-cases/initialize-project.use-case';

const SAT = '/sat';
const ctx = { satellitePath: SAT, corePath: '/core' };
const parser = { parse: (c: string) => yamlLib.parse(c), stringify: (d: unknown) => yamlLib.stringify(d) } as never;
const rule = (id: string): NormalizedRule =>
  ({ id, severity: 'MUST', category: 'c', title: id, description: 'd', blocking: true, sourceFile: 's' });

const CANONICAL = `apiVersion: evolith.dev/v1
kind: Satellite
metadata:
  name: sample-dotnet-nx
  phase: F2
spec:
  coreRef:
    version: 1.5.0
    rulesetVersion: 1.5.0
  layout:
    workspaceRoot: src
    tests: colocated
  documentation:
    languages: [es]
  artifacts:
    paths:
      PRD: docs/01-concepcion/prd.es.md
      Test Summary Report: docs/04-validacion/informe-de-pruebas.es.md
  runtime:
    language: CSharp
  sdlc:
    currentPhase: 3
  compliance:
    adrRegistry: [XMS-001]
`;

/** In-memory tree: every file, plus every ancestor directory as existing. */
function tree(files: Record<string, string>): IFileSystem {
  const has = (p: string) => Object.prototype.hasOwnProperty.call(files, p);
  const isDir = (p: string) => Object.keys(files).some(f => f.startsWith(`${p}/`));
  return {
    readFile: async (p: string) => { if (!has(p)) throw new Error(`ENOENT ${p}`); return files[p]; },
    readFileBuffer: async () => Buffer.from(''),
    writeFile: async () => undefined,
    exists: async (p: string) => has(p) || isDir(p),
    existsSync: (p: string) => has(p) || isDir(p),
    readJson: async (p: string) => JSON.parse(files[p]),
    writeJson: async () => undefined,
    mkdir: async () => undefined,
    readdir: async () => [],
    readdirNames: async (p: string) =>
      [...new Set(Object.keys(files).filter(f => f.startsWith(`${p}/`)).map(f => f.slice(p.length + 1).split('/')[0]))],
    copy: async () => undefined,
    ensureDir: async () => undefined,
    ensureFile: async () => undefined,
    stat: async (p: string) => ({ isDirectory: () => isDir(p), isFile: () => has(p) }),
    remove: async () => undefined,
  } as never;
}

/** The sample satellite: .NET + Nx under src/, Spanish docs/01..05, canonical manifest. */
const SAMPLE: Record<string, string> = {
  [`${SAT}/evolith.yaml`]: CANONICAL,
  [`${SAT}/DECISIONS.md`]: '# Decisiones\n',
  [`${SAT}/docs/01-concepcion/prd.es.md`]: '# PRD\n',
  [`${SAT}/docs/04-validacion/informe-de-pruebas.es.md`]: '# Informe\n',
  [`${SAT}/commitlint.config.mjs`]: 'export default {};\n',
  [`${SAT}/package.json`]: JSON.stringify({ private: true, devDependencies: { '@commitlint/cli': '21.2.2' } }),
  [`${SAT}/src/package.json`]: JSON.stringify({ name: 'workspace', private: true }),
  [`${SAT}/src/package-lock.json`]: '{}',
  [`${SAT}/src/nx.json`]: '{}',
  [`${SAT}/src/apps/api/Program.cs`]: '// app',
  [`${SAT}/src/apps/api.Test/ProgramTest.cs`]: '// test',
  [`${SAT}/.github/workflows/ci.yml`]: 'jobs:\n  a:\n    steps:\n      - run: npm ci\n        working-directory: src\n',
};

describe('C-01 · INH-02 reads the canonical spec.coreRef', () => {
  it('reads spec.coreRef first and the legacy root as fallback', () => {
    expect(readCoreRef(yamlLib.parse(CANONICAL))).toMatchObject({ version: '1.5.0', rulesetVersion: '1.5.0', source: 'spec' });
    expect(readCoreRef({ coreRef: { version: '1.0.0', path: '../evolith' } })).toMatchObject({ version: '1.0.0', path: '../evolith', source: 'root' });
    expect(readCoreRef({ spec: { coreRef: { version: '2.0.0' } }, coreRef: { version: '1.0.0' } }).version).toBe('2.0.0');
    expect(readCoreRef({}).source).toBe('none');
  });

  it('a manifest that satisfies the schema passes INH-02 (it failed before C-01)', async () => {
    const res = await new GovernanceRuleHandler(tree(SAMPLE), parser).evaluate(rule('INH-02'), ctx);
    expect(res.result).toBe('passed');
  });

  it('still fails an unpinned canonical manifest', async () => {
    const files = { ...SAMPLE, [`${SAT}/evolith.yaml`]: CANONICAL.replace('version: 1.5.0\n    rulesetVersion', 'rulesetVersion') };
    const res = await new GovernanceRuleHandler(tree(files), parser).evaluate(rule('INH-02'), ctx);
    expect(res.result).toBe('failed');
    expect(res.message).toContain('spec.coreRef.version');
  });
});

describe('C-02 · per-satellite layout and artifact paths', () => {
  it('reads workspaceRoot and refuses paths that escape the satellite', () => {
    expect(readWorkspaceRoot(yamlLib.parse(CANONICAL))).toBe('src');
    expect(readWorkspaceRoot({})).toBe('.');
    for (const bad of ['/etc', '..', '../other', './']) {
      expect(readWorkspaceRoot({ spec: { layout: { workspaceRoot: bad } } })).toBe('.');
    }
    expect(readTestsLayout(yamlLib.parse(CANONICAL))).toBe('colocated');
    expect(readTestsLayout({})).toBe('directory');
  });

  it('TAX-06 evaluates the workspace under src/ and accepts co-located tests', async () => {
    const res = await new TaxonomyRuleHandler(tree({ ...SAMPLE, [`${SAT}/docs/README.md`]: '#' }), parser).evaluate(rule('TAX-06'), ctx);
    expect(res.result).toBe('passed');
  });

  it('TAX-06 still requires tests/ when tests are not declared co-located', async () => {
    const files = { ...SAMPLE, [`${SAT}/evolith.yaml`]: CANONICAL.replace('    tests: colocated\n', '') };
    const res = await new TaxonomyRuleHandler(tree(files), parser).evaluate(rule('TAX-06'), ctx);
    expect(res.result).toBe('failed');
    expect(res.message).toContain('tests');
  });

  it('GIT-08 finds commitlint at the git root of a satellite whose workspace is src/', async () => {
    const res = await new GovernanceRuleHandler(tree(SAMPLE), parser).evaluate(rule('GIT-08'), ctx);
    expect(res.result).toBe('passed');
  });

  it('GIT-08 also accepts commitlint declared in the workspace', async () => {
    const files = { ...SAMPLE };
    delete files[`${SAT}/commitlint.config.mjs`];
    delete files[`${SAT}/package.json`];
    files[`${SAT}/src/commitlint.config.mjs`] = 'export default {};\n';
    files[`${SAT}/src/package.json`] = JSON.stringify({ devDependencies: { '@commitlint/cli': '21.2.2' } });
    const res = await new GovernanceRuleHandler(tree(files), parser).evaluate(rule('GIT-08'), ctx);
    expect(res.result).toBe('passed');
    expect(res.message).toContain('src/commitlint.config.mjs');
  });

  it('SSDF-PW.4.1 judges the product lockfile in the workspace, not a tooling lockfile at the root', async () => {
    const pass = await new SsdfRuleHandler(tree(SAMPLE), parser).evaluate(rule('SSDF-PW.4.1'), ctx);
    expect(pass.result).toBe('passed');
    expect(pass.message).toContain('src/package-lock.json');

    const files = { ...SAMPLE, [`${SAT}/package-lock.json`]: '{}' };
    delete files[`${SAT}/src/package-lock.json`];
    const fail = await new SsdfRuleHandler(tree(files), parser).evaluate(rule('SSDF-PW.4.1'), ctx);
    expect(fail.result).toBe('failed');
    expect(fail.message).toContain('src/package-lock.json');
  });

  it('SSDF-PW.4.1 fails when CI runs npm ci from the git root of a nested workspace', async () => {
    const files = { ...SAMPLE, [`${SAT}/.github/workflows/ci.yml`]: 'jobs:\n  a:\n    steps:\n      - run: npm ci\n' };
    const res = await new SsdfRuleHandler(tree(files), parser).evaluate(rule('SSDF-PW.4.1'), ctx);
    expect(res.result).toBe('failed');
    expect(res.message).toContain('declared workspace `src`');
  });

  it.each([
    ['step working-directory', 'jobs:\n  a:\n    steps:\n      - run: npm ci\n        working-directory: ./src\n', true],
    ['defaults.run working-directory', 'defaults:\n  run:\n    working-directory: "src"\njobs:\n  a:\n    steps:\n      - run: npm ci\n', true],
    ['--prefix', 'jobs:\n  a:\n    steps:\n      - run: npm ci --prefix src\n', true],
    ['npm --prefix ci', 'jobs:\n  a:\n    steps:\n      - run: npm --prefix=src ci\n', true],
    ['cd && npm ci', 'jobs:\n  a:\n    steps:\n      - run: cd src && npm ci\n', true],
    ['root npm ci', 'jobs:\n  a:\n    steps:\n      - run: npm ci\n', false],
    ['another directory', 'jobs:\n  a:\n    steps:\n      - run: npm ci\n        working-directory: srcx\n', false],
    ['no install at all', 'jobs:\n  a:\n    steps:\n      - run: echo hi\n        working-directory: src\n', false],
  ])('installsFromWorkspace · %s', (_label, text, expected) => {
    expect(installsFromWorkspace(text, 'src')).toBe(expected);
  });

  it('installsFromWorkspace · a root workspace accepts any npm ci', () => {
    expect(installsFromWorkspace('run: npm ci', '.')).toBe(true);
  });

  it('a declared artifact path wins over the Core default, undeclared ones keep it', () => {
    const overrides = readArtifactPathOverrides(yamlLib.parse(CANONICAL));
    expect(resolveArtifactPath('PRD', SAT, { corePath: '/core', overrides })).toBe(path.join(SAT, 'docs/01-concepcion/prd.es.md'));
    expect(resolveArtifactPath('Release Notes', SAT, { corePath: '/core', overrides })).toBe(path.join(SAT, 'docs', 'releases', 'release-notes.md'));
    expect(readArtifactPathOverrides({ spec: { artifacts: { paths: { PRD: '../escape.md', X: '/abs', Y: 3 } } } })).toEqual({});
  });

  it('the gate evidence validator finds the PRD where the satellite declares it', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
    const validator = new EvidenceValidator(tree(SAMPLE), logger, '/core/rulesets/sdlc/phase-gates.rules.json', '/core');
    const [prd] = await validator.validateEvidence(
      { mandatoryEvidence: [{ artifact: 'PRD' }] } as never,
      SAT,
    );
    expect(prd.found).toBe(true);
    expect(prd.validationMessage).toContain('docs/01-concepcion/prd.es.md');
  });
});

describe('C-03 · documentation languages', () => {
  it('reads spec.documentation.languages, the legacy root, and defaults to bilingual', () => {
    expect(readDocumentationLanguages(yamlLib.parse(CANONICAL))).toEqual(['es']);
    expect(readDocumentationLanguages({ documentation: { languages: ['en'] } })).toEqual(['en']);
    expect(readDocumentationLanguages({})).toEqual(['en', 'es']);
    expect(normalizeDocumentationLanguages('es')).toEqual(['es']);
    expect(normalizeDocumentationLanguages('en, es,fr')).toEqual(['en', 'es']);
    expect(normalizeDocumentationLanguages(['fr'])).toEqual(['en', 'es']);
  });

  const catalogLoader = {
    loadRuntimeCatalog: () => [{ id: 'dotnet' }, { id: 'nodejs' }],
    getMonorepoOptions: () => [{ id: 'nx' }],
    getArchitecturePatterns: () => [{ id: 'hexagonal' }],
  } as never;

  function memoryFs() {
    const files = new Map<string, string>();
    const dirs = new Set<string>();
    const mfs = {
      files,
      exists: async (p: string) => files.has(p) || dirs.has(p),
      existsSync: (p: string) => files.has(p) || dirs.has(p),
      readFile: async (p: string) => { const c = files.get(p); if (c === undefined) throw new Error(`ENOENT ${p}`); return c; },
      readJson: async (p: string) => JSON.parse(files.get(p) as string),
      writeFile: async (p: string, c: string) => { files.set(p, c); },
      writeJson: async (p: string, c: unknown) => { files.set(p, JSON.stringify(c, null, 2)); },
      ensureDir: async (p: string) => { dirs.add(p); },
      readdir: async () => [],
      readdirNames: async () => [],
      stat: async () => ({ isDirectory: () => false, isFile: () => true }),
      remove: async (p: string) => { files.delete(p); },
    };
    return mfs as unknown as IFileSystem & typeof mfs;
  }

  const INPUT = {
    name: 'sample', runtime: 'dotnet', monorepo: 'nx', architecture: 'hexagonal', database: 'sqlserver',
    apiProtocol: 'rest', ciCd: 'github-actions', observability: 'opentelemetry', features: [], agents: [],
  };

  it('init with languages [es] writes no .es.md and no English text', async () => {
    const mfs = memoryFs();
    const result = await new InitializeProjectUseCase(mfs, catalogLoader).execute({ ...INPUT, languages: ['es'] } as never, '/tmp');
    expect(result.success).toBe(true);
    const written = [...mfs.files.keys()];
    expect(written.filter(f => f.endsWith('.es.md'))).toEqual([]);
    const readme = mfs.files.get('/tmp/sample/README.md') as string;
    expect(readme).toContain('Descripción General');
    expect(readme).not.toMatch(/Overview|Evolith governance|Bilingual navigation|Navegación bilingüe/);
    expect(mfs.files.get('/tmp/sample/DECISIONS.md')).toContain('# Decisiones');
    expect(mfs.files.get('/tmp/sample/docs/README.md')).not.toMatch(/Navegación bilingüe|README\.es\.md/);
    expect(JSON.parse(mfs.files.get('/tmp/sample/evolith.yaml') as string).documentation).toEqual({ languages: ['es'] });
  });

  it('init without languages keeps the bilingual default byte for byte in shape', async () => {
    const mfs = memoryFs();
    await new InitializeProjectUseCase(mfs, catalogLoader).execute(INPUT as never, '/tmp');
    expect(mfs.files.has('/tmp/sample/README.es.md')).toBe(true);
    expect(mfs.files.has('/tmp/sample/DECISIONS.es.md')).toBe(true);
    expect(mfs.files.has('/tmp/sample/docs/README.es.md')).toBe(true);
    expect(JSON.parse(mfs.files.get('/tmp/sample/evolith.yaml') as string).documentation).toBeUndefined();
  });
});

describe('C-04 · TAX-07/08 are Core rules, not applicable to a satellite', () => {
  const corpus = JSON.parse(fs.readFileSync(
    path.join(__dirname, '../../../../../rulesets/cross-cutting/repository-taxonomy.rules.json'), 'utf8',
  )) as { rules: Array<{ id: string; audience?: string }> };

  it.each(['TAX-07', 'TAX-08'])('%s declares audience core and is not applicable to a satellite', (id) => {
    const r = corpus.rules.find(x => x.id === id);
    expect(r?.audience).toBe('core');
    expect(notApplicableReason({ audience: 'core' }, { audience: 'satellite', declaredTopologies: [], sdlcPhase: 3 })).toBe('audience');
  });
});

describe('readEvidencePath (C-19)', () => {
  it.each([
    [undefined, undefined],
    [{ spec: {} }, undefined],
    [{ spec: { evidence: { path: 'reporting/evidence' } } }, 'reporting/evidence'],
    [{ spec: { evidence: { path: './reporting/evidence/' } } }, 'reporting/evidence'],
    [{ spec: { evidence: { path: 'reporting\\evidence' } } }, 'reporting/evidence'],
    [{ spec: { evidence: { path: '/etc/evidence' } } }, undefined],
    [{ spec: { evidence: { path: 'C:/evidence' } } }, undefined],
    [{ spec: { evidence: { path: 'c:\\evidence' } } }, undefined],
    [{ spec: { evidence: { path: '../core/.harness/evidence' } } }, undefined],
    [{ spec: { evidence: { path: '.' } } }, undefined],
    [{ spec: { evidence: { path: 42 } } }, undefined],
  ])('%j → %s', (doc, expected) => {
    expect(readEvidencePath(doc)).toBe(expected);
  });
});

describe('resolveEvidenceDir (C-19)', () => {
  const ctx = { satellitePath: '/sat', corePath: '/core' };
  const parser = { parse: (s: string) => JSON.parse(s) } as never;
  const fsWith = (yaml?: unknown) => ({
    exists: jest.fn(async (p: string) => yaml !== undefined && p === '/sat/evolith.yaml'),
    readFile: jest.fn(async () => JSON.stringify(yaml)),
  }) as never;

  it('uses the Core default when the satellite declares nothing', async () => {
    await expect(resolveEvidenceDir(fsWith(), parser, ctx)).resolves.toEqual({ dir: `/core/${DEFAULT_EVIDENCE_PATH}`, label: DEFAULT_EVIDENCE_PATH });
  });

  it('uses the satellite path when declared', async () => {
    await expect(resolveEvidenceDir(fsWith({ spec: { evidence: { path: 'reporting/evidence' } } }), parser, ctx))
      .resolves.toEqual({ dir: '/sat/reporting/evidence', label: 'reporting/evidence' });
  });
});

describe('Windows drive paths never resolve inside the satellite', () => {
  it('readWorkspaceRoot falls back to the root', () => {
    expect(readWorkspaceRoot({ spec: { layout: { workspaceRoot: 'D:/work' } } })).toBe('.');
  });

  it('readArtifactPathOverrides drops the entry', () => {
    expect(readArtifactPathOverrides({ spec: { artifacts: { paths: { PRD: 'C:/docs/prd.md', ADR: 'docs/adr' } } } })).toEqual({ ADR: 'docs/adr' });
  });
});

