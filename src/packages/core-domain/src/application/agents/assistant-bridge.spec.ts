import * as nodeFs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { IFileSystem } from '../../domain/interfaces';
import {
  BLOCK_END,
  GENERATED_NOTICE,
  mergeBridgeFile,
  orderBridgeAgents,
  parseAgentInstructions,
  renderAssistantBridge,
  renderCustomAgentInstructions,
  syncAssistantBridge,
} from './assistant-bridge';
import { BUILTIN_AGENTS, buildBuiltinAgentRuleset, renderBuiltinAgentInstructions } from './builtin-agents';
import { buildAgentRuleset } from './agent-ruleset-builder';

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

function installBuiltins(dir: string) {
  for (const agent of BUILTIN_AGENTS) {
    const d = path.join(dir, 'rulesets/agents', agent.name);
    nodeFs.mkdirSync(d, { recursive: true });
    nodeFs.writeFileSync(path.join(d, 'agent.rules.json'), JSON.stringify(buildBuiltinAgentRuleset(agent)));
    nodeFs.writeFileSync(path.join(d, 'AGENT.md'), renderBuiltinAgentInstructions(agent));
  }
}

function installEnterpriseBruce(dir: string) {
  const d = path.join(dir, 'rulesets/agents/bruce');
  nodeFs.mkdirSync(d, { recursive: true });
  const rules = buildAgentRuleset({ name: 'bruce', template: 'enterprise', adrs: ['adr-0002', 'adr-0018'], rulesets: ['acl'] });
  nodeFs.writeFileSync(path.join(d, 'agent.rules.json'), JSON.stringify(rules));
  nodeFs.writeFileSync(path.join(d, 'agent.config.json'), JSON.stringify({ name: 'bruce', template: 'enterprise', description: '', adrs: ['adr-0002', 'adr-0018'], rulesets: ['acl'] }));
}

const read = (dir: string, f: string) => nodeFs.readFileSync(path.join(dir, f), 'utf8');

