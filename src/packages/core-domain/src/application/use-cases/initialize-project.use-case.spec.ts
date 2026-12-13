/**
 * GT-595 follow-on — `evolith init` must produce a repository that can pass its
 * own governance on the first run.
 *
 * GIT-08 gained a real handler in the config-shaped slice, and the first thing it
 * reported was that the scaffold mandates Conventional Commits and enforces them
 * with nothing. These tests assert the three legs GIT-08's handler actually reads
 * — config, installed package, and something that runs it — rather than just
 * "a file was written".
 *
 * The sibling half of that finding, MTN-05, is deliberately NOT here: it is not a
 * scaffold gap. See `rule-applicability.integration.spec.ts`.
 */

import { IFileSystem } from '../../domain/interfaces';
import { InitializeProjectUseCase } from './initialize-project.use-case';
import { hasEvolithReadmeSection } from '../services/project-scaffolder.service';

const catalogLoader = {
  loadRuntimeCatalog: () => [{ id: 'typescript' }, { id: 'python' }, { id: 'dotnet' }],
  getMonorepoOptions: () => [{ id: 'nx' }],
  getArchitecturePatterns: () => [{ id: 'clean' }],
} as any;

/** A real in-memory tree: the devDependency merge needs write→read to round-trip. */
function memoryFs() {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const fs = {
    files,
    dirs,
    exists: async (p: string) => files.has(p) || dirs.has(p),
    existsSync: (p: string) => files.has(p) || dirs.has(p),
    readFile: async (p: string) => {
      const content = files.get(p);
      if (content === undefined) throw new Error(`ENOENT: ${p}`);
      return content;
    },
    readJson: async (p: string) => JSON.parse(await fs.readFile(p)),
    writeFile: async (p: string, content: string) => { files.set(p, content); },
    writeJson: async (p: string, content: unknown) => { files.set(p, JSON.stringify(content, null, 2)); },
    ensureDir: async (p: string) => { dirs.add(p); },
    readdir: async () => [],
    readdirNames: async () => [],
    stat: async () => ({ isDirectory: () => false, isFile: () => true }),
    remove: async (p: string) => { files.delete(p); },
  };
  return fs as unknown as IFileSystem & typeof fs;
}

const INPUT = {
  name: 'my-sat',
  runtime: 'typescript',
  monorepo: 'nx',
  architecture: 'clean',
  database: 'postgres',
  apiProtocol: 'rest',
  ciCd: 'github-actions',
  observability: 'otel',
  features: ['adr', 'hooks', 'acl'],
  agents: [],
};

async function init(overrides: Partial<typeof INPUT> = {}) {
  const fs = memoryFs();
  const result = await new InitializeProjectUseCase(fs, catalogLoader).execute(
    { ...INPUT, ...overrides } as any,
    '/tmp',
  );
  expect(result.success).toBe(true);
  return { fs, result, root: `/tmp/${(overrides.name ?? INPUT.name)}` };
}

describe('InitializeProjectUseCase · the name is a directory, not a path (CWE-22)', () => {
  it.each(['../escape', 'a/b', '..', '.hidden', '-flag', 'nul\0byte', ''])(
    'refuses %j before writing anything',
    async (name) => {
      const fs = memoryFs();
      const result = await new InitializeProjectUseCase(fs, catalogLoader).execute({ ...INPUT, name } as any, '/tmp');
      expect(result.success).toBe(false);
      expect(result.errors[0]).toMatch(/not a valid directory name/);
      expect(fs.dirs.size).toBe(0);
      expect(fs.files.size).toBe(0);
    },
  );

  it('names the .csproj after the validated directory, never a second read of input.name', async () => {
    const { fs, root } = await init({ name: 'Billing.Api', runtime: 'dotnet' });
    expect(fs.files.has(`${root}/Billing.Api.csproj`)).toBe(true);
  });

  it('keeps accepting the dotted and dashed names npm does', async () => {
    const { root } = await init({ name: 'acme.billing-api_v2' });
    expect(root).toBe('/tmp/acme.billing-api_v2');
  });

  it('scaffolds with the name the guard checked, even if the request object changes its answer afterwards', async () => {
    // The guard reads `input.name` once. Every later read must see the SAME string,
    // not a fresh read of a caller-controlled object: a getter that answers "fine"
    // to the guard and "../escape" to the scaffolder is the shape of a TOCTOU, and
    // it is also the flow CodeQL reported (alert #226: `${projectDir}/${input.name}.csproj`).
    let reads = 0;
    const shifty = Object.defineProperty({ ...INPUT, runtime: 'dotnet' }, 'name', {
      enumerable: true,
      get: () => (reads++ === 0 ? 'honest' : '../escape'),
    });
    const fs = memoryFs();
    const result = await new InitializeProjectUseCase(fs, catalogLoader).execute(shifty as any, '/tmp');
    expect(result.success).toBe(true);
    const written = [...fs.files.keys()];
    expect(written).toContain('/tmp/honest/honest.csproj');
    expect(written.some((f) => f.includes('..'))).toBe(false);
    expect(result.artifacts.every((a) => a.startsWith('honest/'))).toBe(true);
  });
});

