import { IFileSystem } from '../../domain/interfaces';
import { IPlatformProviders } from '../ports/platform-detection.port';
import { InitProjectInput } from './use-case.types';
import * as path from 'path';
import {
  monolingualRootDocuments,
  renderMonolingualTaxonomyReadme,
  renderTaxonomyReadmes,
  SATELLITE_ROOT_DOCUMENTS,
  SATELLITE_TAXONOMY,
} from './satellite-taxonomy';
import { DEFAULT_DOCUMENTATION_LANGUAGES, normalizeDocumentationLanguages } from '../validators/satellite-contract';

/** C-03 — the single language of a monolingual satellite, or `undefined` when bilingual. */
function singleLanguage(input: { languages?: unknown }): 'en' | 'es' | undefined {
  const langs = normalizeDocumentationLanguages(input.languages);
  return langs.length === 1 ? langs[0] : undefined;
}

/**
 * The commit types GIT-08 itself enumerates, in its own `pattern`. Kept in the
 * same order so the two documents can be diffed by eye.
 */
const CONVENTIONAL_COMMIT_TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'test', 'chore'];

/** Pinned alongside the config, because GIT-08 asserts the tool is installable. */
const COMMITLINT_DEPENDENCIES: Readonly<Record<string, string>> = Object.freeze({
  '@commitlint/cli': '^19.0.0',
  '@commitlint/config-conventional': '^19.0.0',
});

/**
 * Marker appended to a README that existed before `evolith init`, so a second
 * run recognises its own section and leaves the file alone (idempotency).
 */
export const EVOLITH_README_MARKER = '<!-- evolith:satellite -->';

/**
 * Signs that a README already carries an Evolith section even without
 * {@link EVOLITH_README_MARKER}: the README the CLI wrote up to 1.3.2 (whose
 * overview sentence is matched in EN and ES), or a heading that names Evolith
 * governance (`## Evolith governance`, `## Gobernanza Evolith`, `## Evolith`).
 */
const EVOLITH_README_SIGNS: readonly RegExp[] = [
  /This repository follows Evolith governance standards/i,
  /Este repositorio sigue los est[aá]ndares de gobernanza de Evolith/i,
  /^#{1,6}[ \t]+(?:Evolith(?:[ \t]+(?:governance|gobernanza))?|(?:governance|gobernanza)[ \t]+(?:de[ \t]+)?Evolith)[ \t]*#*[ \t]*$/im,
];

/**
 * True when `readme` already has an Evolith section, so `init` must not append
 * another one: the marker, the pre-marker 1.3.2 README, or an equivalent heading.
 */
export function hasEvolithReadmeSection(readme: string): boolean {
  return readme.includes(EVOLITH_README_MARKER) || EVOLITH_README_SIGNS.some(sign => sign.test(readme));
}

/**
 * What one scaffold run did to each path, relative to the project directory.
 *
 *  - `written`: created by this run — the only files fingerprinted in the
 *    scaffold manifest, because only these are pristine Core output;
 *  - `merged`: existed and received an additive change (README section,
 *    package.json devDependencies) — the tenant's content is kept;
 *  - `preserved`: existed and was left byte-for-byte untouched.
 */
export interface ScaffoldOutcome {
  written: string[];
  merged: string[];
  preserved: string[];
}

export class ProjectScaffolderService {
  private readonly fs: IFileSystem;
  private outcome: { written: Set<string>; merged: Set<string>; preserved: Set<string> } = ProjectScaffolderService.emptyOutcome();

  constructor(fs: IFileSystem, private readonly platformProviders?: IPlatformProviders) {
    this.fs = fs;
  }

  private static emptyOutcome() {
    return { written: new Set<string>(), merged: new Set<string>(), preserved: new Set<string>() };
  }

  /** Start a fresh run: forget what a previous `execute` wrote. */
  beginRun(): void {
    this.outcome = ProjectScaffolderService.emptyOutcome();
  }

  /** What this run did, in write order. */
  getOutcome(): ScaffoldOutcome {
    return {
      written: [...this.outcome.written],
      merged: [...this.outcome.merged].filter(p => !this.outcome.written.has(p)),
      preserved: [...this.outcome.preserved].filter(p => !this.outcome.written.has(p) && !this.outcome.merged.has(p)),
    };
  }

  private relativeTo(projectDir: string, file: string): string {
    return file.startsWith(`${projectDir}/`) ? file.slice(projectDir.length + 1) : file;
  }

