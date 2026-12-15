import { PromptService } from '../../infrastructure/prompts/prompt.service';
import { Command, Option } from 'nest-commander';
import chalk from 'chalk';
import { randomUUID } from 'node:crypto';
import { NodeFileSystemProvider } from '@beyondnet/evolith-infra-providers';
import type { IFileSystem } from '@beyondnet/evolith-core-domain/domain/interfaces';
import { AgentRegistryService, AgentInfo } from '../../infrastructure/adapters/agent-registry.service';
import { buildAgentRuleset } from '@beyondnet/evolith-core-domain/application/agents/agent-ruleset-builder';
import {
  BUILTIN_AGENTS,
  BUILTIN_AGENT_SUITES,
  BuiltinAgent,
  BuiltinAgentSuite,
  findBuiltinAgent,
  findBuiltinAgentSuite,
  KRATOS,
  SDLC_SUITE,
  suiteAgents,
} from '@beyondnet/evolith-core-domain/application/agents/builtin-agents';
import { BaseEvolithCommand } from '../../infrastructure/cli/base-command';
import { builtinAgentConfig, writeBuiltinAgentFiles } from '../../infrastructure/adapters/builtin-agent-installer';
import { EvolithRestClient } from '@beyondnet/evolith-sdk';
import type { AgentRuntimeRequestWire } from '@beyondnet/evolith-agent-runtime';
import { createSuccessEnvelope, createErrorEnvelope, OUTPUT_ENVELOPE_SCHEMA_VERSION, elapsedMsSince, type OutputMeta } from '@beyondnet/evolith-core-domain/domain/gate-evidence';
import { syncAssistantBridge, BridgeSyncResult } from '@beyondnet/evolith-core-domain/application/agents/assistant-bridge';
import { exitCodeForErrorCode, setExitCode } from '../../infrastructure/cli/exit-codes';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** This CLI's version, used to pin the MCP server the bridge configures (same release train). */
function cliVersion(): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'package.json'), 'utf-8')) as { version?: string }).version;
  } catch {
    return undefined;
  }
}

let cachedFileSystem: IFileSystem | null = null;

/** Lazily build a shared filesystem adapter (replaces the removed in-process MCP `tool-utils`). */
function getFileSystem(): IFileSystem {
  if (!cachedFileSystem) {
    cachedFileSystem = new NodeFileSystemProvider().createFileSystem();
  }
  return cachedFileSystem;
}

interface AgentsCommandOptions {
  install?: string;
  /** `--remove <name>` carries the target; a bare `--remove` arrives as `true`. */
  remove?: string | boolean;
  list?: boolean;
  run?: string;
  dryRun?: boolean;
  format?: 'json' | 'table' | 'yaml';
  /**
   * Target agent for `validate`. Without it the subcommand can only ask
   * interactively, which makes `--format json` unusable from a script or an
   * agent — while the MCP tool `evolith-agent-validate` has always taken a
   * name. That asymmetry is the parity gap this closes.
   */
  name?: string;
  /** Skip the removal confirmation (`-y, --yes`). Required to remove without a TTY. */
  yes?: boolean;
}

/** How an agent-targeting action reports a failure (envelope in JSON, message otherwise). */
type AgentActionFail = (code: 'VALIDATION_FAILED' | 'RULESET_NOT_FOUND', message: string) => void;

const AGENT_TEMPLATES = [
  {
    value: 'standard',
    label: 'Standard Agent',
    description: 'Default agent with basic governance rules (ACL-01 through ACL-06)',
  },
  {
    value: 'minimal',
    label: 'Minimal Agent',
    description: 'Lightweight agent with essential rules only',
  },
  {
    value: 'enterprise',
    label: 'Enterprise Agent',
    description: 'Full compliance agent with audit trail and approval chains',
  },
];

const AVAILABLE_ADRS = [
  { value: 'adr-0002', label: 'ADR-0002: Hexagonal Architecture', selected: true },
  { value: 'adr-0018', label: 'ADR-0018: Testing Pyramid', selected: true },
  { value: 'adr-0032', label: 'ADR-0032: Protocol Selection', selected: false },
  { value: 'adr-0040', label: 'ADR-0040: Multi-Runtime', selected: false },
  { value: 'adr-0050', label: 'ADR-0050: GitFlow Branching', selected: true },
];

const AVAILABLE_RULESETS = [
  { value: 'acl', label: 'ACL Rules (Anti-Corruption Layer)', selected: true },
  { value: 'open-core', label: 'Open-Core Boundary Rules', selected: true },
  { value: 'inheritance', label: 'Inheritance Rules', selected: true },
];

@Command({
  name: 'agents',
  description: 'Install, list, validate, sync or remove Evolith agents in the satellite repository (install and sync also write AGENTS.md, CLAUDE.md, .claude/agents, Cursor, Copilot and MCP config)',
})
export class AgentsCommand extends BaseEvolithCommand {
  private readonly registry: AgentRegistryService;

  constructor(promptService: PromptService) {
    super('AgentsCommand', promptService);
    this.registry = new AgentRegistryService(getFileSystem());
  }

