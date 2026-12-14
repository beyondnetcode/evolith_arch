import * as path from 'node:path';
import type { IFileSystem } from '@beyondnet/evolith-core';
import { McpTool } from '../mcp/tool.interface';
import { DomainException, ErrorCodes } from '../common/errors';
import { EvolithRestClient } from '@beyondnet/evolith-sdk';
import type { AgentRuntimeRequestWire } from '@beyondnet/evolith-agent-runtime';
import { sanitizePathInput } from '../utils/path-security';
import {
  BUILTIN_AGENTS,
  BUILTIN_AGENT_SUITES,
  BuiltinAgent,
  buildBuiltinAgentRuleset,
  findBuiltinAgent,
  findBuiltinAgentSuite,
  renderBuiltinAgentInstructions,
  suiteAgents,
} from '@beyondnet/evolith-core-domain/application/agents/builtin-agents';
import { syncBridge } from './agent-bridge';

interface AgentInfo {
  name: string;
  version: string;
  template: string;
  installedAt: string;
  rulesetPath: string;
}

/** Agent lifecycle tools (install/list/validate/upgrade/remove). */
export function createAgentTools(fs: IFileSystem): McpTool[] {
  return [
    {
      schema: {
        name: 'evolith-agent-install',
        description:
          'Install an Evolith agent: a built-in one (`kratos`, or an SDLC persona such as `architect`, `dev`, `qa`), the whole suite (`sdlc`), or a custom agent from a template',
        inputSchema: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description: `Agent to install. Built-in: ${BUILTIN_AGENTS.map(a => a.name).join(', ')}. Suite: ${BUILTIN_AGENT_SUITES.map(s => s.name).join(', ')}. Any other name installs a custom agent from \`template\`.`,
            },
            template: { type: 'string', description: 'Template: standard, minimal, enterprise', default: 'standard' },
            dir: { type: 'string', description: 'Directory to install into' },
            confirm: { type: 'boolean', description: 'Confirm mutative operation' },
          },
          required: ['name'],
        },
      },
      mutative: true,
      execute: async (args) => {
        const dir = (args.dir as string) || process.cwd();
        const result = await agentInstall(args.name as string, (args.template as string) || 'standard', dir, fs);
        return { ...result, bridge: await syncBridge(dir, fs) };
      },
    },
    {
      schema: {
        name: 'evolith-agent-list',
        description: 'List the installed Evolith agents and the built-in agents and suites not installed yet',
        inputSchema: {
          type: 'object',
          properties: { dir: { type: 'string', description: 'Directory to search' } },
        },
      },
      execute: async (args) => agentList((args.dir as string) || process.cwd(), fs),
    },
    {
      schema: {
        name: 'evolith-agent-validate',
        description: 'Validate a specific agent ruleset',
        inputSchema: {
          type: 'object',
          properties: { name: { type: 'string' }, dir: { type: 'string' } },
          required: ['name'],
        },
      },
      execute: async (args) => agentValidate(args.name as string, (args.dir as string) || process.cwd(), fs),
    },
    {
      schema: {
        name: 'evolith-agent-upgrade',
        description: 'Upgrade an existing Evolith agent',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            dir: { type: 'string' },
            confirm: { type: 'boolean', description: 'Confirm mutative operation' },
          },
          required: ['name'],
        },
      },
      mutative: true,
      execute: async (args) => {
        const dir = (args.dir as string) || process.cwd();
        const result = await agentUpgrade(args.name as string, dir, fs);
        return { ...result, bridge: await syncBridge(dir, fs) };
      },
    },
    {
      schema: {
        name: 'evolith-agent-remove',
        description: 'Remove an Evolith agent',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            dir: { type: 'string' },
            confirm: { type: 'boolean', description: 'Confirm mutative operation' },
          },
          required: ['name'],
        },
      },
      mutative: true,
      execute: async (args) => {
        const dir = (args.dir as string) || process.cwd();
        const result = await agentRemove(args.name as string, dir, fs);
        return { ...result, bridge: await syncBridge(dir, fs) };
      },
    },
    {
      schema: {
        name: 'evolith-agent-run',
        description: 'Run an intent through the Agent Runtime pipeline',
        inputSchema: {
          type: 'object',
          properties: {
            intent: { type: 'string', description: 'The intent or goal for the agent' },
            url: { type: 'string', description: 'Agent Runtime API URL (defaults to http://localhost:3000)' },
          },
          required: ['intent'],
        },
      },
      mutative: true,
      execute: async (args) => agentRun(args.intent as string, (args.url as string) || process.env.AGENT_RUNTIME_URL || 'http://localhost:3000'),
    },
  ];
}

/** Writes a built-in agent exactly as the Core defines it — same ruleset and instructions as the CLI. */
async function writeBuiltinAgent(builtin: BuiltinAgent, dir: string, fs: IFileSystem) {
  const rulesetDir = path.join(dir, 'rulesets', 'agents', builtin.name);
  const rulesetPath = path.join(rulesetDir, 'agent.rules.json');
  await fs.ensureDir(rulesetDir);
  await fs.writeJson(rulesetPath, buildBuiltinAgentRuleset(builtin));
  const instructionsPath = path.join(rulesetDir, builtin.instructionsFile);
  await fs.writeFile(instructionsPath, renderBuiltinAgentInstructions(builtin));
  return { rulesetPath, instructionsPath };
}

