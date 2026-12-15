import type { IGitHubApiClient } from '../../domain/github-api-client.interface';
import {
  installSatelliteAssistant,
  mergeAgentRegistry,
  parseAgentList,
  resolveBuiltinAgentNames,
} from './satellite-assistant';
import { builtinAgentConfig } from './agent-registry';
import { findBuiltinAgent, SDLC_SUITE, suiteAgents } from './builtin-agents';
import { GENERATED_NOTICE } from './assistant-bridge-model';

type Remote = Record<string, string>;

/** A GitHub client double: no network, an in-memory repository. */
function makeClient(remote: Remote = {}, opts: { read?: boolean; batch?: boolean } = {}) {
  const { read = true, batch = true } = opts;
  const client = {
    validateToken: jest.fn(),
    createRepository: jest.fn(),
    getRepository: jest.fn(),
    applyBranchProtection: jest.fn(),
    pushFile: jest.fn().mockResolvedValue(undefined),
    createWebhook: jest.fn(),
    addTopics: jest.fn(),
    ...(read ? { getFileContent: jest.fn(async (_o: string, _r: string, p: string) => remote[p] ?? null) } : {}),
    ...(batch ? { commitFiles: jest.fn().mockResolvedValue(undefined) } : {}),
  };
  return client as unknown as jest.Mocked<Required<IGitHubApiClient>>;
}

function committed(client: jest.Mocked<Required<IGitHubApiClient>>): Remote {
  const files: Remote = {};
  for (const [, , params] of client.commitFiles.mock.calls) for (const f of params.files) files[f.path] = f.content;
  for (const [, , params] of client.pushFile.mock.calls) files[params.path] = params.content;
  return files;
}

