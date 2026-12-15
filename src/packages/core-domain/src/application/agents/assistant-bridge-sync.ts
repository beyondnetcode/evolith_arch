/** Regenerates a satellite's assistant bridge from its installed agents. */
import * as path from 'path';
import type { IFileSystem } from '../../domain/interfaces';
import { AGENTS_DIR, BridgeAgent, GENERATED_NOTICE, LEGACY_NOTICE, orderBridgeAgents, parseAgentInstructions } from './assistant-bridge-model';
import { renderAssistantBridge } from './assistant-bridge-render';
import { mergeBridgeFile } from './assistant-bridge-merge';
import { CustomAgentConfig, CustomAgentPrinciple, renderCustomAgentInstructions } from './custom-agent-instructions';

// ---------------------------------------------------------------------------

export interface BridgeSyncResult {
  readonly agents: string[];
  /** Missing AGENT.md files created from agent.config.json + agent.rules.json. */
  readonly instructionsCreated: string[];
  readonly written: string[];
  readonly unchanged: string[];
  readonly removed: string[];
  readonly skipped: { path: string; reason: string }[];
}

export interface BridgeSyncOptions {
  readonly repoName?: string;
  readonly mcpVersion?: string;
  /** Plan only: compute the result, write nothing. */
  readonly dryRun?: boolean;
}

async function readIfExists(fs: IFileSystem, p: string): Promise<string | undefined> {
  return (await fs.exists(p)) ? fs.readFile(p) : undefined;
}

async function readJsonIfExists<T>(fs: IFileSystem, p: string): Promise<T | undefined> {
  try {
    return (await fs.exists(p)) ? await fs.readJson<T>(p) : undefined;
  } catch {
    return undefined;
  }
}

interface SyncContext {
  readonly fs: IFileSystem;
  readonly repoDir: string;
  readonly dryRun: boolean;
  readonly result: BridgeSyncResult;
}

type AgentRules = { agent?: { template?: string }; principles?: CustomAgentPrinciple[]; metadata?: { adrs?: string[]; rulesets?: string[] } };

/** Derives (and, unless dry, writes) the AGENT.md of an agent that has a ruleset but no instructions. */
async function deriveInstructions(ctx: SyncContext, entry: string, dir: string): Promise<string | undefined> {
  const rules = await readJsonIfExists<AgentRules>(ctx.fs, path.join(dir, 'agent.rules.json'));
  if (!rules) return undefined; // not an agent
  const config = await readJsonIfExists<CustomAgentConfig>(ctx.fs, path.join(dir, 'agent.config.json'));
  const markdown = renderCustomAgentInstructions(
    {
      name: entry,
      template: config?.template ?? rules.agent?.template,
      description: config?.description,
      adrs: config?.adrs ?? rules.metadata?.adrs,
      rulesets: config?.rulesets ?? rules.metadata?.rulesets,
    },
    rules.principles ?? [],
  );
  if (!ctx.dryRun) await ctx.fs.writeFile(path.join(dir, 'AGENT.md'), markdown);
  ctx.result.instructionsCreated.push(path.posix.join(AGENTS_DIR, entry, 'AGENT.md'));
  return markdown;
}

/** Reads every installed agent from its AGENT.md, deriving the missing ones. */
async function collectAgents(ctx: SyncContext): Promise<BridgeAgent[]> {
  const agentsRoot = path.join(ctx.repoDir, AGENTS_DIR);
  if (!(await ctx.fs.exists(agentsRoot))) return [];
  const agents: BridgeAgent[] = [];
  for (const entry of (await ctx.fs.readdirNames(agentsRoot)).sort()) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(entry)) continue;
    const dir = path.join(agentsRoot, entry);
    if (!(await ctx.fs.stat(dir)).isDirectory()) continue;
    const markdown = (await readIfExists(ctx.fs, path.join(dir, 'AGENT.md'))) ?? (await deriveInstructions(ctx, entry, dir));
    if (markdown !== undefined) agents.push(parseAgentInstructions(entry, markdown));
  }
  return agents;
}

async function writeBridgeFiles(ctx: SyncContext, agents: readonly BridgeAgent[], options: BridgeSyncOptions): Promise<void> {
  const files = renderAssistantBridge(agents, {
    repoName: options.repoName || path.basename(path.resolve(ctx.repoDir)),
    mcpVersion: options.mcpVersion,
  });
  for (const file of files) {
    const abs = path.join(ctx.repoDir, file.path);
    const outcome = mergeBridgeFile(file, await readIfExists(ctx.fs, abs));
    if (outcome.action === 'skip') {
      ctx.result.skipped.push({ path: file.path, reason: outcome.reason });
      continue;
    }
    if (outcome.action === 'unchanged') {
      ctx.result.unchanged.push(file.path);
      continue;
    }
    if (!ctx.dryRun) {
      await ctx.fs.ensureDir(path.dirname(abs));
      await ctx.fs.writeFile(abs, outcome.content);
    }
    ctx.result.written.push(file.path);
  }
}

/** Removes the subagents of agents that are gone — only the ones the bridge generated. */
async function removeStaleSubagents(ctx: SyncContext, agents: readonly BridgeAgent[]): Promise<void> {
  const claudeDir = path.join(ctx.repoDir, '.claude', 'agents');
  if (!(await ctx.fs.exists(claudeDir))) return;
  const keep = new Set(agents.map(a => `${a.name}.md`));
  for (const f of (await ctx.fs.readdirNames(claudeDir)).sort()) {
    if (!f.endsWith('.md') || keep.has(f)) continue;
    const abs = path.join(claudeDir, f);
    const content = (await readIfExists(ctx.fs, abs)) ?? '';
    if (!content.includes(GENERATED_NOTICE) && !content.includes(LEGACY_NOTICE)) continue;
    if (!ctx.dryRun) await ctx.fs.remove(abs);
    ctx.result.removed.push(`.claude/agents/${f}`);
  }
}

/**
 * Regenerates the whole bridge of a satellite from its installed agents.
 * Safe to run any number of times: an unchanged satellite gets no writes.
 */
export async function syncAssistantBridge(fs: IFileSystem, repoDir: string, options: BridgeSyncOptions = {}): Promise<BridgeSyncResult> {
  const result: BridgeSyncResult = { agents: [], instructionsCreated: [], written: [], unchanged: [], removed: [], skipped: [] };
  const ctx: SyncContext = { fs, repoDir, dryRun: Boolean(options.dryRun), result };
  const agents = await collectAgents(ctx);
  result.agents.push(...orderBridgeAgents(agents).map(a => a.name));
  await writeBridgeFiles(ctx, agents, options);
  await removeStaleSubagents(ctx, agents);
  return result;
}