describe('InitializeProjectUseCase · GIT-08 — the scaffold enforces what it mandates', () => {
  it('writes a commitlint config carrying the commit types GIT-08 names', async () => {
    const { fs, root } = await init();

    const config = fs.files.get(`${root}/commitlint.config.mjs`);
    expect(config).toBeDefined();
    expect(config).toContain('@commitlint/config-conventional');
    // GIT-08's own `pattern` enumerates exactly these seven.
    for (const type of ['feat', 'fix', 'docs', 'style', 'refactor', 'test', 'chore']) {
      expect(config).toContain(`"${type}"`);
    }
  });

  it('declares the commitlint package, because a config nothing installs cannot run', async () => {
    // This is the GT-623 failure mode the handler encodes: a check that is
    // present, absent from node_modules, and therefore passes by shrugging.
    const { fs, root } = await init();

    const pkg = JSON.parse(fs.files.get(`${root}/package.json`)!);
    expect(pkg.devDependencies['@commitlint/cli']).toBeDefined();
    expect(pkg.devDependencies['@commitlint/config-conventional']).toBeDefined();
  });

  it('merges into the runtime scaffold\'s devDependencies instead of replacing them', async () => {
    const { fs, root } = await init();

    const pkg = JSON.parse(fs.files.get(`${root}/package.json`)!);
    expect(pkg.devDependencies.typescript).toBe('^5.0.0');
    expect(pkg.devDependencies.jest).toBe('^29.0.0');
    expect(pkg.name).toBe('my-sat');
  });

  it('installs a commit-msg hook that FAILS when commitlint is missing, never skips', async () => {
    const { fs, root } = await init();

    const hook = fs.files.get(`${root}/.husky/commit-msg`);
    expect(hook).toBeDefined();
    expect(hook).toContain('commitlint --edit');
    // `--no-install` is the whole point: without it npx would fetch-or-skip and
    // the hook would exit zero on a repository with no commitlint at all.
    expect(hook).toContain('--no-install');
    expect(hook).not.toMatch(/else/);
  });

  it('reports every artifact it wrote, exactly once', async () => {
    const { result } = await init();

    expect(result.artifacts).toContain('my-sat/commitlint.config.mjs');
    expect(result.artifacts).toContain('my-sat/.husky/commit-msg');
    expect(result.artifacts.filter(a => a === 'my-sat/package.json')).toHaveLength(1);
  });

  it('says so when nothing will run the config, rather than pretending it is enforced', async () => {
    const { fs, result, root } = await init({ features: ['adr'] });

    expect(fs.files.has(`${root}/commitlint.config.mjs`)).toBe(true);
    expect(fs.files.has(`${root}/.husky/commit-msg`)).toBe(false);
    expect(result.warnings.join('\n')).toMatch(/hooks.*not selected|not selected.*hook/i);
  });

  it('does not warn when the hook is installed', async () => {
    const { result } = await init();
    expect(result.warnings.join('\n')).not.toMatch(/commitlint/i);
  });

  it.each(['python', 'dotnet'])(
    'gives a %s satellite the tooling package.json GIT-08 reads',
    async (runtime) => {
      // commitlint is a Node tool; a polyglot repo that adopts it carries a
      // tooling-only package.json. Emitting the config without one would leave
      // GIT-08 failing for every runtime that is not Node.
      const { fs, root } = await init({ runtime, features: ['adr'] });

      expect(fs.files.has(`${root}/commitlint.config.mjs`)).toBe(true);
      const pkg = JSON.parse(fs.files.get(`${root}/package.json`)!);
      expect(pkg.private).toBe(true);
      expect(pkg.devDependencies['@commitlint/cli']).toBeDefined();
    },
  );
});