  /**
   * Write `content` unless the file already exists. `evolith init` runs inside
   * the directory the user is standing in — often an existing repository — so
   * it must never clobber a file it did not create.
   *
   * @returns true when the file was written.
   */
  async writeFileIfAbsent(projectDir: string, file: string, content: string): Promise<boolean> {
    const rel = this.relativeTo(projectDir, file);
    if (await this.fs.exists(file)) {
      this.outcome.preserved.add(rel);
      return false;
    }
    await this.fs.writeFile(file, content);
    this.outcome.written.add(rel);
    return true;
  }

  async writeJsonIfAbsent(projectDir: string, file: string, content: unknown): Promise<boolean> {
    const rel = this.relativeTo(projectDir, file);
    if (await this.fs.exists(file)) {
      this.outcome.preserved.add(rel);
      return false;
    }
    await this.fs.writeJson(file, content);
    this.outcome.written.add(rel);
    return true;
  }

  /**
   * Shallow-merge `defaults` UNDER an existing JSON object: every key the file
   * already has wins; nested objects named in `deepKeys` are merged one level
   * down the same way. Absent file → written as-is.
   */
  private async mergeJson(
    projectDir: string,
    file: string,
    defaults: Record<string, unknown>,
    deepKeys: readonly string[] = [],
  ): Promise<void> {
    const rel = this.relativeTo(projectDir, file);
    if (!(await this.fs.exists(file))) {
      await this.fs.writeJson(file, defaults);
      this.outcome.written.add(rel);
      return;
    }
    const current = await this.fs.readJson<Record<string, unknown>>(file);
    // Start from the tenant's object so its key order survives; only keys it
    // lacks are appended.
    const merged: Record<string, unknown> = { ...current };
    for (const [key, value] of Object.entries(defaults)) {
      if (!(key in merged)) merged[key] = value;
    }
    for (const key of deepKeys) {
      const base = defaults[key] as Record<string, unknown> | undefined;
      const mine = current[key] as Record<string, unknown> | undefined;
      if (base && mine) {
        const nested: Record<string, unknown> = { ...mine };
        for (const [k, v] of Object.entries(base)) if (!(k in nested)) nested[k] = v;
        merged[key] = nested;
      }
    }
    if (JSON.stringify(merged) === JSON.stringify(current)) {
      if (!this.outcome.written.has(rel)) this.outcome.preserved.add(rel);
      return;
    }
    await this.fs.writeJson(file, merged);
    if (!this.outcome.written.has(rel)) this.outcome.merged.add(rel);
  }

  /**
   * Write a README, or — when one already exists — append the Evolith section
   * once, marked with {@link EVOLITH_README_MARKER}, unless the README already
   * has one ({@link hasEvolithReadmeSection}). The original text is kept
   * verbatim above it. Before this, `init` replaced the repository's README.
   */
  private async writeOrMergeReadme(projectDir: string, file: string, full: string, section: string): Promise<void> {
    const rel = this.relativeTo(projectDir, file);
    if (!(await this.fs.exists(file))) {
      await this.fs.writeFile(file, full);
      this.outcome.written.add(rel);
      return;
    }
    const current = await this.fs.readFile(file);
    // Idempotent: a README that already has an Evolith section — marked, or
    // written by the CLI before the marker existed (1.3.2) — is left as is.
    if (hasEvolithReadmeSection(current)) {
      this.outcome.preserved.add(rel);
      return;
    }
    const separator = current.endsWith('\n') ? '\n' : '\n\n';
    await this.fs.writeFile(file, `${current}${separator}${section}`);
    this.outcome.merged.add(rel);
  }

  async scaffoldEvolithYaml(input: InitProjectInput, projectDir: string): Promise<void> {
    const config = {
      coreRef: { version: '1.0.0', path: '../evolith' },
      governance: { version: '1.0.0' },
      product: { name: input.name, type: 'enterprise-application', phase: 'phase-0' },
      tools: {
        runtime: input.runtime,
        monorepo: input.monorepo,
        architecture: input.architecture,
        database: input.database,
        api: input.apiProtocol,
        ci: input.ciCd,
        observability: input.observability,
      },
    };
    const langs = normalizeDocumentationLanguages(input.languages);
    const isDefault = langs.length === DEFAULT_DOCUMENTATION_LANGUAGES.length
      && DEFAULT_DOCUMENTATION_LANGUAGES.every(l => langs.includes(l));
    const manifest = isDefault ? config : { ...config, documentation: { languages: langs } };
    await this.writeJsonIfAbsent(projectDir, `${projectDir}/evolith.yaml`, manifest);
  }

