#!/usr/bin/env node
/**
 * evolith-governance — PreToolUse guard for satellites (C-09).
 *
 * A satellite consumes the standard; it does not edit a copy of it. When the
 * session's repository is a satellite (`evolith.yaml` with `kind: Satellite`),
 * this hook denies Edit / Write / MultiEdit / NotebookEdit on:
 *
 *   - `rulesets/` and `schema/` at the satellite root (INH-01: the rulesets
 *     come from the Core, a local copy drifts silently);
 *   - `.harness/` (the Core's harness; a satellite declares its own paths,
 *     for example `spec.evidence.path`);
 *   - `.claude/agents/` (written by `evolith agents --install` or the plugin);
 *   - `.claude/settings.json` (permissions and hooks are the owner's call);
 *   - `*.en.md` when the satellite declares documentation languages without
 *     `en` (`spec.documentation.languages`, C-03).
 *
 * It allows everything in repositories with no `evolith.yaml`, with a `kind`
 * other than `Satellite`, and in the Core. The Core governs itself with a
 * `kind: Satellite` contract, so it is recognised by `metadata.audience: core`
 * or by carrying the canonical contract schema
 * (`src/rulesets/schema/evolith-yaml.schema.json`): editing `rulesets/` and
 * `.harness/` is how the Core is maintained.
 *
 * Declared limit: it guards the file-editing tools only. A shell command that
 * writes the same paths is not intercepted; CI (INH-01) is the backstop.
 *
 * Dependency-free on purpose: the plugin ships without node_modules, so the
 * manifest is read with a small line parser that understands the two fields
 * it needs. Any failure to read or parse allows the call: a guard that breaks
 * must not block unrelated work.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const PROTECTED_DIRS = ['rulesets', 'schema', '.harness', join('.claude', 'agents')];
const PROTECTED_FILES = [join('.claude', 'settings.json')];
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const CORE_MARKER = join('src', 'rulesets', 'schema', 'evolith-yaml.schema.json');

/** Nearest ancestor of `start` (inclusive) that holds an `evolith.yaml`. */
export function findSatelliteRoot(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'evolith.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** `kind`, `metadata.audience` and `spec.documentation.languages` of an `evolith.yaml` text. */
export function readManifest(text) {
  const lines = text.split(/\r?\n/);
  const kind = lines.map((l) => /^kind:\s*["']?([A-Za-z]+)["']?\s*(#.*)?$/.exec(l)?.[1]).find(Boolean);
  let audience;
  let inMetadata = false;
  for (const l of lines) {
    if (/^\S/.test(l)) inMetadata = /^metadata:\s*(#.*)?$/.test(l);
    const m = inMetadata && /^\s+audience:\s*["']?([a-z]+)["']?\s*(#.*)?$/.exec(l);
    if (m) { audience = m[1]; break; }
  }
  let languages;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s+)languages:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const inline = m[2].replace(/#.*$/, '').trim();
    if (inline.startsWith('[')) {
      languages = inline.replace(/[[\]"']/g, '').split(',').map((s) => s.trim()).filter(Boolean);
    } else {
      languages = [];
      for (let j = i + 1; j < lines.length; j++) {
        // Blank and comment-only lines may sit between the key and its items.
        if (/^\s*(#.*)?$/.test(lines[j])) continue;
        const item = /^\s+-\s*["']?([A-Za-z-]+)["']?\s*(#.*)?$/.exec(lines[j]);
        if (!item) break;
        languages.push(item[1]);
      }
    }
    break;
  }
  return { kind, audience, languages };
}

/** The decision for one tool call: `undefined` allows it, a string denies it with that reason. */
export function decide({ toolName, filePath, cwd }) {
  if (!EDIT_TOOLS.has(toolName) || !filePath) return undefined;
  const root = findSatelliteRoot(cwd || process.cwd());
  if (!root) return undefined;
  let manifest;
  try {
    manifest = readManifest(readFileSync(join(root, 'evolith.yaml'), 'utf8'));
  } catch {
    return undefined;
  }
  if (manifest.kind !== 'Satellite') return undefined;
  if (manifest.audience === 'core' || existsSync(join(root, CORE_MARKER))) return undefined;

  const abs = isAbsolute(filePath) ? filePath : resolve(cwd || root, filePath);
  const rel = relative(root, abs);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return undefined;

  // Compared case-insensitively: on the default macOS and Windows file systems
  // `Rulesets/x.json` IS `rulesets/x.json`, and a case-sensitive prefix would
  // let it through. On a case-sensitive system the cost is only that a
  // satellite cannot name its own directory `Rulesets/`.
  const key = rel.toLowerCase();
  for (const dir of PROTECTED_DIRS) {
    if (key === dir || key.startsWith(dir + sep)) {
      return `\`${rel}\` is under \`${dir}/\`, which a satellite consumes from the Evolith Core and does not edit. Propose the change in evolith_arch, or declare a satellite path in evolith.yaml.`;
    }
  }
  if (PROTECTED_FILES.includes(key)) {
    return `\`${rel}\` holds the repository's permissions and hooks: only its owner changes it, by hand.`;
  }
  if (key.endsWith('.en.md') && manifest.languages && manifest.languages.length > 0 && !manifest.languages.includes('en')) {
    return `\`${rel}\` is an English document, and this satellite declares its documentation languages as [${manifest.languages.join(', ')}] (spec.documentation.languages).`;
  }
  return undefined;
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return;
  }
  const input = event.tool_input ?? {};
  const reason = decide({
    toolName: event.tool_name,
    filePath: input.file_path ?? input.notebook_path,
    cwd: event.cwd,
  });
  if (!reason) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `[evolith-governance] ${reason}`,
    },
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {});
}