describe('satellite assistant', () => {
  it('parses and resolves agent names, suites expanded, unknown kept apart', () => {
    expect(parseAgentList(' sdlc, kratos ,,')).toEqual(['sdlc', 'kratos']);
    expect(parseAgentList(undefined)).toEqual([]);
    const { agents, unknown } = resolveBuiltinAgentNames(['sdlc', 'kratos', 'nope']);
    expect(agents.map(a => a.name)).toEqual(suiteAgents(SDLC_SUITE).map(a => a.name));
    expect(unknown).toEqual(['nope']);
  });

  it('create: commits agent files, registry and the whole bridge in one commit', async () => {
    const client = makeClient();
    const result = await installSatelliteAssistant(client, { owner: 'acme', repo: 'sat', mode: 'create', agents: ['kratos'], mcpVersion: '9.9.9', branch: 'main' });

    expect(client.commitFiles).toHaveBeenCalledTimes(1);
    expect(client.getFileContent).not.toHaveBeenCalled();
    expect(client.commitFiles.mock.calls[0][2].branch).toBe('main');
    const files = committed(client);
    expect(Object.keys(files)).toEqual(expect.arrayContaining([
      'rulesets/agents/kratos/agent.config.json',
      'rulesets/agents/kratos/agent.rules.json',
      'rulesets/agents/kratos/AGENT.md',
      'rulesets/agents/agents-registry.json',
      'AGENTS.md', 'AGENTS.es.md', 'CLAUDE.md', '.github/copilot-instructions.md',
      '.cursor/rules/evolith-agents.mdc', '.claude/agents/kratos.md',
      '.mcp.json', '.cursor/mcp.json', '.vscode/mcp.json',
    ]));
    expect(JSON.parse(files['rulesets/agents/agents-registry.json']).agents.map((a: { name: string }) => a.name)).toEqual(['kratos']);
    expect(files['AGENTS.md']).toContain('# AGENTS.md — sat');
    expect(files['AGENTS.md']).toContain('`@kratos`');
    expect(JSON.parse(files['.mcp.json']).mcpServers.evolith.args).toEqual(['-y', '@beyondnet/evolith-mcp@9.9.9']);
    expect(result).toMatchObject({ agents: ['kratos'], unknown: [], skipped: [] });
  });

  it('writes the bridge skeleton when no agents are requested', async () => {
    const client = makeClient();
    const result = await installSatelliteAssistant(client, { owner: 'acme', repo: 'sat', mode: 'create' });
    const files = committed(client);
    expect(Object.keys(files).some(p => p.startsWith('rulesets/'))).toBe(false);
    expect(files['AGENTS.md']).toContain('No agents installed yet');
    expect(files['CLAUDE.md']).toContain('@AGENTS.md');
    expect(files['.mcp.json']).toBeDefined();
    expect(result.agents).toEqual([]);
    expect(client.commitFiles.mock.calls[0][2].message).toMatch(/assistant bridge/);
  });

  it('falls back to one pushFile per file when the client cannot batch', async () => {
    const client = makeClient({}, { batch: false });
    const result = await installSatelliteAssistant(client, { owner: 'acme', repo: 'sat', mode: 'create' });
    expect(client.pushFile).toHaveBeenCalledTimes(result.written.length);
  });

  it('prefixes every path with the workspace subpath', async () => {
    const client = makeClient();
    await installSatelliteAssistant(client, { owner: 'acme', repo: 'mono', mode: 'create', subpath: 'apps/web/', agents: ['kratos'] });
    const paths = Object.keys(committed(client));
    expect(paths.every(p => p.startsWith('apps/web/'))).toBe(true);
    expect(paths).toContain('apps/web/AGENTS.md');
  });

  it('adopt: merges with the remote files and keeps the registry entries', async () => {
    const other = { name: 'custom', version: '1.0.0' };
    const kratos = findBuiltinAgent('kratos')!;
    const remote: Remote = {
      'CLAUDE.md': '# Project notes\n\nOur conventions.\n',
      '.cursor/rules/evolith-agents.mdc': 'my own rule\n',
      '.mcp.json': JSON.stringify({ mcpServers: { other: { command: 'x' } } }),
      'rulesets/agents/agents-registry.json': JSON.stringify({ agents: [other, { ...builtinAgentConfig(kratos), installedAt: 'old' }], lastUpdated: 'old' }),
    };
    const client = makeClient(remote);
    const result = await installSatelliteAssistant(client, { owner: 'acme', repo: 'sat', mode: 'adopt', agents: ['kratos'] });
    const files = committed(client);

    expect(files['CLAUDE.md']).toMatch(/^# Project notes\n\nOur conventions\.\n\n<!-- evolith:agents:start/);
    expect(files['.cursor/rules/evolith-agents.mdc']).toBeUndefined();
    expect(result.skipped).toEqual([expect.objectContaining({ path: '.cursor/rules/evolith-agents.mdc' })]);
    expect(Object.keys(JSON.parse(files['.mcp.json']).mcpServers)).toEqual(['other', 'evolith']);
    const registry = JSON.parse(files['rulesets/agents/agents-registry.json']);
    expect(registry.agents.map((a: { name: string }) => a.name)).toEqual(['custom', 'kratos']);
    expect(registry.agents[1].installedAt).not.toBe('old');
    expect(files['.claude/agents/kratos.md']).toContain(GENERATED_NOTICE);
  });

  it('adopt: an up-to-date repository gets no commit', async () => {
    const first = makeClient();
    await installSatelliteAssistant(first, { owner: 'acme', repo: 'sat', mode: 'create' });
    const client = makeClient(committed(first));
    const result = await installSatelliteAssistant(client, { owner: 'acme', repo: 'sat', mode: 'adopt' });
    expect(client.commitFiles).not.toHaveBeenCalled();
    expect(result.written).toEqual([]);
    expect(result.unchanged.length).toBeGreaterThan(0);
  });

  it('adopt without a readable client: writes only the agent folders, skips what could exist', async () => {
    const client = makeClient({}, { read: false });
    const result = await installSatelliteAssistant(client, { owner: 'acme', repo: 'sat', mode: 'adopt', agents: ['kratos'] });
    const paths = Object.keys(committed(client));
    expect(paths.every(p => p.startsWith('rulesets/agents/kratos/'))).toBe(true);
    expect(result.skipped.map(s => s.path)).toEqual(expect.arrayContaining(['rulesets/agents/agents-registry.json', 'AGENTS.md', 'CLAUDE.md', '.mcp.json']));
  });

  it('adopt: keeps an agent file the repository already has instead of overwriting it', async () => {
    const custom = '# Kratos (our fork)\n\nTeam-specific instructions.\n';
    const client = makeClient({ 'rulesets/agents/kratos/AGENT.md': custom });
    const result = await installSatelliteAssistant(client, { owner: 'acme', repo: 'sat', mode: 'adopt', agents: ['kratos'] });
    const files = committed(client);
    expect(files['rulesets/agents/kratos/AGENT.md']).toBeUndefined();
    expect(result.skipped).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'rulesets/agents/kratos/AGENT.md' })]));
    expect(files['rulesets/agents/kratos/agent.rules.json']).toBeDefined();
  });

  it('adopt: the registry records a kept agent.config.json, not the built-in defaults', async () => {
    const kratos = findBuiltinAgent('kratos')!;
    const custom = { ...builtinAgentConfig(kratos), version: '9.9.9-team', rulesets: ['team.rules.json'] };
    const client = makeClient({ 'rulesets/agents/kratos/agent.config.json': JSON.stringify(custom, null, 2) });
    await installSatelliteAssistant(client, { owner: 'acme', repo: 'sat', mode: 'adopt', agents: ['kratos'] });
    const files = committed(client);
    expect(files['rulesets/agents/kratos/agent.config.json']).toBeUndefined();
    const entry = JSON.parse(files['rulesets/agents/agents-registry.json']).agents.find((a: { name: string }) => a.name === 'kratos');
    expect(entry).toEqual(expect.objectContaining({ version: '9.9.9-team', rulesets: ['team.rules.json'] }));
  });

  it('adopt: an unreadable registry is skipped, not overwritten', async () => {
    const client = makeClient({ 'rulesets/agents/agents-registry.json': '{oops' });
    const result = await installSatelliteAssistant(client, { owner: 'acme', repo: 'sat', mode: 'adopt', agents: ['kratos'] });
    expect(committed(client)['rulesets/agents/agents-registry.json']).toBeUndefined();
    expect(result.skipped.map(s => s.path)).toContain('rulesets/agents/agents-registry.json');
  });

  it('mergeAgentRegistry starts a registry when there is none', () => {
    const reg = JSON.parse(mergeAgentRegistry(undefined, [builtinAgentConfig(findBuiltinAgent('kratos')!)], 'now'));
    expect(reg).toEqual({ agents: [expect.objectContaining({ name: 'kratos' })], lastUpdated: 'now' });
  });
});