  async scaffoldReadme(input: InitProjectInput, projectDir: string): Promise<void> {
    const readmeEn = `# ${input.name}

> Bilingual navigation: [Español](./README.es.md)

## Overview

This repository follows Evolith governance standards.

## Configuration

| Component | Tool |
|-----------|------|
| Runtime | ${input.runtime} |
| Monorepo | ${input.monorepo} |
| Architecture | ${input.architecture} |
| Database | ${input.database} |
| API | ${input.apiProtocol} |

## Quick Start

\`\`\`bash
evolith validate
evolith sdlc status
\`\`\`
`;

    const readmeEs = `# ${input.name}

> Navegación bilingüe: [English](./README.md)

## Descripción General

Este repositorio sigue los estándares de gobernanza de Evolith.

## Configuración

| Componente | Herramienta |
|------------|-------------|
| Runtime | ${input.runtime} |
| Monorepo | ${input.monorepo} |
| Arquitectura | ${input.architecture} |
| Base de Datos | ${input.database} |
| API | ${input.apiProtocol} |

## Inicio Rápido

\`\`\`bash
evolith validate
evolith sdlc status
\`\`\`
`;

    const sectionEn = `${EVOLITH_README_MARKER}
## Evolith governance

This repository is an Evolith satellite: \`evolith.yaml\` pins its Core and
lifecycle phase, and the standard directory taxonomy (\`docs/\`, \`product/\`,
\`reference/\`, …) holds the documents the framework reads. Each of those
directories has a README describing what belongs there.

\`\`\`bash
evolith validate
evolith sdlc status
\`\`\`
`;
    const sectionEs = `${EVOLITH_README_MARKER}
## Gobernanza Evolith

Este repositorio es un satélite Evolith: \`evolith.yaml\` fija su Core y su fase
del ciclo de vida, y la taxonomía estándar de directorios (\`docs/\`,
\`product/\`, \`reference/\`, …) contiene los documentos que lee el framework.
Cada uno de esos directorios tiene un README que explica qué va ahí.

\`\`\`bash
evolith validate
evolith sdlc status
\`\`\`
`;

    // C-03 — a monolingual satellite gets one README.md in its language: no
    // README.es.md pair, no navigation line, no section in the other language.
    const only = singleLanguage(input);
    if (only) {
      const body = (only === 'es' ? readmeEs : readmeEn).replace(/^> (Bilingual navigation|Navegación bilingüe): .*\n\n/m, '');
      await this.writeOrMergeReadme(projectDir, `${projectDir}/README.md`, `${body}\n${EVOLITH_README_MARKER}\n`, only === 'es' ? sectionEs : sectionEn);
      return;
    }
    await this.writeOrMergeReadme(projectDir, `${projectDir}/README.md`, `${readmeEn}\n${EVOLITH_README_MARKER}\n`, sectionEn);
    await this.writeOrMergeReadme(projectDir, `${projectDir}/README.es.md`, `${readmeEs}\n${EVOLITH_README_MARKER}\n`, sectionEs);
  }

  /**
   * Create the standard satellite taxonomy ({@link SATELLITE_TAXONOMY}): every
   * directory the Core reads documents from, each with a bilingual README. An
   * existing directory or README is kept as it is, so re-running is a no-op.
   */
  async scaffoldTaxonomy(projectDir: string, languages?: Array<'en' | 'es'>): Promise<void> {
    // C-03 — monolingual: one README.md per directory and one DECISIONS.md.
    const only = singleLanguage({ languages });
    if (only) {
      for (const entry of SATELLITE_TAXONOMY) {
        const dir = `${projectDir}/${entry.path}`;
        await this.fs.ensureDir(dir);
        await this.writeFileIfAbsent(projectDir, `${dir}/README.md`, renderMonolingualTaxonomyReadme(entry, only));
      }
      for (const doc of monolingualRootDocuments(only)) {
        await this.writeFileIfAbsent(projectDir, `${projectDir}/${doc.path}`, doc.content);
      }
      return;
    }
    for (const entry of SATELLITE_TAXONOMY) {
      const dir = `${projectDir}/${entry.path}`;
      await this.fs.ensureDir(dir);
      const { en, es } = renderTaxonomyReadmes(entry);
      await this.writeFileIfAbsent(projectDir, `${dir}/README.md`, en);
      await this.writeFileIfAbsent(projectDir, `${dir}/README.es.md`, es);
    }
    for (const doc of SATELLITE_ROOT_DOCUMENTS) {
      await this.writeFileIfAbsent(projectDir, `${projectDir}/${doc.path}`, doc.content);
    }
  }

