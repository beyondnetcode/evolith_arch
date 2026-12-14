import * as path from 'node:path';
import { IFileSystem, IConfigParser } from '../../domain/interfaces';

/**
 * One reader for the satellite contract (`evolith.yaml`).
 *
 * Two manifest shapes are live: the canonical contract described by
 * `schema/evolith-yaml.schema.json` (`apiVersion`/`kind`/`metadata`/`spec`)
 * and the legacy top-level shape older `evolith init` versions wrote. Every
 * consumer reads through these functions, canonical first and legacy as the
 * fallback, so a manifest that satisfies the schema is never judged against
 * keys the schema forbids — the defect that made INH-02 fail a conforming
 * `spec.coreRef` while the only workaround violated `additionalProperties`.
 */

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}


/**
 * A normalized, `/`-separated relative path that would leave the satellite:
 * POSIX-absolute, a Windows drive path (`C:/…`, which `path.posix` reads as
 * relative), or one that climbs above the root.
 */
function leavesSatellite(normalized: string): boolean {
  return path.posix.isAbsolute(normalized)
    || /^[A-Za-z]:/.test(normalized)
    || normalized === '..'
    || normalized.startsWith('../');
}

export interface SatelliteCoreRef {
  version?: string;
  rulesetVersion?: string;
  path?: string;
  /** Which shape carried the reference: `spec` (canonical) or `root` (legacy). */
  source: 'spec' | 'root' | 'none';
}

/** `spec.coreRef` first, top-level `coreRef` as the legacy fallback. */
export function readCoreRef(doc: unknown): SatelliteCoreRef {
  const root = record(doc);
  const fromSpec = record(record(root?.['spec'])?.['coreRef']);
  const fromRoot = record(root?.['coreRef']);
  const ref = fromSpec ?? fromRoot;
  if (!ref) return { source: 'none' };
  return {
    version: text(ref['version']),
    rulesetVersion: text(ref['rulesetVersion']),
    path: text(ref['path']),
    source: fromSpec ? 'spec' : 'root',
  };
}

/**
 * `spec.layout.workspaceRoot`: the directory, relative to the satellite root,
 * that holds the package workspace (`package.json`, lockfile, commitlint,
 * `src/` and `tests/`). Defaults to the satellite root. A value that escapes
 * the satellite (absolute or `..`) is ignored, so a manifest can never point a
 * check outside the repository it describes.
 */
export function readWorkspaceRoot(doc: unknown): string {
  const raw = text(record(record(record(doc)?.['spec'])?.['layout'])?.['workspaceRoot']);
  if (!raw) return '.';
  const normalized = path.posix.normalize(raw.replace(/\\/g, '/')).replace(/\/+$/, '');
  if (normalized === '' || normalized === '.') return '.';
  if (leavesSatellite(normalized)) return '.';
  return normalized;
}

/**
 * `spec.layout.tests`: `directory` (default — a `tests/` tree at the root, as
 * TAX-06 expects) or `colocated` (tests live next to the code they test).
 */
export function readTestsLayout(doc: unknown): 'directory' | 'colocated' {
  return record(record(record(doc)?.['spec'])?.['layout'])?.['tests'] === 'colocated' ? 'colocated' : 'directory';
}

/** Languages a satellite documents in. */
export type DocumentationLanguage = 'en' | 'es';

export const DEFAULT_DOCUMENTATION_LANGUAGES: readonly DocumentationLanguage[] = Object.freeze(['en', 'es']);

/**
 * `spec.documentation.languages`. Absent or unusable means the Core default,
 * bilingual English + Spanish (R-01/R-19). Unknown codes are dropped.
 */
export function readDocumentationLanguages(doc: unknown): DocumentationLanguage[] {
  const root = record(doc);
  const fromSpec = record(record(root?.['spec'])?.['documentation'])?.['languages'];
  const fromRoot = record(root?.['documentation'])?.['languages'];
  return normalizeDocumentationLanguages(fromSpec ?? fromRoot);
}

/**
 * A language list as given (manifest, `init --config`, `--languages en,es`)
 * reduced to known codes, without duplicates, in the given order. Anything
 * unusable means the Core default.
 */
export function normalizeDocumentationLanguages(raw: unknown): DocumentationLanguage[] {
  const list = typeof raw === 'string' ? raw.split(',').map(s => s.trim()) : raw;
  if (!Array.isArray(list)) return [...DEFAULT_DOCUMENTATION_LANGUAGES];
  const langs = [...new Set(list.filter((l): l is DocumentationLanguage => l === 'en' || l === 'es'))];
  return langs.length > 0 ? langs : [...DEFAULT_DOCUMENTATION_LANGUAGES];
}

/**
 * `spec.artifacts.paths`: logical artifact name → path relative to the
 * satellite root, for satellites whose documentation taxonomy differs from
 * the Core default (`docs/prd.md`, `docs/architecture/…`). Entries that are
 * not strings or escape the satellite are dropped.
 */