describe('InitializeProjectUseCase · standard satellite taxonomy', () => {
  // Imported lazily so this block reads on its own: the list is the contract.
  const { SATELLITE_TAXONOMY } = jest.requireActual('../services/satellite-taxonomy');

  it('creates every taxonomy directory with a bilingual README', async () => {
    const { fs, root } = await init();

    for (const entry of SATELLITE_TAXONOMY) {
      expect(fs.dirs.has(`${root}/${entry.path}`)).toBe(true);
      expect(fs.files.get(`${root}/${entry.path}/README.md`)).toContain('[Español](./README.es.md)');
      expect(fs.files.get(`${root}/${entry.path}/README.es.md`)).toContain('[English](./README.md)');
    }
  });

  it('includes the directories TAX-06 requires of a satellite', async () => {
    const paths = SATELLITE_TAXONOMY.map((e: { path: string }) => e.path);
    // `src/` comes from the runtime scaffold; the other two from the taxonomy.
    expect(paths).toEqual(expect.arrayContaining(['tests', 'docs']));
    const { fs, root } = await init();
    expect(fs.dirs.has(`${root}/src`)).toBe(true);
  });

  it('writes the DECISIONS.md pair INH-04/INH-06 read at the satellite root', async () => {
    const { fs, root } = await init();
    expect(fs.files.get(`${root}/DECISIONS.md`)).toContain('INH-06');
    expect(fs.files.get(`${root}/DECISIONS.es.md`)).toContain('[English](./DECISIONS.md)');
  });

  it('creates the folders the phase gates read their deliverables from', async () => {
    const { fs, root } = await init();
    for (const dir of ['docs/architecture', 'docs/quality', 'docs/releases', 'reference/architecture/adrs', '.evolith']) {
      expect(fs.dirs.has(`${root}/${dir}`)).toBe(true);
    }
  });

  it('never fabricates gate evidence: folders whose existence IS the evidence stay absent', async () => {
    const { fs, root } = await init();
    for (const dir of ['.github/workflows', 'coverage', 'observability', 'docs/documentation-delta']) {
      expect(fs.dirs.has(`${root}/${dir}`)).toBe(false);
      expect([...fs.files.keys()].some(f => f.startsWith(`${root}/${dir}/`))).toBe(false);
    }
  });

  it('reports the taxonomy READMEs as artifacts and fingerprints them', async () => {
    const { fs, result, root } = await init();
    expect(result.artifacts).toContain('my-sat/docs/README.md');
    const manifest = JSON.parse(fs.files.get(`${root}/.evolith/scaffold-manifest.json`)!);
    expect(manifest.files['docs/README.md']).toBeDefined();
  });
});

