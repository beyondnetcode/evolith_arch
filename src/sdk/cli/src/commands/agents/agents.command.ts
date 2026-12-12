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
  BuiltinAgent,
  buildBuiltinAgentRuleset,
  findBuiltinAgent,
  KRATOS,
  renderBuiltinAgentInstructions,
} from '@beyondnet/evolith-core-domain/application/agents/builtin-agents';
import { BaseEvolithCommand } from '../../infrastructure/cli/base-command';
import { EvolithRestClient } from '@beyondnet/evolith-sdk';
import type { AgentRuntimeRequestWire } from '@beyondnet/evolith-agent-runtime';
import { createSuccessEnvelope, createErrorEnvelope, OUTPUT_ENVELOPE_SCHEMA_VERSION, elapsedMsSince } from '@beyondnet/evolith-core-domain/domain/gate-evidence';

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
  remove?: string;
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
}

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
  description: 'Install, list, validate or remove Evolith agents in the satellite repository',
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
      // Built-in agents (Kratos) are always offered: `--install kratos` installs
      // one with no prompt at all, and the interactive flow lists them first.
      const requested = typeof options?.install === 'string' ? options.install : undefined;
      let builtin = findBuiltinAgent(requested);
      if (!builtin && !requested) {
        const choice = String(await this.promptService.select({
          message: 'Which agent do you want to install?',
          options: [
            ...BUILTIN_AGENTS.map(a => ({
              value: a.name,
              label: `${a.displayName}${a.recommended ? ' (recommended)' : ''}`,
              hint: a.description.en,
            })),
            { value: '__custom__', label: 'Custom agent', hint: 'Choose a name, template, ADRs and rulesets' },
          ],
        }));
        builtin = findBuiltinAgent(choice);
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

      const result = {
        success: true,
        dryRun,
        agent: { name, version: config.version, template, description },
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
  private async installBuiltinAgent(
    agent: BuiltinAgent,
    options: AgentsCommandOptions | undefined,
    run: { meta: Omit<Parameters<typeof createSuccessEnvelope>[1], 'durationMs'>; startedAt: number },
  ): Promise<void> {
    const { meta, startedAt } = run;
    const isJson = options?.format === 'json';
    const dryRun = Boolean(options?.dryRun);
    const config: AgentInfo = {
      name: agent.name,
      version: '1.0.0',
      template: agent.template,
      description: agent.description.en,
      adrs: [...agent.adrs],
      rulesets: [...agent.rulesets],
      rulesetFiles: ['agent.rules.json'],
      installedAt: new Date().toISOString(),
    };
    const extraFiles = { [agent.instructionsFile]: renderBuiltinAgentInstructions(agent) };
    const plannedPaths = dryRun ? this.registry.planInstall(process.cwd(), agent.name, Object.keys(extraFiles)) : [];
    if (!dryRun) {
      await this.registry.installAgent(process.cwd(), config, buildBuiltinAgentRuleset(agent));
      await this.registry.writeAgentFiles(process.cwd(), agent.name, extraFiles);
    }
    const result = {
      success: true,
      dryRun,
      builtin: true,
      agent: { name: agent.name, version: config.version, template: agent.template, description: config.description },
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
        `Next steps:\n  1. Load ${agent.instructionsFile} in your AI assistant\n  2. Validate: evolith agents validate --name ${agent.name}`,
    );
    this.promptService.showOutro(chalk.green('Agent installation complete.'));
  }

  /** Built-in agents not installed yet: always offered by `agents list`. */
  private suggestedAgents(installed: readonly AgentInfo[]) {
    const names = new Set(installed.map(a => a.name));
    return BUILTIN_AGENTS.filter(a => !names.has(a.name)).map(a => ({
      name: a.name,
      displayName: a.displayName,
      description: a.description.en,
      recommended: a.recommended,
      install: `evolith agents --install ${a.name}`,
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
      };

      if (isJson) {
        console.log(JSON.stringify(createSuccessEnvelope(result, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        const suggested = result.suggested;
        const showSuggested = () => {
          for (const s of suggested) {
            this.promptService.showInfo(
              chalk.yellow(`  ★ ${s.displayName}${s.recommended ? ' (recommended)' : ''} — not installed`) +
                chalk.gray(`\n    ${s.description}\n    Install: ${s.install}`),
            );
          }
        };

        if (agents.length === 0) {
          this.promptService.showWarning('No agents installed.');
          showSuggested();
          this.promptService.showInfo(`Run "evolith agents --install ${KRATOS.name}" to install the Evolith expert, or "evolith agents install" for a custom agent.`);
          return;
        }

        this.promptService.showInfo(`Found ${agents.length} installed agent(s):\n`);

        for (const agent of agents) {
          const _principlesCount = 0;
          this.promptService.showInfo(chalk.cyan(`  • ${agent.name}`));
          this.promptService.showInfo(chalk.gray(`    Version: ${agent.version} | Template: ${agent.template}`));
        }

        if (suggested.length > 0) {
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

    try {
      const agents = await this.registry.discover(process.cwd());

      if (agents.length === 0) {
        if (isJson) {
          process.exitCode = 1;
          console.log(JSON.stringify(createErrorEnvelope('VALIDATION_FAILED', 'No agents installed to remove', { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        } else {
          this.promptService.showWarning('No agents installed to remove.');
        }
        return;
      }

      const agentToRemove = await this.promptService.select({
        message: 'Select agent to remove:',
        options: agents.map(a => ({ value: a.name, label: a.name })),
      });

      const confirm = await this.promptService.confirm(`Are you sure you want to remove agent '${String(agentToRemove)}'? This cannot be undone.`, false);

      if (!confirm) {
        if (isJson) {
          process.exitCode = 1;
          console.log(JSON.stringify(createSuccessEnvelope({ cancelled: true }, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        } else {
          this.promptService.showOutro(chalk.yellow('Removal cancelled.'));
        }
        return;
      }

      await this.registry.unregister(process.cwd(), String(agentToRemove));

      const result = {
        success: true,
        agent: String(agentToRemove),
        message: `Agent '${String(agentToRemove)}' removed successfully`,
      };

      if (isJson) {
        console.log(JSON.stringify(createSuccessEnvelope(result, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      } else {
        this.promptService.showSuccess(`\n✓ Agent '${String(agentToRemove)}' removed successfully`);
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

    try {
      const agents = await this.registry.discover(process.cwd());

      if (agents.length === 0) {
        if (isJson) {
          process.exitCode = 1;
          console.log(JSON.stringify(createErrorEnvelope('VALIDATION_FAILED', 'No agents installed to upgrade', { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
        } else {
          this.promptService.showWarning('No agents installed to upgrade.');
        }
        return;
      }

      const agentName = await this.promptService.select({
        message: 'Select agent to upgrade:',
        options: agents.map(a => ({ value: a.name, label: a.name })),
      });

      const agent = await this.registry.getAgent(process.cwd(), String(agentName));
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

  @Option({ flags: '-i, --install [name]', description: 'Install a new agent; `--install kratos` installs the built-in Evolith expert without prompts' })
  parseInstall(val: string): string { return val; }

  @Option({ flags: '-r, --remove [name]', description: 'Remove an agent' })
  parseRemove(val: string): string { return val; }

  @Option({ flags: '-l, --list', description: 'List installed agents' })
  parseList(): boolean { return true; }

  @Option({ flags: '-d, --dry-run', description: 'Dry run' })
  parseDryRun(): boolean { return true; }

  @Option({ flags: '--run [intent]', description: 'Run agent with intent' })
  parseRun(val: string): string { return val; }

  @Option({ flags: '--format [type]', description: 'Output format: json, table, yaml' })
  parseFormat(val: string): 'json' | 'table' | 'yaml' { return val as 'json' | 'table' | 'yaml'; }

  @Option({ flags: '--name <agent>', description: 'Target agent for validate (required with --format json)' })
  parseName(val: string): string { return val; }
}