describe('assistant bridge', () => {
  let dir: string;
  const fs = realFs();

  beforeEach(() => {
    dir = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'bridge-'));
  });
  afterEach(() => nodeFs.rmSync(dir, { recursive: true, force: true }));

  it('parses title and bilingual description from a built-in AGENT.md', () => {
    const winston = BUILTIN_AGENTS.find(a => a.name === 'winston')!;
    const parsed = parseAgentInstructions('winston', renderBuiltinAgentInstructions(winston));
    expect(parsed.title).toBe('Winston — Principal Architect');
    expect(parsed.description.en).toBe(winston.description.en);
    expect(parsed.description.es).toBe(winston.description.es);
  });

  it('orders @orchestrator first, then the catalog, then custom agents', () => {
    const names = orderBridgeAgents([{ name: 'zeta' }, { name: 'bruce' }, { name: 'dev' }, { name: 'orchestrator' }, { name: 'kratos' }]).map(a => a.name);
    expect(names).toEqual(['orchestrator', 'kratos', 'dev', 'bruce', 'zeta']);
  });

  it('derives an AGENT.md for an enterprise agent from its principles', () => {
    const rules = buildAgentRuleset({ name: 'bruce', template: 'enterprise', adrs: ['adr-0002'], rulesets: ['acl'] });
    const md = renderCustomAgentInstructions({ name: 'bruce', template: 'enterprise' }, rules.principles);
    expect(md).toMatch(/^# Bruce — Enterprise Governance Reviewer \(@bruce\)/);
    for (const p of rules.principles) expect(md).toContain(p.id);
    expect(md).toContain('> ES: ');
    expect(parseAgentInstructions('bruce', md).title).toBe('Bruce — Enterprise Governance Reviewer');
  });

  it('installs the full bridge for the 13 built-in agents plus an enterprise agent', async () => {
    installBuiltins(dir);
    installEnterpriseBruce(dir);
    const result = await syncAssistantBridge(fs, dir, { repoName: 'sat', mcpVersion: '1.7.0' });

    expect(result.agents).toHaveLength(14);
    expect(result.agents[0]).toBe('orchestrator');
    expect(result.instructionsCreated).toEqual(['rulesets/agents/bruce/AGENT.md']);
    expect(nodeFs.existsSync(path.join(dir, 'rulesets/agents/bruce/AGENT.md'))).toBe(true);
    expect(nodeFs.readdirSync(path.join(dir, '.claude/agents')).sort()).toEqual(result.agents.map(a => `${a}.md`).sort());

    const agentsMd = read(dir, 'AGENTS.md');
    expect(agentsMd).toContain('# AGENTS.md — sat');
    expect(agentsMd).toContain('| `@bruce` | Bruce — Enterprise Governance Reviewer |');
    expect(agentsMd).toContain('[`AGENT.md`](rulesets/agents/winston/AGENT.md)');
    expect(agentsMd).toContain('start with `@orchestrator`');
    expect(read(dir, 'AGENTS.es.md')).toContain('empieza por `@orchestrator`');
    expect(read(dir, 'CLAUDE.md')).toMatch(/^@AGENTS\.md$/m);
    expect(read(dir, '.claude/agents/winston.md')).toMatch(/^---\nname: winston\ndescription: "Evolith agent @winston/);
    expect(read(dir, '.cursor/rules/evolith-agents.mdc')).toContain('alwaysApply: true');
    expect(read(dir, '.github/copilot-instructions.md')).toContain('`@bruce`');
    expect(JSON.parse(read(dir, '.mcp.json')).mcpServers.evolith.args).toEqual(['-y', '@beyondnet/evolith-mcp@1.7.0']);
    expect(JSON.parse(read(dir, '.vscode/mcp.json')).servers.evolith.command).toBe('npx');
    expect(JSON.parse(read(dir, '.cursor/mcp.json')).mcpServers.evolith).toBeDefined();
  });

  it('is idempotent: a second sync writes nothing', async () => {
    installBuiltins(dir);
    await syncAssistantBridge(fs, dir, { repoName: 'sat' });
    const second = await syncAssistantBridge(fs, dir, { repoName: 'sat' });
    expect(second.written).toEqual([]);
    expect(second.instructionsCreated).toEqual([]);
    expect(second.unchanged.length).toBeGreaterThan(14);
  });

  it('keeps user content outside the managed block and hand-edited files', async () => {
    installBuiltins(dir);
    nodeFs.writeFileSync(path.join(dir, 'AGENTS.md'), '# My rules\n\nAlways write tests.\n');
    nodeFs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Notes\n\n@AGENTS.md\n');
    nodeFs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
    nodeFs.mkdirSync(path.join(dir, '.claude/agents'), { recursive: true });
    nodeFs.writeFileSync(path.join(dir, '.claude/agents/dev.md'), '---\nname: dev\n---\nmine\n');

    const first = await syncAssistantBridge(fs, dir, { repoName: 'sat' });
    const agentsMd = read(dir, 'AGENTS.md');
    expect(agentsMd.startsWith('# My rules\n\nAlways write tests.\n')).toBe(true);
    expect(agentsMd).toContain(BLOCK_END);
    expect(read(dir, 'CLAUDE.md')).toBe('# Notes\n\n@AGENTS.md\n');
    expect(read(dir, '.claude/agents/dev.md')).toContain('mine');
    expect(first.skipped.map(s => s.path)).toContain('.claude/agents/dev.md');
    const mcp = JSON.parse(read(dir, '.mcp.json'));
    expect(Object.keys(mcp.mcpServers).sort()).toEqual(['evolith', 'other']);

    // Editing outside the block survives a regeneration with a different agent set.
    nodeFs.writeFileSync(path.join(dir, 'AGENTS.md'), read(dir, 'AGENTS.md') + '\nFooter by hand.\n');
    nodeFs.rmSync(path.join(dir, 'rulesets/agents/qa'), { recursive: true });
    const again = await syncAssistantBridge(fs, dir, { repoName: 'sat' });
    const updated = read(dir, 'AGENTS.md');
    expect(updated).toContain('Always write tests.');
    expect(updated).toContain('Footer by hand.');
    expect(updated).not.toContain('`@qa`');
    expect(again.removed).toEqual(['.claude/agents/qa.md']);
  });

  it('replaces the legacy hand-made bridge and the generic `evolith docs` AGENTS.md', () => {
    const [agentsFile] = renderAssistantBridge([], { repoName: 'sat' });
    const legacy = '<!-- Generated from rulesets/agents/*/AGENT.md. Edit the AGENT.md, not this file. -->\n# AGENTS.md — old\n';
    expect(mergeBridgeFile(agentsFile, legacy)).toEqual({ action: 'write', content: agentsFile.content });
    const docs = '# Agent Configuration\n\n## Project Context\nDescription of the project for AI agents.\n\n## Rules\n';
    expect(mergeBridgeFile(agentsFile, docs)).toEqual({ action: 'write', content: agentsFile.content });
  });

  it('takes over subagents and Cursor rules of the legacy bridge (notice after the frontmatter)', () => {
    const files = renderAssistantBridge([{ name: 'dev', title: 'Dev', description: { en: 'x' } }], { repoName: 's' });
    const legacyNotice = '<!-- Generated from rulesets/agents/*/AGENT.md. Edit the AGENT.md, not this file. -->';
    for (const f of files.filter(x => x.mode === 'whole')) {
      expect(mergeBridgeFile(f, `---\nname: dev\n---\n${legacyNotice}\n\nold body\n`)).toEqual({ action: 'write', content: f.content });
    }
  });

  it('writes a skeleton with install guidance when no agent is installed', async () => {
    const result = await syncAssistantBridge(fs, dir, { repoName: 'sat' });
    expect(result.agents).toEqual([]);
    expect(read(dir, 'AGENTS.md')).toContain('evolith agents --install sdlc');
    expect(nodeFs.existsSync(path.join(dir, '.claude/agents'))).toBe(false);
  });

  it('dry run writes nothing', async () => {
    installBuiltins(dir);
    const result = await syncAssistantBridge(fs, dir, { dryRun: true });
    expect(result.written).toContain('AGENTS.md');
    expect(nodeFs.existsSync(path.join(dir, 'AGENTS.md'))).toBe(false);
  });

  it('generated whole files carry the notice that lets regeneration own them', () => {
    const files = renderAssistantBridge([{ name: 'dev', title: 'Dev', description: { en: 'x' } }], { repoName: 's' });
    for (const f of files.filter(f => f.mode === 'whole')) expect(f.content).toContain(GENERATED_NOTICE);
  });
});