  async scaffoldByRuntime(input: InitProjectInput, projectDir: string): Promise<void> {
    switch (input.runtime) {
      case 'nodejs':
      case 'typescript':
        await this.scaffoldNodeJs(input, projectDir);
        break;
      case 'dotnet':
        await this.scaffoldDotnet(input, projectDir);
        break;
      case 'python':
        await this.scaffoldPython(input, projectDir);
        break;
      default:
        await this.scaffoldGeneric(input, projectDir);
        break;
    }
  }

  private async scaffoldGeneric(input: InitProjectInput, projectDir: string): Promise<void> {
    await this.fs.ensureDir(`${projectDir}/src`);
    await this.writeFileIfAbsent(projectDir, `${projectDir}/src/.gitkeep`, '');
    const setupMd = `# ${input.name} — Setup

Runtime \`${input.runtime}\` does not have a full Evolith scaffold template yet.

## Next steps

1. Add your entry-point files inside \`src/\`
2. Run \`evolith validate\` once your project structure is in place
3. Open a PR to contribute a \`scaffold${input.runtime.charAt(0).toUpperCase()}${input.runtime.slice(1)}\` method to Evolith core

## Evolith commands that work today

\`\`\`bash
evolith validate
evolith sdlc gate-status
\`\`\`
`;
    await this.writeFileIfAbsent(projectDir, `${projectDir}/SETUP.md`, setupMd);
  }

  private async scaffoldNodeJs(input: InitProjectInput, projectDir: string): Promise<void> {
    const isTs = input.runtime === 'typescript';

    const packageJson: Record<string, unknown> = {
      name: input.name,
      version: '0.1.0',
      scripts: {
        build: isTs ? 'tsc' : 'echo "No build"',
        start: isTs ? 'node dist/main.js' : 'node src/index.js',
        dev: isTs ? 'ts-node src/main.ts' : 'node src/index.js',
        test: 'jest',
        lint: 'eslint .',
        validate: 'evolith validate',
      },
      devDependencies: isTs
        ? { typescript: '^5.0.0', '@types/node': '^20.0.0', jest: '^29.0.0', eslint: '^8.0.0' }
        : { jest: '^29.0.0', eslint: '^8.0.0' },
    };

    // An existing package.json is the tenant's: it keeps every field, and only
    // gains the `validate` script if it has none. A fresh one gets the template.
    const packageJsonPath = `${projectDir}/package.json`;
    if (await this.fs.exists(packageJsonPath)) {
      await this.mergeJson(projectDir, packageJsonPath, { scripts: { validate: 'evolith validate' } }, ['scripts']);
    } else {
      await this.mergeJson(projectDir, packageJsonPath, packageJson);
    }
    await this.fs.ensureDir(`${projectDir}/src`);

    if (isTs) {
      await this.writeJsonIfAbsent(projectDir, `${projectDir}/tsconfig.json`, {
        compilerOptions: {
          target: 'ES2020',
          module: 'commonjs',
          outDir: './dist',
          rootDir: './src',
          strict: true,
          esModuleInterop: true,
        },
        include: ['src/**/*'],
        exclude: ['node_modules', 'dist'],
      });
    }
  }

  private async scaffoldDotnet(input: InitProjectInput, projectDir: string): Promise<void> {
    const csproj = `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
    <OutputType>Exe</OutputType>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
`;
    // The .csproj takes its name from the directory the use case already
    // validated and built (`${cwd}/${name}`), not from a second read of
    // `input.name`: same string, but CodeQL only sees the sanitizer on the
    // variable, and this property read kept js/path-injection open on the sink.
    await this.writeFileIfAbsent(projectDir, `${projectDir}/${path.basename(projectDir)}.csproj`, csproj);
    await this.fs.ensureDir(`${projectDir}/src`);
  }

