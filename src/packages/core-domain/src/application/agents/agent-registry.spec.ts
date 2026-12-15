import * as nodeFs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { IFileSystem } from '../../domain/interfaces';
import { AgentRegistry, bumpPatchVersion } from './agent-registry';
import { findBuiltinAgent } from './builtin-agents';

/** Minimal IFileSystem over a real temp directory. */
function realFs(): IFileSystem {
  const p = nodeFs.promises;
  return {
    readFile: f => p.readFile(f, 'utf8'),
    readFileBuffer: f => p.readFile(f),
    writeFile: (f, c) => p.writeFile(f, c, 'utf8'),
    exists: async f => nodeFs.existsSync(f),
    existsSync: f => nodeFs.existsSync(f),
    readJson: async f => JSON.parse(await p.readFile(f, 'utf8')),
    writeJson: (f, c) => p.writeFile(f, JSON.stringify(c, null, 2)),
    mkdir: async f => { await p.mkdir(f, { recursive: true }); },
    readdir: async () => [],
    readdirNames: f => p.readdir(f),
    copy: (a, b) => p.copyFile(a, b),
    ensureDir: async f => { await p.mkdir(f, { recursive: true }); },
    ensureFile: async f => { await p.mkdir(path.dirname(f), { recursive: true }); if (!nodeFs.existsSync(f)) await p.writeFile(f, ''); },
    stat: f => p.stat(f),
    remove: f => p.rm(f, { recursive: true, force: true }),
  };
}

const agentsDir = (dir: string) => path.join(dir, 'rulesets', 'agents');
const readRegistry = (dir: string) => JSON.parse(nodeFs.readFileSync(path.join(agentsDir(dir), 'agents-registry.json'), 'utf8'));

/** The layout an MCP server before GH #878 wrote: a ruleset and nothing else. */
function writeLegacyMcpAgent(dir: string, name: string, version = '1.0.0') {
  const d = path.join(agentsDir(dir), name);
  nodeFs.mkdirSync(d, { recursive: true });
  nodeFs.writeFileSync(path.join(d, 'agent.rules.json'), JSON.stringify({ agent: { name, version, template: 'standard', installedAt: '2026-01-01' } }));
}

describe('AgentRegistry (GH #878)', () => {
  let dir: string;
  let registry: AgentRegistry;

  beforeEach(() => {
    dir = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'evolith-agent-registry-'));
    registry = new AgentRegistry(realFs());
  });
  afterEach(() => nodeFs.rmSync(dir, { recursive: true, force: true }));

  it('finds nothing when there is no agents directory', async () => {
    expect(await registry.discover(dir)).toEqual([]);
  });

  it('installs a built-in agent as config, ruleset, registry entry and AGENT.md', async () => {
    const { config, rulesetPath, instructionsPath } = await registry.installBuiltinAgent(dir, findBuiltinAgent('kratos')!);
    expect(config.name).toBe('kratos');
    expect(nodeFs.existsSync(path.join(agentsDir(dir), 'kratos', 'agent.config.json'))).toBe(true);
    expect(nodeFs.existsSync(rulesetPath)).toBe(true);
    expect(nodeFs.existsSync(instructionsPath)).toBe(true);
    expect(readRegistry(dir).agents.map((a: { name: string }) => a.name)).toEqual(['kratos']);
  });

  it('merges the registry with agent directories it does not know', async () => {
    await registry.installBuiltinAgent(dir, findBuiltinAgent('kratos')!);
    writeLegacyMcpAgent(dir, 'guardian', '1.2.0');

    const agents = await registry.discover(dir);
    expect(agents.map(a => a.name)).toEqual(['kratos', 'guardian']);
    expect(agents[1]).toMatchObject({ version: '1.2.0', template: 'standard', rulesetFiles: ['agent.rules.json'] });
  });

  it('drops registry entries whose directory is gone', async () => {
    await registry.installBuiltinAgent(dir, findBuiltinAgent('kratos')!);
    nodeFs.rmSync(path.join(agentsDir(dir), 'kratos'), { recursive: true });
    expect(await registry.discover(dir)).toEqual([]);
  });

  it('upgrades the version in ruleset, config and registry, also for an agent the registry did not know', async () => {
    await registry.installBuiltinAgent(dir, findBuiltinAgent('kratos')!);
    writeLegacyMcpAgent(dir, 'guardian', '1.0.9');

    const result = await registry.upgradeAgent(dir, 'guardian');
    expect(result).toMatchObject({ fromVersion: '1.0.9', toVersion: '1.0.10' });
    const d = path.join(agentsDir(dir), 'guardian');
    expect(JSON.parse(nodeFs.readFileSync(path.join(d, 'agent.rules.json'), 'utf8')).agent.version).toBe('1.0.10');
    expect(JSON.parse(nodeFs.readFileSync(path.join(d, 'agent.config.json'), 'utf8')).version).toBe('1.0.10');
    expect(readRegistry(dir).agents.find((a: { name: string }) => a.name === 'guardian').version).toBe('1.0.10');
    expect(await registry.upgradeAgent(dir, 'ghost')).toBeUndefined();
  });

  it('removes the directory and the registry entry, with or without a registry', async () => {
    await registry.installBuiltinAgent(dir, findBuiltinAgent('kratos')!);
    expect(await registry.removeAgent(dir, 'kratos')).toBe(true);
    expect(readRegistry(dir).agents).toEqual([]);
    expect(nodeFs.existsSync(path.join(agentsDir(dir), 'kratos'))).toBe(false);

    nodeFs.rmSync(path.join(agentsDir(dir), 'agents-registry.json'));
    writeLegacyMcpAgent(dir, 'guardian');
    expect(await registry.unregister(dir, 'guardian')).toBe(true);
    expect(await registry.discover(dir)).toEqual([]);
    expect(await registry.removeAgent(dir, 'ghost')).toBe(false);
  });

  it('stamps lastValidated, recording an unregistered agent first', async () => {
    writeLegacyMcpAgent(dir, 'guardian');
    await registry.updateLastValidated(dir, 'guardian');
    expect((await registry.getAgent(dir, 'guardian'))?.lastValidated).toEqual(expect.any(String));
  });

  it('bumps the patch part of a version', () => {
    expect(bumpPatchVersion('1.2.3')).toBe('1.2.4');
    expect(bumpPatchVersion('2')).toBe('2.0.1');
  });
});
