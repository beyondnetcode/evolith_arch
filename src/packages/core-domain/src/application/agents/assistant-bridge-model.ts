/** Shared model of the assistant bridge (see `assistant-bridge.ts`): markers, types, AGENT.md parsing and agent order. */
import { BUILTIN_AGENTS } from './builtin-agents';

export const AGENTS_DIR = 'rulesets/agents';
export const BLOCK_START = '<!-- evolith:agents:start — generated from rulesets/agents/*/AGENT.md; edit the AGENT.md, not this block -->';
export const BLOCK_END = '<!-- evolith:agents:end -->';
/** Marks a file the bridge owns entirely; remove the line to take the file over. */
export const GENERATED_NOTICE = '<!-- evolith:generated — from rulesets/agents/*/AGENT.md; edit the AGENT.md, or delete this line to keep your own version -->';
export const MCP_PACKAGE = '@beyondnet/evolith-mcp';
export const START_PREFIX = '<!-- evolith:agents:start';

/** Finds the block's start marker (any trailing text up to `-->` on the same line), in linear time. */
export function findBlockStart(content: string): number {
  let from = 0;
  for (;;) {
    const at = content.indexOf(START_PREFIX, from);
    if (at < 0) return -1;
    const close = content.indexOf('-->', at + START_PREFIX.length);
    const eol = content.indexOf('\n', at);
    if (close >= 0 && (eol < 0 || close < eol)) return at;
    from = at + START_PREFIX.length;
  }
}
/** Notice used by the hand-made bridge that preceded this generator; such files are replaced whole. */
export const LEGACY_NOTICE = '<!-- Generated from rulesets/agents/*/AGENT.md. Edit the AGENT.md, not this file. -->';
/** The generic AGENTS.md `evolith docs` scaffolded before the bridge existed; replaced when untouched. */
export const LEGACY_DOCS_AGENTS_MD = '# Agent Configuration\n\n## Project Context\nDescription of the project for AI agents.';

/** What the bridge needs to know about an agent, read from its AGENT.md. */
export interface BridgeAgent {
  readonly name: string;
  readonly title: string;
  readonly description: { readonly en: string; readonly es?: string };
}

export interface BridgeFile {
  /** Path relative to the satellite root. */
  readonly path: string;
  /** `block`: shared file, only the managed block is ours. `whole`: the file is ours while it has the notice. `json-mcp`: merge the server entry. */
  readonly mode: 'block' | 'whole' | 'json-mcp';
  readonly content: string;
}

export interface BridgeOptions {
  /** Shown in the AGENTS.md heading; defaults to the directory name. */
  readonly repoName: string;
  /** Pin for the MCP server package (`@beyondnet/evolith-mcp@<version>`); unpinned when absent. */
  readonly mcpVersion?: string;
}

// ---------------------------------------------------------------------------
// Reading AGENT.md
// ---------------------------------------------------------------------------

/** Extracts title and description from an AGENT.md: `# Title`, then the first paragraph, and an optional `> ES:` line. */
export function parseAgentInstructions(name: string, markdown: string): BridgeAgent {
  const lines = markdown.split(/\r?\n/);
  const heading = lines.find(l => /^#\s+/.test(l));
  const title = (heading ?? `# ${name}`)
    .replace(/^#\s+/, '')
    .replace(new RegExp(`\\s*\\(@${escapeRegExp(name)}\\)\\s*$`), '')
    .trim();
  const start = heading ? lines.indexOf(heading) + 1 : 0;
  let en = '';
  for (const raw of lines.slice(start)) {
    const line = raw.trim();
    if (line.startsWith('## ')) break;
    if (!line || line.startsWith('>') || line.startsWith('<!--') || /^Mention:/i.test(line)) continue;
    en = line;
    break;
  }
  const esLine = lines.find(l => /^>\s*ES:\s*/.test(l));
  const es = esLine?.replace(/^>\s*ES:\s*/, '').trim();
  return { name, title, description: { en: en || title, ...(es ? { es } : {}) } };
}

/** `@orchestrator` first (the default entry point), then the built-in catalog order, then the rest by name. */
export function orderBridgeAgents<T extends { name: string }>(agents: readonly T[]): T[] {
  const rank = (n: string) => {
    if (n === 'orchestrator') return -1;
    const i = BUILTIN_AGENTS.findIndex(a => a.name === n);
    return i >= 0 ? i : BUILTIN_AGENTS.length;
  };
  return [...agents].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

export function titleCase(name: string): string {
  return name.split('-').map(w => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
}

export function wrapBlock(inner: string): string {
  return `${BLOCK_START}\n${inner}\n${BLOCK_END}`;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