async function agentInstall(name: string, template: string, dir: string, fs: IFileSystem) {
  // A suite (`sdlc`) installs every one of its built-in agents.
  const suite = findBuiltinAgentSuite(name);
  if (suite) {
    const installed = [];
    for (const agent of suiteAgents(suite)) {
      const paths = await writeBuiltinAgent(agent, dir, fs);
      installed.push({ agent: agent.name, handle: agent.handle ?? null, template: agent.template, ...paths });
    }
    return {
      success: true,
      suite: suite.name,
      builtin: true,
      agents: installed,
      count: installed.length,
      message: `Suite '${suite.name}' installed: ${installed.length} agents`,
    };
  }
  // A built-in agent (Kratos or an SDLC persona, by name or `@handle`) is
  // installed exactly as the Core defines it, whatever template was passed.
  const builtin = findBuiltinAgent(name);
  if (builtin) {
    const paths = await writeBuiltinAgent(builtin, dir, fs);
    return {
      success: true,
      agent: builtin.name,
      template: builtin.template,
      builtin: true,
      ...paths,
      message: `Agent '${builtin.name}' (${builtin.displayName}) installed successfully`,
    };
  }
  // Validate a custom name against path traversal (H4 / CWE-22). Built-in
  // agents above are written under their canonical catalog name only.
  const sanitizedName = sanitizePathInput(name, dir);
  const rulesetDir = path.join(dir, 'rulesets', 'agents', path.basename(sanitizedName));
  const rulesetPath = path.join(rulesetDir, 'agent.rules.json');
  await fs.ensureDir(rulesetDir);
  await fs.writeJson(rulesetPath, getAgentTemplate(name, template));
  return {
    success: true,
    agent: name,
    template,
    rulesetPath,
    message: `Agent '${name}' installed successfully using '${template}' template`,
  };
}

/** Built-in agents not installed yet — always offered, like the CLI's `agents list`. */
function suggestedAgents(installed: readonly { name: string }[]) {
  const names = new Set(installed.map(a => a.name));
  return BUILTIN_AGENTS.filter(a => !names.has(a.name)).map(a => ({
    name: a.name,
    handle: a.handle ?? null,
    displayName: a.displayName,
    description: a.description.en,
    recommended: a.recommended,
    expertise: [...a.expertise],
    install: { tool: 'evolith-agent-install', arguments: { name: a.name, confirm: true }, cli: `evolith agents --install ${a.name}` },
  }));
}

/** Suites with at least one agent not installed yet. */
function suggestedSuites(installed: readonly { name: string }[]) {
  const names = new Set(installed.map(a => a.name));
  return BUILTIN_AGENT_SUITES.filter(s => s.members.some(m => !names.has(m))).map(s => ({
    name: s.name,
    displayName: s.displayName,
    description: s.description.en,
    members: [...s.members],
    missing: s.members.filter(m => !names.has(m)),
    install: { tool: 'evolith-agent-install', arguments: { name: s.name, confirm: true }, cli: `evolith agents --install ${s.name}` },
  }));
}

async function agentList(dir: string, fs: IFileSystem) {
  const agentsDir = path.join(dir, 'rulesets', 'agents');
  if (!(await fs.exists(agentsDir))) {
    return { agents: [], message: 'No agents directory found', suggested: suggestedAgents([]), suites: suggestedSuites([]) };
  }
  const names = await fs.readdirNames(agentsDir);
  const agents: AgentInfo[] = [];
  for (const entry of names) {
    const agentDir = path.join(agentsDir, entry);
    const stat = await fs.stat(agentDir);
    if (stat.isDirectory()) {
      const rulesetPath = path.join(agentDir, 'agent.rules.json');
      if (await fs.exists(rulesetPath)) {
        const ruleset = (await fs.readJson(rulesetPath)) as {
          agent?: { version?: string; template?: string; installedAt?: string };
        };
        agents.push({
          name: entry,
          version: ruleset.agent?.version || '1.0.0',
          template: ruleset.agent?.template || 'standard',
          installedAt: ruleset.agent?.installedAt || new Date().toISOString(),
          rulesetPath,
        });
      }
    }
  }
  return { agents, count: agents.length, suggested: suggestedAgents(agents), suites: suggestedSuites(agents) };
}

/**
 * Aligned with the CLI's `agents validate`, which is the reference surface.
 *
 * Two cases that used to collapse into a single `valid:false`:
 *
 *   - the ruleset does not exist  -> a MISSING RESOURCE. Throws, so the caller
 *     gets an error, mirroring the CLI's `RULESET_NOT_FOUND` error envelope and
 *     matching `agentUpgrade` right below, which already threw for this case.
 *   - the ruleset exists but is invalid -> a NEGATIVE VERDICT. Returns
 *     successfully with the verdict in the payload, per ADR-0073: the envelope
 *     says the command ran, the verdict says what it found.
 *
 * The two `principle.*` checks were missing here, so the surfaces could return
 * opposite verdicts for the same ruleset. Same rules on both sides now.
 */
