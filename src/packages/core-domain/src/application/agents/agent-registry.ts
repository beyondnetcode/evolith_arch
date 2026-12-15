/**
 * The record of the agents installed in a satellite, shared by every surface.
 *
 * An installed agent lives in `rulesets/agents/<name>/`:
 *
 *   - `agent.config.json`  its config (name, version, template, ADRs, rulesets)
 *   - `agent.rules.json`   its ruleset
 *   - `AGENT.md`           its instructions (built-in agents)
 *
 * and has an entry in `rulesets/agents/agents-registry.json`.
 *
 * The CLI (`evolith agents`) and the MCP server (`evolith-agent-*`) used to
 * write different subsets of this layout, and the CLI trusted the registry
 * alone when one existed, so an agent installed through one surface could be
 * invisible to the other (GH #878). Both surfaces now go through this module,
 * and `discover()` merges the registry with the agent directories on disk, so
 * agents written by an older version of either surface are still found.
 */
import * as path from 'path';
import type { IFileSystem } from '../../domain/interfaces';
import { BuiltinAgent, buildBuiltinAgentRuleset, renderBuiltinAgentInstructions } from './builtin-agents';

export interface AgentRecord {
  name: string;
  version: string;
  template: string;
  rulesetFiles: string[];
  installedAt: string;
  description?: string;
  adrs?: string[];
  rulesets?: string[];
  lastValidated?: string;
}

/** Former name of {@link AgentRecord}, kept for existing callers. */
export type AgentInfo = AgentRecord;

export interface AgentRegistryFile {
  agents: AgentRecord[];
  lastUpdated: string;
}

export interface AgentUpgradeResult {
  readonly agent: AgentRecord;
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly rulesetPath: string;
}

export const AGENTS_DIR_NAME = 'rulesets/agents';
export const AGENT_REGISTRY_FILE = 'agents-registry.json';
export const AGENT_CONFIG_FILE = 'agent.config.json';
export const AGENT_RULES_FILE = 'agent.rules.json';

/** Config recorded for a built-in agent, exactly as the Core defines it. */
export function builtinAgentConfig(agent: BuiltinAgent): AgentRecord {
  return {
    name: agent.name,
    version: '1.0.0',
    template: agent.template,
    description: agent.description.en,
    adrs: [...agent.adrs],
    rulesets: [...agent.rulesets],
    rulesetFiles: [AGENT_RULES_FILE],
    installedAt: new Date().toISOString(),
  };
}

/** `1.2.3` -> `1.2.4`; a missing patch part counts as 0. */
export function bumpPatchVersion(version: string): string {
  const parts = version.split('.').map(n => Number(n) || 0);
  while (parts.length < 3) parts.push(0);
  parts[2]++;
  return parts.join('.');
}

type RulesetShape = { agent?: { name?: string; version?: string; template?: string; installedAt?: string } } & Record<string, unknown>;

export class AgentRegistry {
  constructor(private readonly fs: IFileSystem) {}

  agentsDir(repoPath: string): string {
    return path.join(repoPath, AGENTS_DIR_NAME);
  }

  agentDir(repoPath: string, agentName: string): string {
    return path.join(this.agentsDir(repoPath), path.basename(agentName));
  }

  rulesetPath(repoPath: string, agentName: string): string {
    return path.join(this.agentDir(repoPath, agentName), AGENT_RULES_FILE);
  }

  /**
   * Every installed agent: the registry entries whose directory still exists,
   * then the agent directories the registry does not know (an agent written by
   * an older MCP server has only `agent.rules.json`). A registry entry wins
   * over the directory's own config, since it also carries `lastValidated`.
   */
  async discover(repoPath: string): Promise<AgentRecord[]> {
    const agentsPath = this.agentsDir(repoPath);
    if (!(await this.fs.exists(agentsPath))) return [];

    const onDisk = new Map<string, AgentRecord>();
    for (const entry of (await this.fs.readdirNames(agentsPath)) ?? []) {
      const record = await this.readAgentDir(agentsPath, entry);
      if (record) onDisk.set(entry, record);
    }

    const agents: AgentRecord[] = [];
    const seen = new Set<string>();
    for (const entry of (await this.readRegistry(agentsPath))?.agents ?? []) {
      if (!entry?.name || seen.has(entry.name)) continue;
      const disk = onDisk.get(entry.name);
      if (!disk) continue; // stale entry: the agent's directory is gone
      agents.push({ ...disk, ...entry });
      seen.add(entry.name);
    }
    for (const [name, record] of onDisk) {
      if (!seen.has(name)) agents.push(record);
    }
    return agents;
  }

