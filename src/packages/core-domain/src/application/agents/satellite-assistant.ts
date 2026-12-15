/**
 * Installs the built-in agents and the assistant bridge in a satellite that is
 * built through the GitHub API (`evolith satellite create` / `adopt`, MCP
 * `evolith-satellite-create` / `-adopt`), so it starts with the same files
 * `evolith init --agents` writes on disk.
 *
 * Everything is computed in memory — `renderAssistantBridge` is pure — and then
 * committed through the {@link IGitHubApiClient}. On adopt the repository's
 * files are respected: bridge files are merged with `mergeBridgeFile` against
 * the remote content, the agent registry keeps its other entries, and when the
 * client cannot read files nothing that might already exist is overwritten.
 */
import type { IGitHubApiClient } from '../../domain/github-api-client.interface';
import { AGENTS_DIR, BridgeAgent, orderBridgeAgents, parseAgentInstructions } from './assistant-bridge-model';
import { renderAssistantBridge } from './assistant-bridge-render';
import { mergeBridgeFile } from './assistant-bridge-merge';
import {
  BuiltinAgent,
  buildBuiltinAgentRuleset,
  findBuiltinAgent,
  findBuiltinAgentSuite,
  renderBuiltinAgentInstructions,
  suiteAgents,
} from './builtin-agents';
import { AGENT_CONFIG_FILE, AGENT_REGISTRY_FILE, AGENT_RULES_FILE, AgentRecord, builtinAgentConfig } from './agent-registry';

export interface SatelliteAssistantOptions {
  /** Built-in agents to install: `sdlc`, `all`, `kratos`, persona names or handles. Empty: bridge only. */
  readonly agents?: readonly string[];
  /** Pin for the MCP server the bridge configures. */
  readonly mcpVersion?: string;
}

export interface SatelliteAssistantRequest extends SatelliteAssistantOptions {
  readonly owner: string;
  readonly repo: string;
  /** `create`: a fresh repository, every file is written. `adopt`: existing files are respected. */
  readonly mode: 'create' | 'adopt';
  /** Shown in the AGENTS.md heading; defaults to `repo`. */
  readonly repoName?: string;
  /** Branch to commit to; the repository's default branch when absent. */
  readonly branch?: string;
  /** ADR-0109 workspace project: every path is written under it. */
  readonly subpath?: string;
}

export interface SatelliteAssistantResult {
  /** Built-in agents installed, in bridge order. */
  readonly agents: string[];
  /** Requested names that match no built-in agent or suite; not installed. */
  readonly unknown: string[];
  readonly written: string[];
  readonly unchanged: string[];
  readonly skipped: { path: string; reason: string }[];
}

/** One file to commit, path relative to the repository root. */
export interface SatelliteFile {
  readonly path: string;
  readonly content: string;
}

// ---------------------------------------------------------------------------
// Pure part
// ---------------------------------------------------------------------------

/**
 * Resolves names (`sdlc`, `all`, `kratos`, `@architect`…) to built-in agents,
 * suites expanded and duplicates removed. Unknown names come back apart.
 */
export function resolveBuiltinAgentNames(names: readonly string[]): { agents: BuiltinAgent[]; unknown: string[] } {
  const agents: BuiltinAgent[] = [];
  const unknown: string[] = [];
  for (const raw of names.map(n => n.trim()).filter(Boolean)) {
    const suite = findBuiltinAgentSuite(raw);
    const found = suite ? suiteAgents(suite) : [findBuiltinAgent(raw)].filter((a): a is BuiltinAgent => a !== undefined);
    if (found.length === 0) unknown.push(raw);
    for (const a of found) if (!agents.some(x => x.name === a.name)) agents.push(a);
  }
  return { agents, unknown };
}

/** Splits a `--agents a,b` value; `undefined` or blank means none. */
export function parseAgentList(value: string | readonly string[] | undefined): string[] {
  if (value === undefined) return [];
  const parts = typeof value === 'string' ? value.split(',') : value.flatMap(v => String(v).split(','));
  return parts.map(v => v.trim()).filter(Boolean);
}

/** The agent record `AgentRegistry` writes for a built-in agent, with a fixed install time. */
function satelliteAgentConfig(agent: BuiltinAgent, installedAt: string): AgentRecord {
  return { ...builtinAgentConfig(agent), installedAt };
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * The files of each built-in agent: `agent.config.json`, `agent.rules.json` and
 * its `AGENT.md` (registry apart), the same layout and content `AgentRegistry`
 * writes on disk, rendered in memory for a commit.
 */
export function renderBuiltinAgentFiles(agents: readonly BuiltinAgent[], installedAt: string): SatelliteFile[] {
  return agents.flatMap(agent => [
    { path: `${AGENTS_DIR}/${agent.name}/${AGENT_CONFIG_FILE}`, content: json(satelliteAgentConfig(agent, installedAt)) },
    { path: `${AGENTS_DIR}/${agent.name}/${AGENT_RULES_FILE}`, content: json(buildBuiltinAgentRuleset(agent)) },
    { path: `${AGENTS_DIR}/${agent.name}/${agent.instructionsFile}`, content: renderBuiltinAgentInstructions(agent) },
  ]);
}

/** `agents-registry.json` with these agents added or replaced; other entries are kept. */
/** A kept `agent.config.json` as a registry record, or `undefined` if it is not one. */
function parseAgentRecord(content: string): AgentRecord | undefined {
  try {
    const parsed = JSON.parse(content) as Partial<AgentRecord> | null;
    return parsed && typeof parsed.name === 'string' && parsed.name !== '' ? (parsed as AgentRecord) : undefined;
  } catch {
    return undefined;
  }
}

export function mergeAgentRegistry(existing: string | undefined, configs: readonly AgentRecord[], now: string): string {
  let agents: { name: string }[] = [];
  if (existing !== undefined) {
    const parsed = JSON.parse(existing) as { agents?: { name: string }[] };
    agents = Array.isArray(parsed?.agents) ? [...parsed.agents] : [];
  }
  for (const config of configs) {
    const i = agents.findIndex(a => a.name === config.name);
    if (i >= 0) agents[i] = config;
    else agents.push(config);
  }
  return json({ agents, lastUpdated: now });
}

/** The bridge agents of a set of built-in agents, read back from the AGENT.md they install. */
export function builtinBridgeAgents(agents: readonly BuiltinAgent[]): BridgeAgent[] {
  return orderBridgeAgents(agents.map(a => parseAgentInstructions(a.name, renderBuiltinAgentInstructions(a))));
}

// ---------------------------------------------------------------------------
// Commit through the GitHub client
// ---------------------------------------------------------------------------

function trimSlashes(s: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && s[a] === '/') a++;
  while (b > a && s[b - 1] === '/') b--;
  return s.slice(a, b);
}
const join = (subpath: string | undefined, p: string) => (subpath ? `${trimSlashes(subpath)}/${p}` : p);

