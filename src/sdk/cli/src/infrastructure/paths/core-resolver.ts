import * as fs from 'fs';
import * as path from 'path';

/**
 * GT-456: unified Core resolution for every command that consumes the Evolith
 * Core (validate / evaluate / gate / phase / sdlc gate-status).
 *
 * The *override* chain answers "where did the operator say the Core lives?":
 *
 *   1. an explicit `--core <path>` flag,
 *   2. the `EVOLITH_CORE_PATH` environment variable,
 *   3. the active profile's `core` entry.
 *
 * When none of those are set the function returns `undefined`, which the caller
 * then feeds to its own auto-detect step — `resolveRulesets()` (rulesets root)
 * for validate/evaluate, or `PhaseGateValidatorService.findCorePath()` (Core
 * repo root) for the gate/phase machinery. Keeping the override chain in ONE
 * place is what makes `--core`, `EVOLITH_CORE_PATH` and `profile.core` behave
 * identically across surfaces instead of each command wiring its own subset
 * (the drift GT-456 set out to remove).
 */
export interface CoreOverrideInput {
  /** Value of an explicit `--core` flag, if provided. */
  explicit?: string;
  /** The active profile's `core` entry (`profile.core`), if configured. */
  profileCore?: string;
}

/**
 * Resolve the Core override string from the unified chain
 * (`--core` → `EVOLITH_CORE_PATH` → `profile.core`).
 *
 * @returns the first non-empty candidate, or `undefined` when the operator gave
 *          no override and the caller should auto-detect.
 */
export function resolveCoreOverride({ explicit, profileCore }: CoreOverrideInput): string | undefined {
  const candidate = explicit || process.env.EVOLITH_CORE_PATH || profileCore;
  return candidate && candidate.trim().length > 0 ? candidate : undefined;
}

/** Where the SDLC gate definitions live under a Core root (and under this package). */
const GATES_SUBPATH = ['reference', 'governance', 'sdlc', 'gates'] as const;

/**
 * GT-714 — the Core root for the gate/phase machinery (`gate evaluate`,
 * `phase advance`, `sdlc gate-status`).
 *
 * These commands used to hand `PhaseGateValidatorService` `undefined` when the
 * operator gave no override, and the validator's own walk — up from the working
 * directory for a gates tree, then for a corpus — fell back to THE SATELLITE
 * ITSELF. From the published tarball that meant `ENOENT …/reference/governance/
 * sdlc/gates` on every fresh project: the package shipped the rules and not the
 * gate definitions, and nothing would have looked inside the package anyway.
 *
 * The chain is GT-705's, the one the MCP server already uses:
 *
 *   1. the override chain (`--core` → `EVOLITH_CORE_PATH` → `profile.core`);
 *   2. walking up from the satellite to an ancestor that holds the gate tree —
 *      the right answer inside the Core monorepo, which is its own satellite;
 *   3. this package's bundled copy (`copy-rulesets.js` ships both trees);
 *   4. `undefined`, so the validator keeps its own walk as the last resort.
 *
 * The walk is qualified by the gate tree, not by name, and `process.cwd()` is
 * not consulted beyond what the caller passes as the satellite.
 */
export function resolveGateCorePath(
  input: CoreOverrideInput & { satellitePath?: string },
  fromDir: string = __dirname,
): string | undefined {
  const override = resolveCoreOverride(input);
  if (override) return override;

  if (input.satellitePath) {
    let dir = path.resolve(input.satellitePath);
    for (let i = 0; i < 64; i++) {
      if (fs.existsSync(path.join(dir, ...GATES_SUBPATH))) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }

  return findBundledGatesRoot(fromDir);
}

/**
 * The package root that ships the gate tree: the first ancestor of `startDir`
 * with a `package.json` beside `reference/governance/sdlc/gates`. Works from
 * `dist/` (installed) and `src/` (ts-node).
 */
export function findBundledGatesRoot(startDir: string): string | undefined {
  let dir = startDir;
  for (let i = 0; i < 12; i++) {
    if (fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, ...GATES_SUBPATH))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}
