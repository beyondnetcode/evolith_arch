import * as os from 'node:os';
import * as path from 'node:path';
import * as fsExtra from 'fs-extra';
import { NodeFileSystemProvider } from '@beyondnet/evolith-infra-providers';
import { AgentRegistry } from '@beyondnet/evolith-core-domain/application/agents/agent-registry';
import { findBuiltinAgent } from '@beyondnet/evolith-core-domain/application/agents/builtin-agents';
import { createAgentTools } from './agent.tools';
import { McpTool } from '../mcp/tool.interface';

const fs = new NodeFileSystemProvider().createFileSystem();

function byName(tools: McpTool[], name: string): McpTool {
  return tools.find((t) => t.schema.name === name)!;
}

describe('agent tools', () => {
  let dir: string;
  let tools: McpTool[];

  beforeEach(async () => {
    dir = await fsExtra.mkdtemp(path.join(os.tmpdir(), 'evolith-agent-'));
    tools = createAgentTools(fs);
  });
  afterEach(() => fsExtra.remove(dir));

  it('installs, lists, validates, upgrades and removes an agent', async () => {
    const install = (await byName(tools, 'evolith-agent-install').execute({ name: 'guardian', dir })) as { success: boolean };
    expect(install.success).toBe(true);

    const list = (await byName(tools, 'evolith-agent-list').execute({ dir })) as { count: number; agents: unknown[] };
    expect(list.count).toBe(1);

    const validate = (await byName(tools, 'evolith-agent-validate').execute({ name: 'guardian', dir })) as { valid: boolean };
    expect(validate.valid).toBe(true);

    const upgrade = (await byName(tools, 'evolith-agent-upgrade').execute({ name: 'guardian', dir })) as {
      fromVersion: string;
      toVersion: string;
    };
    expect(upgrade.fromVersion).toBe('1.0.0');
    expect(upgrade.toVersion).toBe('1.0.1');

    const remove = (await byName(tools, 'evolith-agent-remove').execute({ name: 'guardian', dir })) as { success: boolean };
    expect(remove.success).toBe(true);

    const after = (await byName(tools, 'evolith-agent-list').execute({ dir })) as { agents: unknown[] };
    expect(after.agents).toEqual([]);
  });

  it('throws for a missing agent on both validate and upgrade', async () => {
    // Previously validate returned `{valid:false}` for a missing agent while
    // upgrade threw -- the asymmetry this test used to codify. A missing ruleset
    // is an absent resource on every surface, not a negative verdict, so it
    // fails the same way the CLI's RULESET_NOT_FOUND envelope does.
    await expect(byName(tools, 'evolith-agent-validate').execute({ name: 'ghost', dir })).rejects.toThrow('Ruleset file not found');
    await expect(byName(tools, 'evolith-agent-upgrade').execute({ name: 'ghost', dir })).rejects.toThrow("Agent 'ghost' not found");
  });

  it('reports an invalid ruleset as a negative verdict, not a failed call', async () => {
    await byName(tools, 'evolith-agent-install').execute({ name: 'broken', dir });
    const rulesetPath = path.join(dir, 'rulesets', 'agents', 'broken', 'agent.rules.json');
    await fs.writeJson(rulesetPath, { agent: { name: 'broken' }, ruleset: { version: '1.0.0' }, principles: [{ principle: 'no id, no severity' }] });

    const result = (await byName(tools, 'evolith-agent-validate').execute({ name: 'broken', dir })) as {
      passed: boolean; issuesCount: number; valid: boolean;
      issues: Array<{ field: string }>;
    };

    // The call succeeds; the verdict is negative and carries its reasons.
    expect(result.passed).toBe(false);
    expect(result.valid).toBe(false);
    expect(result.issuesCount).toBeGreaterThan(0);
    // The two principle checks the CLI had and MCP lacked, so both surfaces
    // now reach the same verdict on the same ruleset.
    expect(result.issues.map((i) => i.field)).toEqual(
      expect.arrayContaining(['principle.missing-id', 'principle.missing-severity']),
    );
  });

  it('supports minimal and enterprise templates', async () => {
    await byName(tools, 'evolith-agent-install').execute({ name: 'ent', template: 'enterprise', dir });
    const content = await fs.readJson(path.join(dir, 'rulesets', 'agents', 'ent', 'agent.rules.json'));
    expect((content as { principles: unknown[] }).principles).toHaveLength(3);
  });
  it('always suggests Kratos while it is not installed, and installs it as the Core defines it', async () => {
    const empty = (await byName(tools, 'evolith-agent-list').execute({ dir })) as { suggested: Array<{ name: string; recommended: boolean }> };
    expect(empty.suggested[0]).toEqual(expect.objectContaining({ name: 'kratos', recommended: true }));

    const install = (await byName(tools, 'evolith-agent-install').execute({ name: 'kratos', dir })) as {
      builtin: boolean;
      template: string;
      instructionsPath: string;
    };
    expect(install.builtin).toBe(true);
    expect(install.template).toBe('kratos');
    expect(await fsExtra.readFile(install.instructionsPath, 'utf8')).toContain('KRA-01');

    const validate = (await byName(tools, 'evolith-agent-validate').execute({ name: 'kratos', dir })) as { valid: boolean };
    expect(validate.valid).toBe(true);

    const after = (await byName(tools, 'evolith-agent-list').execute({ dir })) as { suggested: Array<{ name: string }>; count: number };
    expect(after.count).toBe(1);
    expect(after.suggested.map(s => s.name)).not.toContain('kratos');
  });

  it('lists the SDLC personas and the suite while they are not installed', async () => {
    const empty = (await byName(tools, 'evolith-agent-list').execute({ dir })) as {
      suggested: Array<{ name: string; handle: string | null }>;
      suites: Array<{ name: string; missing: string[] }>;
    };
    const handles = empty.suggested.map(s => s.handle);
    for (const h of ['@winston', '@po', '@analyst', '@pm', '@architect', '@sm', '@dev', '@qa', '@docs', '@devops']) {
      expect(handles).toContain(h);
    }
    expect(empty.suites).toEqual([expect.objectContaining({ name: 'sdlc' })]);
    expect(empty.suites[0].missing).toHaveLength(empty.suggested.length);
  });

  it('installs one persona by its handle, with an AGENT.md carrying the seven sections', async () => {
    const install = (await byName(tools, 'evolith-agent-install').execute({ name: '@architect', dir })) as {
      agent: string;
      template: string;
      instructionsPath: string;
    };
    expect(install.agent).toBe('architect');
    expect(install.template).toBe('sdlc-persona');
    expect(install.instructionsPath).toBe(path.join(dir, 'rulesets', 'agents', 'architect', 'AGENT.md'));
    const md = await fsExtra.readFile(install.instructionsPath, 'utf8');
    for (const h of ['Scope', 'Inputs', 'Outputs', 'Constraints', 'Handoff', 'Validation checklist', 'Audit output format']) {
      expect(md).toContain(`## ${h}\n`);
    }
    const validate = (await byName(tools, 'evolith-agent-validate').execute({ name: 'architect', dir })) as { valid: boolean };
    expect(validate.valid).toBe(true);
  });

  it('installs the whole suite with one call, and then suggests nothing', async () => {
    const install = (await byName(tools, 'evolith-agent-install').execute({ name: 'sdlc', dir })) as {
      suite: string;
      count: number;
      agents: Array<{ agent: string }>;
    };
    expect(install.suite).toBe('sdlc');
    expect(install.agents.map(a => a.agent)).toEqual(expect.arrayContaining(['kratos', 'winston', 'architect', 'devops']));
    const after = (await byName(tools, 'evolith-agent-list').execute({ dir })) as { suggested: unknown[]; suites: unknown[]; count: number };
    expect(after.count).toBe(install.count);
    expect(after.suggested).toEqual([]);
    expect(after.suites).toEqual([]);
  });

  it('writes the assistant bridge on install and keeps it in step on remove', async () => {
    await byName(tools, 'evolith-agent-install').execute({ name: 'sdlc', dir });
    const ent = (await byName(tools, 'evolith-agent-install').execute({ name: 'bruce', template: 'enterprise', dir })) as {
      bridge: { agents: string[]; instructionsCreated: string[] };
    };
    expect(ent.bridge.agents).toHaveLength(14);
    expect(ent.bridge.agents[0]).toBe('orchestrator');
    expect(ent.bridge.instructionsCreated).toEqual(['rulesets/agents/bruce/AGENT.md']);
    for (const f of ['AGENTS.md', 'AGENTS.es.md', 'CLAUDE.md', '.claude/agents/bruce.md', '.cursor/rules/evolith-agents.mdc', '.github/copilot-instructions.md', '.mcp.json']) {
      expect(await fsExtra.pathExists(path.join(dir, f))).toBe(true);
    }
    expect(await fsExtra.readFile(path.join(dir, 'AGENTS.md'), 'utf8')).toContain('`@bruce`');

    const removed = (await byName(tools, 'evolith-agent-remove').execute({ name: 'bruce', dir })) as { bridge: { removed: string[] } };
    expect(removed.bridge.removed).toEqual(['.claude/agents/bruce.md']);
    expect(await fsExtra.readFile(path.join(dir, 'AGENTS.md'), 'utf8')).not.toContain('`@bruce`');
  });

  // GH #878 — the CLI (`AgentRegistryService` extends the core-domain
  // `AgentRegistry`) and the MCP tools keep one agent record.
  describe('one agent record across CLI and MCP', () => {
    const registryFile = () => path.join(dir, 'rulesets', 'agents', 'agents-registry.json');

    it('an agent installed through MCP is discovered by the CLI, even next to an existing registry', async () => {
      const cli = new AgentRegistry(fs);
      await cli.installBuiltinAgent(dir, findBuiltinAgent('kratos')!); // the CLI creates the registry first
      await byName(tools, 'evolith-agent-install').execute({ name: 'guardian', dir });
      await byName(tools, 'evolith-agent-install').execute({ name: 'architect', dir });

      const names = (await cli.discover(dir)).map(a => a.name);
      expect(names).toEqual(expect.arrayContaining(['kratos', 'guardian', 'architect']));
      for (const name of ['guardian', 'architect']) {
        expect(await fsExtra.pathExists(path.join(dir, 'rulesets', 'agents', name, 'agent.config.json'))).toBe(true);
      }
      expect(await fsExtra.pathExists(path.join(dir, 'rulesets', 'agents', 'architect', 'AGENT.md'))).toBe(true);
      const registry = await fsExtra.readJson(registryFile());
      expect(registry.agents.map((a: { name: string }) => a.name)).toEqual(['kratos', 'guardian', 'architect']);
    });

    it('MCP upgrade and remove keep the registry the CLI reads in step', async () => {
      const cli = new AgentRegistry(fs);
      await byName(tools, 'evolith-agent-install').execute({ name: 'guardian', dir });
      await byName(tools, 'evolith-agent-upgrade').execute({ name: 'guardian', dir });
      expect((await cli.getAgent(dir, 'guardian'))?.version).toBe('1.0.1');
      expect((await fsExtra.readJson(path.join(dir, 'rulesets', 'agents', 'guardian', 'agent.config.json'))).version).toBe('1.0.1');

      await byName(tools, 'evolith-agent-remove').execute({ name: 'guardian', dir });
      expect(await cli.discover(dir)).toEqual([]);
      expect((await fsExtra.readJson(registryFile())).agents).toEqual([]);
    });

    it('an agent installed through the CLI is listed, upgraded and removed through MCP', async () => {
      const cli = new AgentRegistry(fs);
      await cli.installBuiltinAgent(dir, findBuiltinAgent('qa')!);

      const list = (await byName(tools, 'evolith-agent-list').execute({ dir })) as { agents: Array<{ name: string }> };
      expect(list.agents.map(a => a.name)).toContain('qa');

      const upgrade = (await byName(tools, 'evolith-agent-upgrade').execute({ name: 'qa', dir })) as { toVersion: string };
      expect(upgrade.toVersion).toBe('1.0.1');
      expect((await cli.getAgent(dir, 'qa'))?.version).toBe('1.0.1');

      await byName(tools, 'evolith-agent-remove').execute({ name: 'qa', dir });
      expect(await cli.getAgent(dir, 'qa')).toBeUndefined();
    });

    it('the CLI still finds an agent an older MCP server wrote with only agent.rules.json', async () => {
      const cli = new AgentRegistry(fs);
      await cli.installBuiltinAgent(dir, findBuiltinAgent('kratos')!);
      const legacy = path.join(dir, 'rulesets', 'agents', 'legacy');
      await fsExtra.ensureDir(legacy);
      await fsExtra.writeJson(path.join(legacy, 'agent.rules.json'), { agent: { name: 'legacy', version: '2.3.4', template: 'minimal' } });

      const legacyRecord = (await cli.discover(dir)).find(a => a.name === 'legacy');
      expect(legacyRecord).toMatchObject({ version: '2.3.4', template: 'minimal' });
    });
  });
});