describe('InitializeProjectUseCase · never overwrites an existing repository', () => {
  async function initOver(existing: Record<string, string>, overrides: Partial<typeof INPUT> = {}) {
    const fs = memoryFs();
    const root = '/tmp/my-sat';
    for (const [rel, content] of Object.entries(existing)) fs.files.set(`${root}/${rel}`, content);
    const result = await new InitializeProjectUseCase(fs, catalogLoader).execute({ ...INPUT, ...overrides } as any, '/tmp');
    expect(result.success).toBe(true);
    return { fs, result, root };
  }

  it('keeps an existing README and appends the Evolith section once', async () => {
    const original = '# Suite NFS\n\nOur own README.\n';
    const { fs, result, root } = await initOver({ 'README.md': original });

    const readme = fs.files.get(`${root}/README.md`)!;
    expect(readme.startsWith(original)).toBe(true);
    expect(readme).toContain('<!-- evolith:satellite -->');
    expect(readme).toContain('## Evolith governance');
    expect(result.merged).toContain('README.md');
    // A merged README is the tenant's file: never an artifact, never fingerprinted.
    expect(result.artifacts).not.toContain('my-sat/README.md');
    const manifest = JSON.parse(fs.files.get(`${root}/.evolith/scaffold-manifest.json`)!);
    expect(manifest.files['README.md']).toBeUndefined();
  });

  it('does not append a second section to a README written by CLI 1.3.2 (no marker)', async () => {
    const legacyEn = '# my-sat\n\n> Bilingual navigation: [Español](./README.es.md)\n\n## Overview\n\nThis repository follows Evolith governance standards.\n';
    const legacyEs = '# my-sat\n\n> Navegación bilingüe: [English](./README.md)\n\n## Descripción General\n\nEste repositorio sigue los estándares de gobernanza de Evolith.\n';
    const { fs, result, root } = await initOver({ 'README.md': legacyEn, 'README.es.md': legacyEs });
    expect(fs.files.get(`${root}/README.md`)).toBe(legacyEn);
    expect(fs.files.get(`${root}/README.es.md`)).toBe(legacyEs);
    expect(result.merged).not.toContain('README.md');
    expect(result.preserved).toEqual(expect.arrayContaining(['README.md', 'README.es.md']));
  });

  it.each([
    '## Evolith governance',
    '### Gobernanza Evolith',
    '## Evolith',
    '## Gobernanza de Evolith',
  ])('keeps a README that already has an equivalent "%s" heading untouched', async heading => {
    const original = `# Suite\n\n${heading}\n\nWe are governed.\n`;
    const { fs, result, root } = await initOver({ 'README.md': original });
    expect(fs.files.get(`${root}/README.md`)).toBe(original);
    expect(result.merged).not.toContain('README.md');
  });

  it('still appends the section when Evolith is only mentioned in passing', () => {
    expect(hasEvolithReadmeSection('# Suite\n\nWe plan to adopt Evolith later.\n## Evolith-free zone notes\n')).toBe(false);
    expect(hasEvolithReadmeSection('<!-- evolith:satellite -->')).toBe(true);
  });

  it('is idempotent: a second run changes nothing and creates nothing', async () => {
    const { fs } = await init();
    const before = new Map(fs.files);
    before.delete('/tmp/my-sat/.evolith/scaffold-manifest.json');

    const second = await new InitializeProjectUseCase(fs, catalogLoader).execute(INPUT as any, '/tmp');
    expect(second.success).toBe(true);
    expect(second.artifacts.filter(a => !a.endsWith('scaffold-manifest.json'))).toEqual([]);
    expect(second.merged).toEqual([]);
    for (const [file, content] of before) expect(fs.files.get(file)).toBe(content);
  });

  it('does not overwrite evolith.yaml, configs or taxonomy READMEs that already exist', async () => {
    const { fs, result, root } = await initOver({
      'evolith.yaml': '{"product":{"name":"mine","phase":"phase-2"}}',
      'commitlint.config.mjs': 'export default { mine: true };\n',
      'tsconfig.json': '{"compilerOptions":{"strict":false}}',
      'docs/README.md': '# My docs\n',
    });

    expect(fs.files.get(`${root}/evolith.yaml`)).toContain('phase-2');
    expect(fs.files.get(`${root}/commitlint.config.mjs`)).toContain('mine: true');
    expect(fs.files.get(`${root}/tsconfig.json`)).toContain('"strict":false');
    expect(fs.files.get(`${root}/docs/README.md`)).toBe('# My docs\n');
    expect(result.preserved).toEqual(expect.arrayContaining(['evolith.yaml', 'commitlint.config.mjs', 'tsconfig.json', 'docs/README.md']));
    expect(result.warnings.join('\n')).toMatch(/Kept \d+ existing file/);
  });

  it('keeps every field of an existing package.json and only adds what GIT-08 needs', async () => {
    const { fs, result, root } = await initOver({
      'package.json': JSON.stringify({ name: 'suite', version: '3.1.0', scripts: { test: 'vitest' }, devDependencies: { vitest: '^2.0.0' } }),
    });

    const pkg = JSON.parse(fs.files.get(`${root}/package.json`)!);
    expect(pkg.name).toBe('suite');
    expect(pkg.version).toBe('3.1.0');
    expect(pkg.scripts.test).toBe('vitest');
    expect(pkg.scripts.validate).toBe('evolith validate');
    expect(pkg.devDependencies.vitest).toBe('^2.0.0');
    expect(pkg.devDependencies['@commitlint/cli']).toBeDefined();
    expect(pkg.devDependencies.jest).toBeUndefined();
    expect(result.merged).toContain('package.json');
  });
});
