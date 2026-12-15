import * as os from 'os';
import * as path from 'path';
import * as fsExtra from 'fs-extra';
import { NodeFileSystemProvider } from '@beyondnet/evolith-infra-providers';
import { AgentRegistryService, AgentInfo } from './agent-registry.service';

const fs = new NodeFileSystemProvider().createFileSystem();

const agent = (name: string, version = '1.0.0'): AgentInfo => ({
  name, version, template: 'standard', rulesetFiles: ['agent.rules.json'], installedAt: '2026-01-01',
});

describe('AgentRegistryService', () => {
  let dir: string;
  let service: AgentRegistryService;
  const agentsDir = () => path.join(dir, 'rulesets', 'agents');
  const registryFile = () => path.join(agentsDir(), 'agents-registry.json');

  /** What `evolith-agent-install` (MCP) wrote before GH #878: a ruleset only. */
  async function writeMcpLegacyAgent(name: string, version = '1.0.0') {
    await fsExtra.ensureDir(path.join(agentsDir(), name));
    await fsExtra.writeJson(path.join(agentsDir(), name, 'agent.rules.json'), { agent: { name, version, template: 'minimal' } });
  }

  beforeEach(async () => {
    dir = await fsExtra.mkdtemp(path.join(os.tmpdir(), 'evolith-cli-registry-'));
    service = new AgentRegistryService(fs);
  });
  afterEach(() => fsExtra.remove(dir));

  it('returns an empty list when there is no agents directory', async () => {
    expect(await service.discover(dir)).toEqual([]);
  });

  it('installs config, ruleset and registry entry, and discovers the agent', async () => {
    await service.installAgent(dir, agent('agent-a'), { rules: [] });
    expect(await fsExtra.pathExists(path.join(agentsDir(), 'agent-a', 'agent.config.json'))).toBe(true);
    expect((await fsExtra.readJson(registryFile())).agents.map((a: AgentInfo) => a.name)).toEqual(['agent-a']);
    expect((await service.getAgent(dir, 'agent-a'))?.version).toBe('1.0.0');
    expect(await service.getAgent(dir, 'nonexistent')).toBeUndefined();
  });

  it('skips files in the agents directory', async () => {
    await fsExtra.ensureDir(agentsDir());
    await fsExtra.writeFile(path.join(agentsDir(), 'file.txt'), 'x');
    expect(await service.discover(dir)).toEqual([]);
  });

  // GH #878: the registry no longer hides agents the MCP server installed.
  it('discovers an agent installed through MCP next to an existing registry', async () => {
    await service.installAgent(dir, agent('agent-a'), { rules: [] });
    await writeMcpLegacyAgent('from-mcp', '1.4.0');
    const agents = await service.discover(dir);
    expect(agents.map(a => a.name)).toEqual(['agent-a', 'from-mcp']);
    expect(agents[1]).toMatchObject({ version: '1.4.0', template: 'minimal' });
  });

  it('updates an agent the registry did not know and records it', async () => {
    await service.installAgent(dir, agent('agent-a'), { rules: [] });
    await writeMcpLegacyAgent('from-mcp');
    expect(await service.updateAgent(dir, 'from-mcp', agent('from-mcp', '1.0.1'), { agent: { version: '1.0.1' } })).toBe(true);
    expect((await fsExtra.readJson(registryFile())).agents.find((a: AgentInfo) => a.name === 'from-mcp').version).toBe('1.0.1');
    expect(await service.updateAgent(dir, 'ghost', agent('ghost'), {})).toBe(false);
  });

  it('unregisters an agent with or without a registry entry', async () => {
    await service.installAgent(dir, agent('agent-a'), { rules: [] });
    await writeMcpLegacyAgent('from-mcp');
    expect(await service.unregister(dir, 'agent-a')).toBe(true);
    expect(await service.unregister(dir, 'from-mcp')).toBe(true);
    expect(await service.discover(dir)).toEqual([]);
    expect(await service.unregister(dir, 'nonexistent')).toBe(false);
  });
});