  async getAgent(repoPath: string, agentName: string): Promise<AgentRecord | undefined> {
    return (await this.discover(repoPath)).find(a => a.name === agentName);
  }

  /**
   * The paths `installAgent` would write for `agentName`, in write order.
   *
   * Exposed so a dry run can report what it would create without holding a
   * second copy of the layout.
   */
  planInstall(repoPath: string, agentName: string, extraFileNames: readonly string[] = []): string[] {
    const agentPath = this.agentDir(repoPath, agentName);
    return [
      path.join(agentPath, AGENT_CONFIG_FILE),
      path.join(agentPath, AGENT_RULES_FILE),
      ...extraFileNames.map(f => path.join(agentPath, path.basename(f))),
      path.join(this.agentsDir(repoPath), AGENT_REGISTRY_FILE),
    ];
  }

  /** Writes additional text files into an agent's directory, keyed by file name (e.g. `AGENT.md`). */
  async writeAgentFiles(repoPath: string, agentName: string, files: Readonly<Record<string, string>>): Promise<string[]> {
    const agentPath = this.agentDir(repoPath, agentName);
    await this.fs.ensureDir(agentPath);
    const written: string[] = [];
    for (const [fileName, content] of Object.entries(files)) {
      const target = path.join(agentPath, path.basename(fileName));
      await this.fs.writeFile(target, content);
      written.push(target);
    }
    return written;
  }

  /** Writes an agent's config and ruleset and records it in the registry. */
  async installAgent(repoPath: string, agentInfo: AgentRecord, rulesetContent: Record<string, unknown>): Promise<void> {
    const agentPath = this.agentDir(repoPath, agentInfo.name);
    await this.fs.ensureDir(agentPath);
    await this.fs.writeJson(path.join(agentPath, AGENT_CONFIG_FILE), agentInfo);
    await this.fs.writeJson(path.join(agentPath, AGENT_RULES_FILE), rulesetContent);
    await this.upsertRegistryEntry(repoPath, agentInfo);
  }

  /** Installs a built-in agent: config, ruleset, registry entry and its instructions file. */
  async installBuiltinAgent(repoPath: string, agent: BuiltinAgent): Promise<{ config: AgentRecord; rulesetPath: string; instructionsPath: string }> {
    const config = builtinAgentConfig(agent);
    await this.installAgent(repoPath, config, buildBuiltinAgentRuleset(agent));
    const [instructionsPath] = await this.writeAgentFiles(repoPath, agent.name, {
      [agent.instructionsFile]: renderBuiltinAgentInstructions(agent),
    });
    return { config, rulesetPath: this.rulesetPath(repoPath, agent.name), instructionsPath };
  }

  /**
   * Rewrites an installed agent's config and ruleset and its registry entry.
   * Returns false when the agent's directory does not exist.
   */
  async updateAgent(repoPath: string, agentName: string, config: AgentRecord, rulesetContent: Record<string, unknown>): Promise<boolean> {
    const agentPath = this.agentDir(repoPath, agentName);
    if (!(await this.fs.exists(agentPath))) return false;
    await this.fs.writeJson(path.join(agentPath, AGENT_CONFIG_FILE), config);
    await this.fs.writeJson(path.join(agentPath, AGENT_RULES_FILE), rulesetContent);
    await this.upsertRegistryEntry(repoPath, config);
    return true;
  }

  /**
   * Bumps an agent's patch version in its ruleset, config and registry entry.
   * Returns undefined when the agent or its ruleset is not installed.
   */
  async upgradeAgent(repoPath: string, agentName: string): Promise<AgentUpgradeResult | undefined> {
    const record = await this.getAgent(repoPath, agentName);
    const rulesetPath = this.rulesetPath(repoPath, agentName);
    if (!record || !(await this.fs.exists(rulesetPath))) return undefined;
    const ruleset = (await this.fs.readJson(rulesetPath)) as RulesetShape;
    const fromVersion = record.version || ruleset.agent?.version || '1.0.0';
    const toVersion = bumpPatchVersion(fromVersion);
    const agent: AgentRecord = { ...record, version: toVersion };
    ruleset.agent = { ...(ruleset.agent ?? { name: agentName }), version: toVersion };
    await this.updateAgent(repoPath, agentName, agent, ruleset);
    return { agent, fromVersion, toVersion, rulesetPath };
  }