  async executeCommand(passedParam: string[], options?: AgentsCommandOptions): Promise<void> {
    // GT-458: honor the documented flags (--install/--remove/--list/--run), not
    // just a positional action, so `agents --list` lists instead of opening the
    // interactive menu. A positional action still wins when both are given.
    const flagAction =
      options?.install !== undefined ? 'install' :
      options?.remove !== undefined ? 'remove' :
      options?.list ? 'list' :
      options?.run !== undefined ? 'run' :
      undefined;
    const action = passedParam[0] || flagAction || 'menu';
    console.clear();

    switch (action) {
      case 'install': await this.installAgent(options); break;
      case 'remove': await this.removeAgent(options); break;
      case 'list': await this.listAgents(options); break;
      case 'validate': await this.validateAgent(options); break;
      case 'upgrade': await this.upgradeAgent(options); break;
      case 'run': await this.runAgent(options); break;
      case 'sync': await this.syncBridge(options); break;
      case 'menu':
      default: await this.showMenu(options); break;
    }
  }

  // GT-643 — the menu used to drop the caller's options on the floor, so
  // `evolith agents --dry-run` (no subcommand) picked `install` from the menu
  // and wrote anyway. Forwarding them keeps the flag meaningful on the path a
  // user is most likely to take when they are unsure enough to want a dry run.
  private async showMenu(options?: AgentsCommandOptions): Promise<void> {
    this.promptService.showIntro('Evolith SDK - Agent Management');

    const selection = await this.promptService.select({
      message: 'Select an action:',
      options: [
        { value: 'install', label: 'Install New Agent', hint: `Kratos, the Evolith expert (recommended), or a custom agent` },
        { value: 'list', label: 'List Installed Agents', hint: 'Show all agents in this repository' },
        { value: 'validate', label: 'Validate Agent', hint: 'Check agent ruleset compliance' },
        { value: 'upgrade', label: 'Upgrade Agent', hint: 'Update agent to latest version' },
        { value: 'run', label: 'Run Agent (Runtime)', hint: 'Execute an intent on the Agent Runtime API' },
        { value: 'sync', label: 'Sync assistant files', hint: 'Regenerate AGENTS.md, CLAUDE.md, .claude/agents, Cursor, Copilot and MCP config' },
        { value: 'remove', label: 'Remove Agent', hint: 'Delete an installed agent' },
        { value: 'exit', label: 'Exit', hint: 'Close agent management' },
      ],
    });

    if (selection === 'exit') {
      this.promptService.showOutro(chalk.blue('Agent management closed.'));
      return;
    }

    const forwarded = options ?? {};
    switch (selection) {
      case 'install': await this.installAgent(forwarded); break;
      case 'list': await this.listAgents(forwarded); break;
      case 'validate': await this.validateAgent(forwarded); break;
      case 'upgrade': await this.upgradeAgent(forwarded); break;
      case 'run': await this.runAgent(forwarded); break;
      case 'sync': await this.syncBridge(forwarded); break;
      case 'remove': await this.removeAgent(forwarded); break;
    }
  }