async function agentValidate(name: string, dir: string, fs: IFileSystem) {
  const rulesetPath = path.join(dir, 'rulesets', 'agents', name, 'agent.rules.json');
  if (!(await fs.exists(rulesetPath))) {
    // DomainException preserves its code through `toErrorEnvelope`; a plain
    // Error would collapse to INTERNAL_ERROR and the surfaces would still
    // disagree -- failing together, but for apparently different reasons.
    throw new DomainException(ErrorCodes.RULESET_NOT_FOUND, `Ruleset file not found: ${rulesetPath}`);
  }
  const ruleset = (await fs.readJson(rulesetPath)) as {
    agent?: { name?: string };
    ruleset?: { version?: string };
    principles?: Array<{ id?: string; principle?: string; severity?: string }>;
  };
  const issues: Array<{ field: string; message: string }> = [];
  if (!ruleset.agent?.name) issues.push({ field: 'agent.name', message: 'Agent name is required' });
  if (!ruleset.ruleset?.version) issues.push({ field: 'ruleset.version', message: 'Ruleset version is required' });
  if (!ruleset.principles || ruleset.principles.length === 0) {
    issues.push({ field: 'principles', message: 'At least one principle is required' });
  }
  for (const principle of ruleset.principles || []) {
    if (!principle.id) issues.push({ field: 'principle.missing-id', message: `Principle "${principle.principle}" missing ID` });
    if (!principle.severity) issues.push({ field: 'principle.missing-severity', message: `Principle "${principle.id}" missing severity` });
  }
  return {
    agent: name,
    passed: issues.length === 0,
    issuesCount: issues.length,
    issues,
    // `valid` predates the alignment and is kept as an alias so existing agent
    // callers do not break on the rename.
    valid: issues.length === 0,
    timestamp: new Date().toISOString(),
  };
}

async function agentUpgrade(name: string, dir: string, fs: IFileSystem) {
  const rulesetPath = path.join(dir, 'rulesets', 'agents', name, 'agent.rules.json');
  if (!(await fs.exists(rulesetPath))) throw new Error(`Agent '${name}' not found`);
  const ruleset = (await fs.readJson(rulesetPath)) as { agent?: { version?: string } };
  const currentVersion = ruleset.agent?.version || '1.0.0';
  const newVersion = incrementVersion(currentVersion);
  ruleset.agent!.version = newVersion;
  await fs.writeJson(rulesetPath, ruleset);
  return { success: true, agent: name, fromVersion: currentVersion, toVersion: newVersion };
}

async function agentRemove(name: string, dir: string, fs: IFileSystem) {
  const agentDir = path.join(dir, 'rulesets', 'agents', name);
  if (!(await fs.exists(agentDir))) throw new Error(`Agent '${name}' not found`);
  await fs.remove(agentDir);
  return { success: true, agent: name, message: `Agent '${name}' removed successfully` };
}

async function agentRun(intent: string, url: string) {
  const client = new EvolithRestClient({ baseUrl: url, agentUrl: url });
  const request: AgentRuntimeRequestWire = {
    intent,
    parameters: { cwd: process.cwd() }
  };

  try {
    const result = await client.agent.handle(request);
    return { success: true, result };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

function getAgentTemplate(name: string, template: string) {
  const base = {
    agent: { name, template, version: '1.0.0', installedAt: new Date().toISOString() },
    ruleset: { version: '1.0', type: 'agent' },
    principles: [] as Array<Record<string, unknown>>,
  };
  if (template === 'minimal') {
    return {
      ...base,
      principles: [
        { id: 'AGT-01', principle: 'Minimal Agent Principle', statement: 'This agent follows minimal governance rules.', severity: 'SHOULD', blocking: false },
      ],
    };
  }
  if (template === 'enterprise') {
    return {
      ...base,
      principles: [
        { id: 'AGT-01', principle: 'Enterprise Agent Principle', statement: 'This agent enforces full enterprise governance.', severity: 'MUST', blocking: true },
        { id: 'AGT-02', principle: 'Audit Trail Principle', statement: 'All agent actions must be logged.', severity: 'MUST', blocking: true },
        { id: 'AGT-03', principle: 'Approval Chain Principle', statement: 'Critical actions require approval.', severity: 'SHOULD', blocking: false },
      ],
    };
  }
  return {
    ...base,
    principles: [
      { id: 'AGT-01', principle: 'Standard Agent Principle', statement: 'This agent follows standard Evolith governance rules.', severity: 'MUST', blocking: true },
      { id: 'AGT-02', principle: 'Bilingual Support Principle', statement: 'Agent must support both EN and ES documentation.', severity: 'SHOULD', blocking: false },
    ],
  };
}

function incrementVersion(version: string): string {
  const parts = version.split('.').map(Number);
  parts[2]++;
  return parts.join('.');
}
