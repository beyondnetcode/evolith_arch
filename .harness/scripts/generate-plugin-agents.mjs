#!/usr/bin/env node
/**
 * Writes the Claude Code plugin's subagents (`plugins/evolith-governance/agents/*.md`)
 * from the Core's built-in agent catalog: Kratos and the SDLC personas.
 *
 * The catalog lives in core-domain (`application/agents/builtin-agents.ts`) and
 * is the same one the CLI (`evolith agents --install`) and the MCP server
 * (`evolith-agent-install`) read, so the plugin cannot drift from them.
 *
 * Usage:
 *   npm run build                                   # core-domain dist is required
 *   node .harness/scripts/generate-plugin-agents.mjs          # write
 *   node .harness/scripts/generate-plugin-agents.mjs --check  # exit 1 on drift
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const distPath = join(root, 'src/packages/core-domain/dist/application/agents/builtin-agents.js');
if (!existsSync(distPath)) {
  console.error(`core-domain is not built: ${distPath} is missing. Run "npm run build" first.`);
  process.exit(2);
}
const require = createRequire(import.meta.url);
const { BUILTIN_AGENTS, CLAUDE_CODE_PLUGIN_AGENTS_DIR, renderClaudeCodeAgent } = require(distPath);

const check = process.argv.includes('--check');
const outDir = join(root, CLAUDE_CODE_PLUGIN_AGENTS_DIR);
const expected = new Map(BUILTIN_AGENTS.map(a => [`${a.name}.md`, renderClaudeCodeAgent(a)]));
const present = existsSync(outDir) ? readdirSync(outDir).filter(f => f.endsWith('.md')) : [];

const drift = [];
for (const [file, content] of expected) {
  const target = join(outDir, file);
  if (!existsSync(target) || readFileSync(target, 'utf8') !== content) drift.push(`stale or missing: ${file}`);
}
for (const file of present) if (!expected.has(file)) drift.push(`not in the catalog: ${file}`);

if (check) {
  if (drift.length > 0) {
    console.error(`Plugin agents drift from the Core catalog:\n  ${drift.join('\n  ')}\nRun: node .harness/scripts/generate-plugin-agents.mjs`);
    process.exit(1);
  }
  console.log(`Plugin agents in sync with the Core catalog (${expected.size} agents).`);
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });
for (const [file, content] of expected) writeFileSync(join(outDir, file), content);
for (const file of present) if (!expected.has(file)) unlinkSync(join(outDir, file));
console.log(`Wrote ${expected.size} agents to ${CLAUDE_CODE_PLUGIN_AGENTS_DIR}.`);