export function readArtifactPathOverrides(doc: unknown): Record<string, string> {
  const raw = record(record(record(record(doc)?.['spec'])?.['artifacts'])?.['paths']);
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const [artifact, value] of Object.entries(raw)) {
    const rel = text(value);
    if (!rel) continue;
    const normalized = path.posix.normalize(rel.replace(/\\/g, '/'));
    if (leavesSatellite(normalized)) continue;
    out[artifact] = normalized;
  }
  return out;
}

/** Directory of evidence manifests, relative to a repository root, when nothing else is declared. */
export const DEFAULT_EVIDENCE_PATH = '.harness/evidence';

/**
 * C-19 — `spec.evidence.path`: directory of the satellite's own evidence
 * manifests, relative to its root. A satellite that consumes the standard
 * from a plugin has no `.harness/`, so it declares where its evidence lives.
 * Returns `undefined` when undeclared, or when the value is absolute or
 * escapes the satellite.
 */
export function readEvidencePath(doc: unknown): string | undefined {
  const rel = text(record(record(record(doc)?.['spec'])?.['evidence'])?.['path']);
  if (!rel) return undefined;
  const normalized = path.posix.normalize(rel.replace(/\\/g, '/')).replace(/\/+$/, '');
  if (!normalized || normalized === '.' || leavesSatellite(normalized)) {
    return undefined;
  }
  return normalized;
}

/**
 * C-19 — where EVD-01..04 read evidence manifests, for both engines.
 *
 * A satellite that declares `spec.evidence.path` is judged on its own
 * manifests, under its root. Undeclared, the historical location stands: the
 * Core's `.harness/evidence` (`core.evidence` in the rules' facts), so no
 * existing satellite or Core self-validation changes verdict.
 */
export async function resolveEvidenceDir(
  fs: IFileSystem,
  configParser: IConfigParser | undefined,
  ctx: { satellitePath: string; corePath: string },
): Promise<{ dir: string; label: string }> {
  const declared = readEvidencePath(await loadSatelliteContract(fs, configParser, ctx.satellitePath));
  return declared
    ? { dir: path.join(ctx.satellitePath, declared), label: declared }
    : { dir: path.join(ctx.corePath, DEFAULT_EVIDENCE_PATH), label: DEFAULT_EVIDENCE_PATH };
}

/** Parsed `evolith.yaml` of a satellite, or `undefined` when absent or unreadable. */
export async function loadSatelliteContract(
  fs: IFileSystem,
  configParser: IConfigParser | undefined,
  satellitePath: string,
): Promise<unknown> {
  if (!configParser) return undefined;
  const file = path.join(satellitePath, 'evolith.yaml');
  if (!(await fs.exists(file))) return undefined;
  try {
    return configParser.parse(await fs.readFile(file));
  } catch {
    return undefined;
  }
}

/** Absolute workspace root of a satellite (the satellite root when undeclared). */
export async function resolveWorkspaceRoot(
  fs: IFileSystem,
  configParser: IConfigParser | undefined,
  satellitePath: string,
): Promise<string> {
  const rel = readWorkspaceRoot(await loadSatelliteContract(fs, configParser, satellitePath));
  return rel === '.' ? satellitePath : path.join(satellitePath, rel);
}

/** `npm ci`, or `npm install` made lockfile-faithful, as a workflow line runs it. */
const PINNED_INSTALL = /\bnpm\s+(?:--prefix[= ]\S+\s+)?ci\b/;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * C-02 — does this workflow text run a pinned install FROM the declared
 * workspace? `npm ci` reads the lockfile of the directory it runs in, so a
 * satellite whose lockfile is `src/package-lock.json` is pinned only if CI
 * installs there: a `working-directory:` (step or `defaults.run`), an
 * `npm ci --prefix <ws>` / `npm --prefix <ws> ci`, or a `cd <ws>` on the same
 * line. A root workspace (`.`) is trivially satisfied by any `npm ci`.
 *
 * Text-level by design, like every other SSDF check here: it reads what the
 * workflow says, not what a runner would resolve.
 */
export function installsFromWorkspace(workflowText: string, workspaceRel: string): boolean {
  if (!PINNED_INSTALL.test(workflowText)) return false;
  const ws = workspaceRel.replace(/^\.\//, '').replace(/\/+$/, '');
  if (ws === '' || ws === '.') return true;
  const dir = `(?:\\./)?${escapeRegExp(ws)}/?`;
  return [
    new RegExp(`working-directory:\\s*['"]?${dir}['"]?\\s*$`, 'm'),
    new RegExp(`\\bnpm\\s+(?:ci\\s+[^\\n]*)?--prefix[= ]['"]?${dir}['"]?(?:\\s|$)`, 'm'),
    new RegExp(`\\bcd\\s+['"]?${dir}['"]?\\s*(?:&&|;)\\s*npm\\s+ci\\b`, 'm'),
  ].some((re) => re.test(workflowText));
}