  private async scaffoldPython(input: InitProjectInput, projectDir: string): Promise<void> {
    await this.writeFileIfAbsent(projectDir, `${projectDir}/requirements.txt`, `# ${input.name}\npytest>=8.0.0\nblack>=24.0.0\nruff>=0.2.0\n`);
    await this.writeJsonIfAbsent(projectDir, `${projectDir}/pyproject.toml`, {
      project: { name: input.name, version: '0.1.0', requiresPython: '>=3.11' },
      tool: { black: { lineLength: 100 }, ruff: { lineLength: 100 } },
    });
    await this.fs.ensureDir(`${projectDir}/src`);
    await this.writeFileIfAbsent(projectDir, `${projectDir}/src/__init__.py`, '');
    await this.writeFileIfAbsent(projectDir, `${projectDir}/src/main.py`, `def main():\n    print("${input.name} initialized")\n\nif __name__ == "__main__":\n    main()\n`);
  }

  /**
   * Scaffold the Conventional Commits enforcement GIT-08 requires.
   *
   * GIT-08 is `blocking` and `MUST`, and it binds from the first commit — unlike
   * the artifacts of a later lifecycle phase, there is nothing to decide and
   * nothing to invent here: the corpus already states the convention and its type
   * list, so the scaffold can write it verbatim. Before this, `evolith init`
   * produced a repository that mandated Conventional Commits and enforced them
   * with nothing, and its own first `evolith validate` said so.
   *
   * Three things are written, because GIT-08's handler checks all three legs and
   * the middle one is the failure GT-623 found:
   *
   *  1. `commitlint.config.mjs` — the configuration;
   *  2. the commitlint packages in `devDependencies` — a config whose tool is
   *     never installed cannot run, and a `commit-msg` hook that shrugs and exits
   *     zero when it is missing is worse than no hook at all;
   *  3. `.husky/commit-msg` — the thing that actually runs it, when the caller
   *     asked for hooks. `npx --no-install` is deliberate: if commitlint is not
   *     installed the hook FAILS, it does not skip.
   *
   * Runtime-independent on purpose. commitlint is a Node tool, so a .NET or
   * Python satellite that adopts it carries a tooling-only `package.json` — which
   * is exactly what such repositories do in practice, and what GIT-08's handler
   * reads. Emitting the config without it would leave the rule failing for the
   * runtimes that are not TypeScript.
   *
   * @returns the artifact paths written, relative to the project directory.
   */
  async scaffoldCommitConventions(input: InitProjectInput, projectDir: string): Promise<string[]> {
    const artifacts: string[] = [];

    const config = `export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // GIT-08 — Conventional Commits: type(scope): description
    'type-enum': [2, 'always', ${JSON.stringify(CONVENTIONAL_COMMIT_TYPES)}],
  },
};
`;
    // An existing commitlint config is the tenant's decision and is kept.
    await this.writeFileIfAbsent(projectDir, `${projectDir}/commitlint.config.mjs`, config);
    artifacts.push('commitlint.config.mjs');

    // The commitlint packages are what GIT-08 checks is installable, so they
    // are added to an existing package.json — every other field is kept.
    const packageJsonPath = `${projectDir}/package.json`;
    const commitlintDefaults = (await this.fs.exists(packageJsonPath))
      ? { devDependencies: { ...COMMITLINT_DEPENDENCIES } }
      : { name: input.name, version: '0.1.0', private: true, devDependencies: { ...COMMITLINT_DEPENDENCIES } };
    await this.mergeJson(projectDir, packageJsonPath, commitlintDefaults, ['devDependencies']);
    artifacts.push('package.json');

    if (input.features.includes('hooks')) {
      await this.fs.ensureDir(`${projectDir}/.husky`);
      await this.writeFileIfAbsent(
        projectDir,
        `${projectDir}/.husky/commit-msg`,
        '#!/bin/sh\n'
        + '# GIT-08 — reject non-conforming commit messages. `--no-install` makes a\n'
        + '# missing commitlint an ERROR rather than a silent skip (GT-623).\n'
        + 'npx --no-install commitlint --edit "$1"\n',
      );
      artifacts.push('.husky/commit-msg');
    }

    return artifacts;
  }

  async checkRuntimePlatform(runtime: string): Promise<{ available: boolean; installHint?: string }> {
    switch (runtime) {
      case 'nodejs':
      case 'typescript':
        return { available: this.platformProviders ? await this.platformProviders.npm.isAvailable() : true };
      case 'dotnet':
        return { available: this.platformProviders ? await this.platformProviders.dotnet.isAvailable() : true };
      case 'python':
        return { available: this.platformProviders ? await this.platformProviders.python.isAvailable() : true };
      default:
        return {
          available: false,
          installHint: `Install the ${runtime} runtime and ensure it is on your PATH.`,
        };
    }
  }
}