  private async installAgent(options?: AgentsCommandOptions): Promise<void> {
    const isJson = options?.format === 'json';
    const startedAt = Date.now();
    const meta = {
      command: 'evolith agents install',
      executedAt: new Date().toISOString(),
      correlationId: randomUUID(),
      schemaVersion: OUTPUT_ENVELOPE_SCHEMA_VERSION,
    };

    if (!isJson) {
      this.promptService.showIntro('Evolith SDK - Agent Installation');
    }

    try {
      // Built-in agents (Kratos and the SDLC personas) are always offered:
      // `--install kratos` / `--install architect` installs one with no prompt,
      // `--install sdlc` (or `all`) installs the whole suite, and the
      // interactive flow lists them first.
      const { builtin, suite } = await this.resolveBuiltinChoice(options);
      if (suite) {
        await this.installBuiltinSuite(suite, options, { meta, startedAt });
        return;
      }
      if (builtin) {
        await this.installBuiltinAgent(builtin, options, { meta, startedAt });
        return;
      }

      const name = await this.promptService.text({
        message: 'Agent name (kebab-case, e.g., my-agent):',
        placeholder: 'my-agent',
        validate: (value) => {
          if (!value) return 'Agent name is required';
          if (value.includes(' ')) return 'Name cannot contain spaces';
          if (!/^[a-z0-9-]+$/.test(value)) return 'Use lowercase letters, numbers, and hyphens only';
        },
      });

      const template = await this.promptService.select({
        message: 'Select agent template:',
        options: AGENT_TEMPLATES,
      });

      const description = await this.promptService.text({
        message: 'Agent description (optional):',
        placeholder: 'Agent for handling specific governance tasks',
      });

      const adrs = await this.promptService.multiselect({
        message: 'Select ADR rulesets to include:',
        options: AVAILABLE_ADRS,
        required: false,
      });

      const rulesets = await this.promptService.multiselect({
        message: 'Select additional rulesets:',
        options: AVAILABLE_RULESETS,
        required: false,
      });

      const confirmInstall = await this.promptService.confirm('Ready to install agent?', true);

      if (!confirmInstall) {
        if (isJson) {
          process.exitCode = 1;
          console.log(JSON.stringify(createSuccessEnvelope({ cancelled: true }, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        } else {
          this.promptService.showOutro(chalk.yellow('Installation cancelled.'));
        }
        return;
      }

      const rulesetContent = buildAgentRuleset({
        name,
        template,
        adrs,
        rulesets,
      });

      const config: AgentInfo = {
        name,
        version: '1.0.0',
        template,
        description,
        adrs,
        rulesets,
        rulesetFiles: ['agent.rules.json'],
        installedAt: new Date().toISOString()
      };

      // GT-643 — `--dry-run` was declared, documented and never read: this method
      // called installAgent() unconditionally, so the flag a user reaches for
      // precisely when they do not want to be trusted with the real one wrote to
      // process.cwd() anyway. The dry branch performs NO write at all rather than
      // writing through a no-op filesystem: a branch that never reaches the writer
      // cannot regress into writing when the writer grows a new call.
      const dryRun = Boolean(options?.dryRun);
      const plannedPaths = dryRun ? this.registry.planInstall(process.cwd(), name) : [];

      if (!dryRun) {
        await this.registry.installAgent(process.cwd(), config, rulesetContent);
      }
      // The custom agent gets its AGENT.md (derived from its principles) and the
      // assistants learn about it, in the same step.
      const bridge = await this.runBridgeSync(dryRun);
      if (dryRun) plannedPaths.push(...this.bridgePaths(bridge, `rulesets/agents/${name}/AGENT.md`));

      const result = {
        success: true,
        dryRun,
        agent: { name, version: config.version, template, description },
        bridge: this.bridgeSummary(bridge),
        ...(dryRun ? { wouldWrite: plannedPaths } : {}),
        message: dryRun
          ? `Dry run: agent '${name}' was NOT written`
          : `Agent '${name}' installed successfully`,
      };

      if (isJson) {
        console.log(JSON.stringify(createSuccessEnvelope(result, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else if (dryRun) {
        this.promptService.showSuccess(`\n[DRY-RUN] Agent '${name}' was NOT written`);
        this.promptService.showInfo(`Would write:\n${plannedPaths.map(p => `  ${p}`).join('\n')}`);
        this.promptService.showOutro(chalk.yellow('Dry run complete — nothing changed on disk.'));
      } else {
        this.promptService.showSuccess(`\n✓ Agent '${name}' installed successfully`);
        this.promptService.showInfo(`Next steps:\n  1. Review agent rules\n  2. Validate agent: evolith agents validate`);
        this.promptService.showOutro(chalk.green('Agent installation complete.'));
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (isJson) {
        process.exitCode = 1;
        console.log(JSON.stringify(createErrorEnvelope('IO_ERROR', message, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        throw error;
      }
    }
  }

  /**
   * Install a built-in agent exactly as the Core defines it — no prompts, so it
   * works the same from a TTY, a script, `--format json` or `--dry-run`.
   */
  /**
   * Which built-in agent or suite `--install [name]` asks for. A name that is
   * neither is a custom agent; with no name the user picks from a menu that
   * lists the built-in agents first, then the suites, then "Custom agent".
   */
  private async resolveBuiltinChoice(
    options: AgentsCommandOptions | undefined,
  ): Promise<{ builtin?: BuiltinAgent; suite?: BuiltinAgentSuite }> {
    const requested = typeof options?.install === 'string' ? options.install : undefined;
    if (requested) return { builtin: findBuiltinAgent(requested), suite: findBuiltinAgentSuite(requested) };
    const choice = String(await this.promptService.select({
      message: 'Which agent do you want to install?',
      options: [
        ...BUILTIN_AGENTS.map(a => ({
          value: a.name,
          label: `${a.displayName}${a.recommended ? ' (recommended)' : ''}`,
          hint: a.description.en,
        })),
        ...BUILTIN_AGENT_SUITES.map(s => ({ value: s.name, label: s.displayName, hint: s.description.en })),
        { value: '__custom__', label: 'Custom agent', hint: 'Choose a name, template, ADRs and rulesets' },
      ],
    }));
    return { builtin: findBuiltinAgent(choice), suite: findBuiltinAgentSuite(choice) };
  }

  /** Writes (or, dry, plans) one built-in agent: config, ruleset and instructions file. */
  private async writeBuiltinAgent(agent: BuiltinAgent, dryRun: boolean): Promise<{ config: AgentInfo; plannedPaths: string[] }> {
    if (dryRun) {
      return { config: builtinAgentConfig(agent), plannedPaths: this.registry.planInstall(process.cwd(), agent.name, [agent.instructionsFile]) };
    }
    return { config: await writeBuiltinAgentFiles(this.registry, process.cwd(), agent), plannedPaths: [] };
  }

  private async installBuiltinAgent(
    agent: BuiltinAgent,
    options: AgentsCommandOptions | undefined,
    run: { meta: Omit<Parameters<typeof createSuccessEnvelope>[1], 'durationMs'>; startedAt: number },
  ): Promise<void> {
    const { meta, startedAt } = run;
    const isJson = options?.format === 'json';
    const dryRun = Boolean(options?.dryRun);
    const { config, plannedPaths } = await this.writeBuiltinAgent(agent, dryRun);
    const bridge = await this.runBridgeSync(dryRun);
    if (dryRun) plannedPaths.push(...this.bridgePaths(bridge));
    const result = {
      success: true,
      dryRun,
      builtin: true,
      agent: { name: agent.name, version: config.version, template: agent.template, description: config.description },
      bridge: this.bridgeSummary(bridge),
      ...(dryRun ? { wouldWrite: plannedPaths } : {}),
      message: dryRun ? `Dry run: agent '${agent.name}' was NOT written` : `Agent '${agent.name}' installed successfully`,
    };
    if (isJson) {
      console.log(JSON.stringify(createSuccessEnvelope(result, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      return;
    }
    if (dryRun) {
      this.promptService.showSuccess(`\n[DRY-RUN] Agent '${agent.name}' was NOT written`);
      this.promptService.showInfo(`Would write:\n${plannedPaths.map(p => `  ${p}`).join('\n')}`);
      this.promptService.showOutro(chalk.yellow('Dry run complete — nothing changed on disk.'));
      return;
    }
    this.promptService.showSuccess(`\n✓ ${agent.displayName} installed`);
    this.promptService.showInfo(
      `Instructions: rulesets/agents/${agent.name}/${agent.instructionsFile}\n` +
        `${this.bridgeLine(bridge)}\n` +
        `Next steps:\n  1. Mention ${agent.handle ?? `@${agent.name}`} in your AI assistant (Claude Code, Cursor, Copilot or any AGENTS.md-aware tool)\n  2. Validate: evolith agents validate --name ${agent.name}`,
    );
    this.promptService.showOutro(chalk.green('Agent installation complete.'));
  }

  /**
   * Install every agent of a suite (`--install sdlc`), with no prompts. The
   * agents are written one after another; a failure stops the run and the
   * error names the agent that failed.
   */
  private async installBuiltinSuite(
    suite: BuiltinAgentSuite,
    options: AgentsCommandOptions | undefined,
    run: { meta: Omit<Parameters<typeof createSuccessEnvelope>[1], 'durationMs'>; startedAt: number },
  ): Promise<void> {
    const { meta, startedAt } = run;
    const isJson = options?.format === 'json';
    const dryRun = Boolean(options?.dryRun);
    const agents = suiteAgents(suite);
    const plannedPaths: string[] = [];
    for (const agent of agents) {
      try {
        const written = await this.writeBuiltinAgent(agent, dryRun);
        plannedPaths.push(...written.plannedPaths);
      } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`Installing '${agent.name}' from suite '${suite.name}' failed: ${reason}`);
      }
    }
    const bridge = await this.runBridgeSync(dryRun);
    if (dryRun) plannedPaths.push(...this.bridgePaths(bridge));
    const result = {
      success: true,
      dryRun,
      builtin: true,
      suite: suite.name,
      agents: agents.map(a => ({ name: a.name, handle: a.handle ?? null, template: a.template, description: a.description.en })),
      count: agents.length,
      bridge: this.bridgeSummary(bridge),
      ...(dryRun ? { wouldWrite: [...new Set(plannedPaths)] } : {}),
      message: dryRun
        ? `Dry run: suite '${suite.name}' (${agents.length} agents) was NOT written`
        : `Suite '${suite.name}' installed: ${agents.length} agents`,
    };
    if (isJson) {
      console.log(JSON.stringify(createSuccessEnvelope(result, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      return;
    }
    if (dryRun) {
      this.promptService.showSuccess(`\n[DRY-RUN] Suite '${suite.name}' (${agents.length} agents) was NOT written`);
      this.promptService.showInfo(`Would write:\n${result.wouldWrite!.map(p => `  ${p}`).join('\n')}`);
      this.promptService.showOutro(chalk.yellow('Dry run complete — nothing changed on disk.'));
      return;
    }
    this.promptService.showSuccess(`\n✓ ${suite.displayName} installed (${agents.length} agents)`);
    this.promptService.showInfo(
      agents.map(a => `  • ${a.displayName} — rulesets/agents/${a.name}/${a.instructionsFile}`).join('\n') +
        `\n${this.bridgeLine(bridge)}` +
        `\nNext steps:\n  1. Mention an agent (e.g. @orchestrator) in your AI assistant: Claude Code lists them as subagents; Cursor, Copilot and AGENTS.md-aware tools read AGENTS.md\n  2. Validate: evolith agents validate`,
    );
    this.promptService.showOutro(chalk.green('Agent suite installation complete.'));
  }

  /** Built-in agents not installed yet: always offered by `agents list`. */
  private suggestedAgents(installed: readonly AgentInfo[]) {
    const names = new Set(installed.map(a => a.name));
    return BUILTIN_AGENTS.filter(a => !names.has(a.name)).map(a => ({
      name: a.name,
      displayName: a.displayName,
      handle: a.handle ?? null,
      description: a.description.en,
      recommended: a.recommended,
      install: `evolith agents --install ${a.name}`,
    }));
  }

  /** Suites that still have an agent to install. */
  private suggestedSuites(installed: readonly AgentInfo[]) {
    const names = new Set(installed.map(a => a.name));
    return BUILTIN_AGENT_SUITES.filter(s => s.members.some(m => !names.has(m))).map(s => ({
      name: s.name,
      displayName: s.displayName,
      description: s.description.en,
      members: [...s.members],
      missing: s.members.filter(m => !names.has(m)),
      install: `evolith agents --install ${s.name}`,
    }));
  }

  private async listAgents(options?: AgentsCommandOptions): Promise<void> {
    const isJson = options?.format === 'json';
    const startedAt = Date.now();
    const meta = {
      command: 'evolith agents list',
      executedAt: new Date().toISOString(),
      correlationId: randomUUID(),
      schemaVersion: OUTPUT_ENVELOPE_SCHEMA_VERSION,
    };

    if (!isJson) {
      this.promptService.showIntro('Evolith SDK - Agent List');
    }

    try {
      const agents = await this.registry.discover(process.cwd());

      const result = {
        agents: agents.map(a => ({
          name: a.name,
          version: a.version,
          template: a.template,
          description: a.description,
        })),
        count: agents.length,
        suggested: this.suggestedAgents(agents),
        suites: this.suggestedSuites(agents),
      };

      if (isJson) {
        console.log(JSON.stringify(createSuccessEnvelope(result, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        const suggested = result.suggested;
        const showSuggested = () => {
          // Recommended agents get the full card; the personas one line each.
          for (const s of suggested.filter(x => x.recommended)) {
            this.promptService.showInfo(
              chalk.yellow(`  ★ ${s.displayName} (recommended) — not installed`) +
                chalk.gray(`\n    ${s.description}\n    Install: ${s.install}`),
            );
          }
          const others = suggested.filter(x => !x.recommended);
          if (others.length > 0) {
            this.promptService.showInfo(
              chalk.yellow('  SDLC personas — not installed:\n') +
                others.map(s => chalk.gray(`    ${s.handle ?? s.name}  ${s.displayName} — ${s.install}`)).join('\n'),
            );
          }
          for (const s of result.suites) {
            this.promptService.showInfo(chalk.yellow(`  ▣ ${s.displayName}`) + chalk.gray(`\n    Install all: ${s.install}`));
          }
        };

        if (agents.length === 0) {
          this.promptService.showWarning('No agents installed.');
          showSuggested();
          this.promptService.showInfo(
            `Run "evolith agents --install ${KRATOS.name}" to install the Evolith expert, "evolith agents --install ${SDLC_SUITE.name}" for the whole agent suite, or "evolith agents install" for a custom agent.`,
          );
          return;
        }

        this.promptService.showInfo(`Found ${agents.length} installed agent(s):\n`);

        for (const agent of agents) {
          const _principlesCount = 0;
          this.promptService.showInfo(chalk.cyan(`  • ${agent.name}`));
          this.promptService.showInfo(chalk.gray(`    Version: ${agent.version} | Template: ${agent.template}`));
        }

        if (suggested.length > 0 || result.suites.length > 0) {
          this.promptService.showInfo('\nAvailable built-in agents:');
          showSuggested();
        }

        this.promptService.showOutro(chalk.green(`\n${agents.length} agent(s) found.`));
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (isJson) {
        process.exitCode = 1;
        console.log(JSON.stringify(createErrorEnvelope('IO_ERROR', message, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        throw error;
      }
    }
  }

  private async validateAgent(options?: AgentsCommandOptions): Promise<void> {
    const isJson = options?.format === 'json';
    const startedAt = Date.now();
    const meta = {
      command: 'evolith agents validate',
      executedAt: new Date().toISOString(),
      correlationId: randomUUID(),
      schemaVersion: OUTPUT_ENVELOPE_SCHEMA_VERSION,
    };

    if (!isJson) {
      this.promptService.showIntro('Evolith SDK - Agent Validation');
    }

    try {
      const agents = await this.registry.discover(process.cwd());

      if (agents.length === 0) {
        // Con --name la pregunta es "¿existe ESE agente?", y la respuesta es
        // que no: mismo caso que pedir uno inexistente habiendo otros, y mismo
        // codigo que usa la ruta de ruleset ausente mas abajo. Sin --name, la
        // pregunta es distinta y sigue siendo VALIDATION_FAILED.
        const code = options?.name ? 'RULESET_NOT_FOUND' : 'VALIDATION_FAILED';
        const msg = options?.name
          ? `Agent not found: ${options.name}. No agents installed.`
          : 'No agents installed to validate';
        if (isJson) {
          process.exitCode = 1;
          console.log(JSON.stringify(createErrorEnvelope(code, msg, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        } else {
          this.promptService.showWarning(`${msg}.`);
        }
        return;
      }

      let agentToValidate: string;
      if (options?.name) {
        const match = agents.find((a) => a.name === options.name);
        if (!match) {
          const errorMsg = `Agent not found: ${options.name}. Installed: ${agents.map((a) => a.name).join(', ') || 'none'}`;
          if (isJson) {
            process.exitCode = 1;
            console.log(JSON.stringify(createErrorEnvelope('RULESET_NOT_FOUND', errorMsg, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
          } else {
            this.promptService.showError(errorMsg);
          }
          return;
        }
        agentToValidate = match.name;
      } else if (isJson) {
        // Prompting here would hang a non-interactive caller. Fail with guidance
        // instead, so a script gets an actionable error rather than a stall.
        process.exitCode = 1;
        console.log(JSON.stringify(createErrorEnvelope('VALIDATION_FAILED', 'Specify which agent to validate with --name <agent> when using --format json', { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        return;
      } else {
        agentToValidate = String(await this.promptService.select({
          message: 'Select agent to validate:',
          options: agents.map(a => ({ value: a.name, label: a.name })),
        }));
      }

      if (!isJson) {
        this.promptService.showInfo('\nValidating agent ruleset against engine...\n');
      }

      // We will use RulesetValidatorService simply to process the rules via engine
      // or validate its structural schema.
      const fs = getFileSystem();
      const rulesetPath = `${process.cwd()}/rulesets/agents/${String(agentToValidate)}/agent.rules.json`;

      if (!await fs.exists(rulesetPath)) {
        const errorMsg = `Ruleset file not found: ${rulesetPath}`;
        if (isJson) {
          process.exitCode = 1;
          console.log(JSON.stringify(createErrorEnvelope('RULESET_NOT_FOUND', errorMsg, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        } else {
          this.promptService.showError(errorMsg);
        }
        return;
      }

      interface AgentRuleset {
        agent?: { name?: string; version?: string };
        ruleset?: { version?: string };
        principles?: Array<{ id?: string; principle?: string; severity?: string }>;
      }
      const ruleset = await fs.readJson(rulesetPath) as AgentRuleset;
      const issues: Array<{ field: string; message: string }> = [];

      if (!ruleset.agent?.name) issues.push({ field: 'agent.name', message: 'Agent name is required' });
      if (!ruleset.ruleset?.version) issues.push({ field: 'ruleset.version', message: 'Ruleset version is required' });
      if (!ruleset.principles || ruleset.principles.length === 0) issues.push({ field: 'principles', message: 'At least one principle is required' });

      for (const principle of ruleset.principles || []) {
        if (!principle.id) issues.push({ field: `principle.missing-id`, message: `Principle "${principle.principle}" missing ID` });
        if (!principle.severity) issues.push({ field: `principle.missing-severity`, message: `Principle "${principle.id}" missing severity` });
      }

      const result = {
        agent: String(agentToValidate),
        passed: issues.length === 0,
        issuesCount: issues.length,
        issues: issues,
      };

      if (issues.length === 0) {
        await this.registry.updateLastValidated(process.cwd(), String(agentToValidate));
      }

      if (isJson) {
        if (issues.length > 0) {
          process.exitCode = 1;
        }
        console.log(JSON.stringify(createSuccessEnvelope(result, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        if (issues.length === 0) {
          this.promptService.showSuccess('\n✓ Agent validation passed');
        } else {
          this.promptService.showError(`\n✗ Agent validation failed: ${issues.length} issue(s) found`);
          for (const issue of issues) {
            this.promptService.showError(`  - [${issue.field}] ${issue.message}`);
          }
        }
        this.promptService.showOutro(issues.length === 0 ? chalk.green('Validation complete.') : chalk.red('Validation complete with errors.'));
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (isJson) {
        process.exitCode = 1;
        console.log(JSON.stringify(createErrorEnvelope('IO_ERROR', message, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        throw error;
      }
    }
  }

  private async removeAgent(options?: AgentsCommandOptions): Promise<void> {
    const isJson = options?.format === 'json';
    const startedAt = Date.now();
    const meta = {
      command: 'evolith agents remove',
      executedAt: new Date().toISOString(),
      correlationId: randomUUID(),
      schemaVersion: OUTPUT_ENVELOPE_SCHEMA_VERSION,
    };

    if (!isJson) {
      this.promptService.showIntro('Evolith SDK - Agent Removal');
    }
    const fail = this.agentActionFail(isJson, meta, startedAt);

    try {
      const agents = await this.registry.discover(process.cwd());

      const requestedName = typeof options?.remove === 'string' && options.remove !== '' ? options.remove : options?.name;
      if (agents.length === 0) {
        this.reportNoAgentsToRemove({
          requested: requestedName,
          fail,
          isJson,
          jsonEmpty: () => {
            process.exitCode = 1;
            console.log(JSON.stringify(createErrorEnvelope('VALIDATION_FAILED', 'No agents installed to remove', { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
          },
        });
        return;
      }

      // #879 — the name comes from `--remove <name>` or `--name <agent>`; only
      // a human at a TTY is ever asked to pick or confirm.
      const agentToRemove = await this.resolveTargetAgent(agents, requestedName, {
        isJson,
        verb: 'remove',
        flagHint: '--remove <name> (or --name <agent>)',
        fail,
      });
      if (agentToRemove === undefined) return;

      if (!options?.yes) {
        if (isJson || !this.isInteractive()) {
          fail('VALIDATION_FAILED', `Refusing to remove agent '${agentToRemove}' without confirmation: pass --yes (-y) when not running in an interactive terminal or with --format json`);
          return;
        }
        const confirm = await this.promptService.confirm(`Are you sure you want to remove agent '${agentToRemove}'? This cannot be undone.`, false);
        if (!confirm) {
          this.promptService.showOutro(chalk.yellow('Removal cancelled.'));
          return;
        }
      }

      await this.registry.unregister(process.cwd(), agentToRemove);
      await this.runBridgeSync(false);

      const result = {
        success: true,
        agent: agentToRemove,
        message: `Agent '${agentToRemove}' removed successfully`,
      };

      if (isJson) {
        console.log(JSON.stringify(createSuccessEnvelope(result, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        this.promptService.showSuccess(`\n✓ Agent '${agentToRemove}' removed successfully`);
        this.promptService.showOutro(chalk.green('Agent removal complete.'));
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (isJson) {
        process.exitCode = 1;
        console.log(JSON.stringify(createErrorEnvelope('IO_ERROR', message, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        throw error;
      }
    }
  }

  private async upgradeAgent(options?: AgentsCommandOptions): Promise<void> {
    const isJson = options?.format === 'json';
    const startedAt = Date.now();
    const meta = {
      command: 'evolith agents upgrade',
      executedAt: new Date().toISOString(),
      correlationId: randomUUID(),
      schemaVersion: OUTPUT_ENVELOPE_SCHEMA_VERSION,
    };

    if (!isJson) {
      this.promptService.showIntro('Evolith SDK - Agent Upgrade');
    }
    const fail = this.agentActionFail(isJson, meta, startedAt);

    try {
      const agents = await this.registry.discover(process.cwd());

      if (agents.length === 0 && options?.name) {
        fail('RULESET_NOT_FOUND', `Agent not found: ${options.name}. No agents installed.`);
        return;
      }
      if (agents.length === 0) {
        if (isJson) {
          process.exitCode = 1;
          console.log(JSON.stringify(createErrorEnvelope('VALIDATION_FAILED', 'No agents installed to upgrade', { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        } else {
          this.promptService.showWarning('No agents installed to upgrade.');
        }
        return;
      }

      const agentName = await this.resolveTargetAgent(agents, options?.name, {
        isJson,
        verb: 'upgrade',
        flagHint: '--name <agent>',
        fail,
      });
      if (agentName === undefined) return;

      const agent = await this.registry.getAgent(process.cwd(), agentName);
      if (!agent) {
        if (isJson) {
          process.exitCode = 1;
          console.log(JSON.stringify(createErrorEnvelope('IO_ERROR', 'Agent not found', { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        }
        return;
      }

      const fs = getFileSystem();
      const rulesetPath = `${process.cwd()}/rulesets/agents/${agent.name}/agent.rules.json`;

      if (!await fs.exists(rulesetPath)) {
        const errorMsg = 'Agent ruleset not found';
        if (isJson) {
          process.exitCode = 1;
          console.log(JSON.stringify(createErrorEnvelope('RULESET_NOT_FOUND', errorMsg, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        } else {
          this.promptService.showError(errorMsg);
        }
        return;
      }

      const ruleset = await fs.readJson(rulesetPath) as { agent?: { name?: string; version?: string }; ruleset?: { version?: string }; principles?: Array<{ id?: string; principle?: string; severity?: string }> };

      const parts = agent.version.split('.').map(Number);
      parts[2]++;
      const newVersion = parts.join('.');

      const previousVersion = agent.version;
      agent.version = newVersion;
      if (ruleset.agent) ruleset.agent.version = newVersion;

      await this.registry.updateAgent(process.cwd(), agent.name, agent, ruleset);
      await this.runBridgeSync(false);

      const result = {
        success: true,
        agent: agent.name,
        previousVersion: previousVersion,
        newVersion: newVersion,
        message: `Agent '${agent.name}' upgraded: ${previousVersion} → ${newVersion}`,
      };

      if (isJson) {
        console.log(JSON.stringify(createSuccessEnvelope(result, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        this.promptService.showSuccess(`\n✓ Agent '${agent.name}' upgraded: ${previousVersion} → ${newVersion}`);
        this.promptService.showOutro(chalk.green('Agent upgrade complete.'));
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (isJson) {
        process.exitCode = 1;
        console.log(JSON.stringify(createErrorEnvelope('IO_ERROR', message, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        throw error;
      }
    }
  }

  /**
   * #879 — picks the agent an action targets. A requested name must match an
   * installed agent (else RULESET_NOT_FOUND); without one, only an interactive
   * human session is asked, and JSON or non-TTY callers get an error naming
   * the missing flag instead of a prompt nobody can answer.
   * Returns `undefined` once the failure has been reported.
   */
  private async resolveTargetAgent(
    agents: readonly AgentInfo[],
    requested: string | undefined,
    ctx: { isJson: boolean; verb: 'remove' | 'upgrade'; flagHint: string; fail: AgentActionFail },
  ): Promise<string | undefined> {
    if (requested) {
      const match = agents.find((a) => a.name === requested);
      if (!match) {
        ctx.fail('RULESET_NOT_FOUND', `Agent not found: ${requested}. Installed: ${agents.map((a) => a.name).join(', ') || 'none'}`);
        return undefined;
      }
      return match.name;
    }
    if (ctx.isJson || !this.isInteractive()) {
      const why = ctx.isJson ? 'when using --format json' : 'when not running in an interactive terminal';
      ctx.fail('VALIDATION_FAILED', `Specify which agent to ${ctx.verb} with ${ctx.flagHint} ${why}`);
      return undefined;
    }
    return String(await this.promptService.select({
      message: `Select agent to ${ctx.verb}:`,
      options: agents.map(a => ({ value: a.name, label: a.name })),
    }));
  }

  /** Reports a remove/upgrade failure: an ADR-0073 envelope in JSON, a message otherwise; exit code per the taxonomy. */
  private agentActionFail(isJson: boolean, meta: Omit<OutputMeta, 'durationMs'>, startedAt: number): AgentActionFail {
    return (code, message) => {
      setExitCode(exitCodeForErrorCode(code));
      if (isJson) {
        console.log(JSON.stringify(createErrorEnvelope(code, message, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        this.promptService.showError(message);
      }
    };
  }

  /** `agents remove` with nothing installed: a named agent is not found; otherwise there is nothing to remove. */
  private reportNoAgentsToRemove(ctx: { requested?: string; fail: AgentActionFail; isJson: boolean; jsonEmpty: () => void }): void {
    const { requested, fail, isJson, jsonEmpty } = ctx;
    if (requested) fail('RULESET_NOT_FOUND', `Agent not found: ${requested}. No agents installed.`);
    else if (isJson) jsonEmpty();
    else this.promptService.showWarning('No agents installed to remove.');
  }

  private isInteractive(): boolean {
    return this.promptService.isInteractive();
  }

  /** Regenerates the assistant bridge from the installed AGENT.md files. */
  private runBridgeSync(dryRun: boolean): Promise<BridgeSyncResult> {
    return syncAssistantBridge(getFileSystem(), process.cwd(), { dryRun, mcpVersion: cliVersion() });
  }

  private bridgeSummary(bridge: BridgeSyncResult) {
    return {
      agents: bridge.agents,
      instructionsCreated: bridge.instructionsCreated,
      written: bridge.written,
      removed: bridge.removed,
      skipped: bridge.skipped,
    };
  }

  /** Absolute paths a dry run would add for the bridge, after any already planned. */
  private bridgePaths(bridge: BridgeSyncResult, ...alsoRelative: string[]): string[] {
    return [...new Set([...alsoRelative, ...bridge.instructionsCreated, ...bridge.written])].map(p => join(process.cwd(), p));
  }

  private bridgeLine(bridge: BridgeSyncResult): string {
    const skipped = bridge.skipped.length > 0
      ? `\nKept as edited by hand: ${bridge.skipped.map(s => s.path).join(', ')}`
      : '';
    return `Assistant files: ${bridge.written.length} written, ${bridge.unchanged.length} unchanged (AGENTS.md, CLAUDE.md, .claude/agents, Cursor, Copilot, MCP)${skipped}`;
  }

  /**
   * `evolith agents sync`: regenerate the files that expose the agents to any
   * assistant, from each `rulesets/agents/<name>/AGENT.md`. Idempotent.
   */
  private async syncBridge(options?: AgentsCommandOptions): Promise<void> {
    const isJson = options?.format === 'json';
    const startedAt = Date.now();
    const meta = {
      command: 'evolith agents sync',
      executedAt: new Date().toISOString(),
      correlationId: randomUUID(),
      schemaVersion: OUTPUT_ENVELOPE_SCHEMA_VERSION,
    };
    const dryRun = Boolean(options?.dryRun);
    try {
      const bridge = await this.runBridgeSync(dryRun);
      if (isJson) {
        console.log(JSON.stringify(createSuccessEnvelope({ success: true, dryRun, ...this.bridgeSummary(bridge), unchanged: bridge.unchanged }, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        return;
      }
      this.promptService.showIntro('Evolith SDK - Assistant files');
      this.promptService.showInfo(`Agents: ${bridge.agents.map(a => `@${a}`).join(', ') || 'none installed'}`);
      for (const p of bridge.instructionsCreated) this.promptService.showSuccess(`${dryRun ? 'Would create' : 'Created'}: ${p}`);
      for (const p of bridge.written) this.promptService.showSuccess(`${dryRun ? 'Would write' : 'Wrote'}: ${p}`);
      for (const p of bridge.removed) this.promptService.showSuccess(`${dryRun ? 'Would remove' : 'Removed'}: ${p}`);
      for (const s of bridge.skipped) this.promptService.showWarning(`Kept ${s.path}: ${s.reason}`);
      this.promptService.showOutro(chalk.green(`${bridge.written.length} written, ${bridge.unchanged.length} unchanged.`));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (isJson) {
        process.exitCode = 1;
        console.log(JSON.stringify(createErrorEnvelope('IO_ERROR', message, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        throw error;
      }
    }
  }

  private async runAgent(options?: AgentsCommandOptions): Promise<void> {
    this.promptService.showIntro('Evolith SDK - Agent Runtime Execution');

    const intent = options?.run || await this.promptService.text({
      message: 'Enter your request intent for the Agent Runtime:',
      placeholder: 'e.g. Generate architecture plan for new microservice',
    });

    if (!intent) {
      this.promptService.showError('Intent is required to run the agent.');
      return;
    }

    const apiUrl = process.env.AGENT_RUNTIME_URL || 'http://localhost:3000';
    this.promptService.showInfo(`Connecting to Agent Runtime at: ${apiUrl}`);
    
    try {
      const client = new EvolithRestClient({ baseUrl: apiUrl, agentUrl: apiUrl });
      
      this.promptService.showInfo('Sending request to Agent Runtime API...');
      const request: AgentRuntimeRequestWire = {
        intent: String(intent),
        parameters: { cwd: process.cwd() }
      };

      const result = await client.agent.handle(request);
      
      this.promptService.showSuccess(`\n✓ Agent Runtime execution completed`);
      this.promptService.showInfo(`Result:\n${JSON.stringify(result, null, 2)}`);
      this.promptService.showOutro(chalk.green('Run complete.'));
    } catch (err: any) {
      this.promptService.showError(`\n✗ Agent Runtime execution failed: ${err.message}`);
    }
  }

  @Option({ flags: '-i, --install [name]', description: 'Install a new agent; `--install kratos` installs the Evolith expert, `--install <persona>` (architect, dev, qa…) one SDLC persona, and `--install sdlc` the whole suite, all without prompts' })
  parseInstall(val: string): string { return val; }

  @Option({ flags: '-r, --remove [name]', description: 'Remove an agent; `--remove <name>` targets it without the picker. Asks for confirmation unless --yes; with --format json or no TTY, both the name and --yes are required' })
  parseRemove(val: string): string { return val; }

  @Option({ flags: '-y, --yes', description: 'Skip the removal confirmation (required to remove with --format json or without a TTY)' })
  parseYes(): boolean { return true; }

  @Option({ flags: '-l, --list', description: 'List installed agents' })
  parseList(): boolean { return true; }

  @Option({ flags: '-d, --dry-run', description: 'Dry run' })
  parseDryRun(): boolean { return true; }

  @Option({ flags: '--run [intent]', description: 'Run agent with intent' })
  parseRun(val: string): string { return val; }

  @Option({ flags: '--format [type]', description: 'Output format: json, table, yaml' })
  parseFormat(val: string): 'json' | 'table' | 'yaml' { return val as 'json' | 'table' | 'yaml'; }

  @Option({ flags: '--name <agent>', description: 'Target agent for validate, upgrade or remove (required with --format json or without a TTY)' })
  parseName(val: string): string { return val; }
}