/**
 * Installs the requested built-in agents and the assistant bridge in a GitHub
 * repository. Files are committed in one commit when the client supports it
 * (`commitFiles`), else one `pushFile` each.
 */
export async function installSatelliteAssistant(
  github: IGitHubApiClient,
  request: SatelliteAssistantRequest,
): Promise<SatelliteAssistantResult> {
  const now = new Date().toISOString();
  const { agents, unknown } = resolveBuiltinAgentNames(request.agents ?? []);
  const result: SatelliteAssistantResult = {
    agents: builtinBridgeAgents(agents).map(a => a.name),
    unknown,
    written: [],
    unchanged: [],
    skipped: [],
  };
  const canRead = typeof github.getFileContent === 'function';
  const adopt = request.mode === 'adopt';
  const read = async (p: string): Promise<string | undefined> =>
    (await github.getFileContent!(request.owner, request.repo, join(request.subpath, p), request.branch)) ?? undefined;
  const cannotRead = { reason: 'the repository could not be read to merge it; run `evolith agents sync` in a clone' };

  const toWrite: SatelliteFile[] = [];
  const add = (p: string, content: string) => {
    toWrite.push({ path: join(request.subpath, p), content });
    result.written.push(p);
  };

  // 1. The agents. Their files are Core-defined and namespaced per agent. A new
  //    repository gets them written; on adopt, a file the repository already has
  //    is kept (unchanged, or skipped if it was edited) so adoption never
  //    discards the user's customised config, ruleset or AGENT.md.
  //    A kept `agent.config.json` is also what the registry records for that
  //    agent, so the registry never contradicts the config it sits beside.
  const keptConfigs = new Map<string, AgentRecord>();
  for (const file of renderBuiltinAgentFiles(agents, now)) {
    const existing = adopt && canRead ? await read(file.path) : undefined;
    if (existing === undefined) add(file.path, file.content);
    else if (existing === file.content) result.unchanged.push(file.path);
    else result.skipped.push({ path: file.path, reason: 'already in the repository; kept as is (upgrade it with `evolith agents --upgrade`)' });
    if (existing !== undefined && file.path.endsWith(`/${AGENT_CONFIG_FILE}`)) {
      const kept = parseAgentRecord(existing);
      if (kept) keptConfigs.set(file.path.split('/').slice(-2, -1)[0], kept);
    }
  }
  if (agents.length > 0) {
    const registryPath = `${AGENTS_DIR}/${AGENT_REGISTRY_FILE}`;
    const configs = agents.map(a => keptConfigs.get(a.name) ?? satelliteAgentConfig(a, now));
    if (!adopt) {
      add(registryPath, mergeAgentRegistry(undefined, configs, now));
    } else if (!canRead) {
      result.skipped.push({ path: registryPath, ...cannotRead });
    } else {
      const existing = await read(registryPath);
      try {
        add(registryPath, mergeAgentRegistry(existing, configs, now));
      } catch {
        result.skipped.push({ path: registryPath, reason: 'not valid JSON; register the agents with `evolith agents sync`' });
      }
    }
  }

  // 2. The bridge, written even with no agents (the skeleton `init` writes).
  const bridge = renderAssistantBridge(builtinBridgeAgents(agents), {
    repoName: request.repoName || request.repo,
    mcpVersion: request.mcpVersion,
  });
  for (const file of bridge) {
    if (adopt && !canRead) {
      result.skipped.push({ path: file.path, ...cannotRead });
      continue;
    }
    const outcome = mergeBridgeFile(file, adopt ? await read(file.path) : undefined);
    if (outcome.action === 'write') add(file.path, outcome.content);
    else if (outcome.action === 'unchanged') result.unchanged.push(file.path);
    else result.skipped.push({ path: file.path, reason: outcome.reason });
  }

  if (toWrite.length === 0) return result;
  const message = agents.length > 0
    ? `chore(evolith): install agents (${result.agents.join(', ')}) and the assistant bridge`
    : 'chore(evolith): add the assistant bridge (AGENTS.md, CLAUDE.md, MCP config)';
  if (typeof github.commitFiles === 'function') {
    await github.commitFiles(request.owner, request.repo, { files: toWrite, message, branch: request.branch });
  } else {
    for (const file of toWrite) {
      await github.pushFile(request.owner, request.repo, { path: file.path, content: file.content, message, branch: request.branch });
    }
  }
  return result;
}