  /**
   * Removes an agent: its directory and its registry entry, whichever exist.
   * Returns false when neither did.
   */
  async removeAgent(repoPath: string, agentName: string): Promise<boolean> {
    const agentsPath = this.agentsDir(repoPath);
    let removed = false;

    const registry = await this.readRegistry(agentsPath);
    if (registry) {
      const remaining = (registry.agents ?? []).filter(a => a.name !== agentName);
      if (remaining.length !== (registry.agents ?? []).length) {
        await this.writeRegistry(agentsPath, { agents: remaining, lastUpdated: new Date().toISOString() });
        removed = true;
      }
    }

    const agentPath = this.agentDir(repoPath, agentName);
    if (await this.fs.exists(agentPath)) {
      await this.fs.remove(agentPath);
      removed = true;
    }
    return removed;
  }

  /** Former name of {@link removeAgent}, kept for existing callers. */
  async unregister(repoPath: string, agentName: string): Promise<boolean> {
    return this.removeAgent(repoPath, agentName);
  }

  /** Stamps `lastValidated` on an agent's registry entry, recording the agent first if needed. */
  async updateLastValidated(repoPath: string, agentName: string): Promise<void> {
    const record = await this.getAgent(repoPath, agentName);
    if (!record) return;
    await this.upsertRegistryEntry(repoPath, { ...record, lastValidated: new Date().toISOString() }, true);
  }

  async exportManifest(repoPath: string): Promise<string> {
    const agents = await this.discover(repoPath);
    return JSON.stringify({
      version: '1.0',
      exportedAt: new Date().toISOString(),
      agentCount: agents.length,
      agents: agents.map(a => ({
        name: a.name,
        version: a.version,
        template: a.template,
        rulesets: a.rulesetFiles,
        installedAt: a.installedAt,
        status: a.lastValidated ? 'validated' : 'pending',
      })),
    }, null, 2);
  }

  // -------------------------------------------------------------------------

  /** An agent directory's record: its config, or one derived from its ruleset. */
  private async readAgentDir(agentsPath: string, entry: string): Promise<AgentRecord | undefined> {
    const agentPath = path.join(agentsPath, entry);
    const stat = await this.fs.stat(agentPath);
    if (!stat?.isDirectory()) return undefined;

    const configPath = path.join(agentPath, AGENT_CONFIG_FILE);
    if (await this.fs.exists(configPath)) {
      const config = (await this.fs.readJson(configPath)) as Partial<AgentRecord>;
      return {
        rulesetFiles: [AGENT_RULES_FILE],
        installedAt: '',
        ...config,
        name: config.name || entry,
        version: config.version || '1.0.0',
        template: config.template || 'standard',
      } as AgentRecord;
    }

    const rulesPath = path.join(agentPath, AGENT_RULES_FILE);
    if (await this.fs.exists(rulesPath)) {
      const ruleset = (await this.fs.readJson(rulesPath)) as RulesetShape;
      return {
        name: entry,
        version: ruleset.agent?.version || '1.0.0',
        template: ruleset.agent?.template || 'standard',
        rulesetFiles: [AGENT_RULES_FILE],
        installedAt: ruleset.agent?.installedAt || '',
      };
    }
    return undefined;
  }

  private async readRegistry(agentsPath: string): Promise<AgentRegistryFile | undefined> {
    const registryPath = path.join(agentsPath, AGENT_REGISTRY_FILE);
    if (!(await this.fs.exists(registryPath))) return undefined;
    const registry = (await this.fs.readJson(registryPath)) as AgentRegistryFile | undefined;
    return registry ? { ...registry, agents: Array.isArray(registry.agents) ? registry.agents : [] } : undefined;
  }

  private async writeRegistry(agentsPath: string, registry: AgentRegistryFile): Promise<void> {
    await this.fs.ensureDir(agentsPath);
    await this.fs.writeJson(path.join(agentsPath, AGENT_REGISTRY_FILE), registry);
  }

  /** Adds or replaces an agent's registry entry; writes only when something changed. */
  private async upsertRegistryEntry(repoPath: string, record: AgentRecord, merge = false): Promise<void> {
    const agentsPath = this.agentsDir(repoPath);
    const registry = (await this.readRegistry(agentsPath)) ?? { agents: [], lastUpdated: new Date().toISOString() };
    const before = JSON.stringify(registry.agents);
    const idx = registry.agents.findIndex(a => a.name === record.name);
    if (idx >= 0) registry.agents[idx] = merge ? { ...registry.agents[idx], ...record } : record;
    else registry.agents.push(record);
    if (JSON.stringify(registry.agents) !== before) {
      registry.lastUpdated = new Date().toISOString();
      await this.writeRegistry(agentsPath, registry);
    }
  }
}
