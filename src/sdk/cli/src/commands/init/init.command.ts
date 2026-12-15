import { PromptService } from '../../infrastructure/prompts/prompt.service';
import { Command, Option } from 'nest-commander';
import chalk from 'chalk';
import { Inject } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { basename, relative, resolve } from 'node:path';
import { InitializeProjectUseCase, InitProjectInput } from '@beyondnet/evolith-core-domain/application/services';
import { normalizeDocumentationLanguages } from '@beyondnet/evolith-core-domain/application/validators/satellite-contract';
import { logger, errorReporter, OperationTimer } from '../../infrastructure/observability';
import { Injectable } from '@nestjs/common';
import { BaseEvolithCommand } from '../../infrastructure/cli/base-command';
import { CatalogLoader } from '../../infrastructure/catalog/catalog-loader';
import { IFileSystem } from '@beyondnet/evolith-core-domain/domain/interfaces';
import {
  createErrorEnvelope,
  createSuccessEnvelope,
  OUTPUT_ENVELOPE_SCHEMA_VERSION,
} from '@beyondnet/evolith-core-domain/domain/gate-evidence';
import { DryRunFileSystem, TargetDirectoryFileSystem } from './target-file-system';
import { syncAssistantBridge, BridgeSyncResult } from '@beyondnet/evolith-core-domain/application/agents/assistant-bridge';
import { AgentRegistryService } from '../../infrastructure/adapters/agent-registry.service';
import { resolveBuiltinAgents, writeBuiltinAgentFiles } from '../../infrastructure/adapters/builtin-agent-installer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface InitCommandOptions {
  dryRun?: boolean;
  config?: string;
  name?: string;
  dir?: string;
  runtime?: string;
  monorepo?: string;
  arch?: string;
  db?: string;
  yes?: boolean;
  format?: string;
  /** C-03 — comma-separated documentation languages (`es`, `en`, `en,es`). */
  languages?: string;
  /** Built-in agents to install, comma-separated (`sdlc` for the whole suite, `kratos`, `architect`…). */
  agents?: string;
}

/** Where the satellite is scaffolded, and under which project name. */
interface InitTarget {
  /** Absolute directory that will hold `evolith.yaml`. */
  targetDir: string;
  /** True when the target is the current working directory. */
  inPlace: boolean;
}

@Injectable()
@Command({
  name: 'init',
  arguments: '[directory]',
  argsDescription: {
    directory:
      'Target directory (defaults to the current one). `evolith init` initialises here; ' +
      '`evolith init my-sat` creates and initialises ./my-sat',
  },
  description:
    'Initialise an Evolith satellite repository IN THE CURRENT DIRECTORY ' +
    '(or in `[directory]` if given). Interactive only on a TTY; batch/CI mode with ' +
    '`--config <evolith.setup.json>`, `--yes`, `--format json` or a non-interactive stdin. ' +
    'Example: `evolith init --name my-sat --runtime nodejs --arch clean --yes && evolith validate`.',
})
export class InitCommand extends BaseEvolithCommand {
  private readonly operationTimer = new OperationTimer();

  constructor(
    private readonly catalogLoader: CatalogLoader,
    @Inject('IFileSystem') private readonly fileSystem: IFileSystem,
    promptService: PromptService
  ) {
    super('InitCommand', promptService);
  }

  async executeCommand(
    passedParam: string[],
    options?: InitCommandOptions,
  ): Promise<void> {
    const json = (options?.format as string | undefined) === 'json';
    const meta = {
      command: 'evolith init',
      executedAt: new Date().toISOString(),
      correlationId: randomUUID(),
      schemaVersion: OUTPUT_ENVELOPE_SCHEMA_VERSION,
    };

    this.operationTimer.start('InitCommand.executeCommand');

    if (!json) {
      logger.info('Starting project initialization', { options });
    }

    const target = this.resolveTarget(passedParam, options);

    // Non-interactive (batch) path: a `--config` file, `--yes`, `--format json`
    // or a stdin that is not a TTY bypasses every prompt. Otherwise the wizard.
    const batchInput = await this.resolveBatchInput(options, target);

    let inputData: Partial<InitProjectInput> | null;
    if (batchInput) {
      inputData = batchInput;
    } else {
      console.clear();
      this.promptService.showIntro('Evolith - Project Initialization');
      inputData = await this.promptService.askInitOptions(this.catalogLoader);
      // C-03 — the wizard does not ask for languages, so an explicit flag must
      // survive it; without this, `init --languages es` in a TTY scaffolded bilingual files.
      if (inputData && options?.languages) {
        inputData = { ...inputData, languages: normalizeDocumentationLanguages(options.languages) };
      }
    }

    if (!inputData) {
      const durationMs = this.operationTimer.end();
      if (json) {
        process.exitCode = 1;
        console.log(
          JSON.stringify(
            createErrorEnvelope('VALIDATION_FAILED', 'Initialization cancelled', { ...meta, durationMs }),
            null,
            2,
          ),
        );
        return;
      }
      this.promptService.showOutro(chalk.yellow('Initialisation cancelled.'));
      return;
    }

    if (!json) {
      this.promptService.startSpinner('Applying Evolith standards...');
    }

    const input: InitProjectInput = {
      ...inputData,
      name: inputData.name || (inputData as Record<string, string>).projectName,
    } as InitProjectInput;

    // The use case scaffolds into `${cwd}/${name}`; redirect that root onto the
    // directory the user actually asked for (GT-571) without forking the domain.
    // `--dry-run` swaps the sink, so the flag stops lying now that the default
    // target is the directory the user is standing in.
    const dryRun = Boolean(options?.dryRun);
    const cwd = process.cwd();
    const fs = new TargetDirectoryFileSystem(
      dryRun ? new DryRunFileSystem(this.fileSystem) : this.fileSystem,
      `${cwd}/${input.name}`,
      target.targetDir,
    );
    const useCase = new InitializeProjectUseCase(fs, this.catalogLoader);

    const result = await useCase.execute(input, cwd);

    // The assistant bridge: install the requested built-in agents, then write
    // AGENTS.md, CLAUDE.md, .claude/agents, Cursor/Copilot rules and the MCP
    // server config, so any assistant can use Evolith from the first commit.
    await this.applyAgentSetup(result, { targetDir: target.targetDir, input, dryRun });

    if (!json) {
      this.promptService.stopSpinner();
    }

    const durationMs = this.operationTimer.end();
    // Artifacts come back prefixed with the project name because the use case
    // assumes a subdirectory; report them relative to the real target instead.
    const artifacts = result.artifacts.map(a =>
      a.startsWith(`${input.name}/`) ? a.slice(input.name.length + 1) : a,
    );
    const nextSteps = this.buildNextSteps(target, input.agents);

    if (json) {
      if (!result.success) {
        process.exitCode = 1;
        console.log(
          JSON.stringify(
            createErrorEnvelope('INTERNAL_ERROR', 'Project initialization failed', { ...meta, durationMs }, {
              errors: result.errors,
              warnings: result.warnings,
              targetDir: target.targetDir,
              projectName: input.name,
            }),
            null,
            2,
          ),
        );
        return;
      }
      console.log(
        JSON.stringify(
          createSuccessEnvelope(
            { ...result, artifacts, projectName: input.name, targetDir: target.targetDir, dryRun, nextSteps },
            { ...meta, durationMs },
          ),
          null,
          2,
        ),
      );
      return;
    }

    if (result.success) {
      logger.info('Project initialization completed successfully', {
        projectName: input.name,
        targetDir: target.targetDir,
        artifacts: artifacts.length,
        durationMs,
      });

      this.promptService.showSuccess(
        dryRun ? `✓ Dry run: ${input.name} was NOT written` : `✓ Satellite ${input.name} initialised`,
      );
      this.promptService.showInfo(`  Directory: ${target.targetDir}`);
      this.promptService.showInfo(`  Artifacts creados: ${artifacts.length}`);
      artifacts.forEach(a => this.promptService.showInfo(`    - ${a}`));

      if (result.warnings.length > 0) {
        logger.warn('Initialization completed with warnings', { warnings: result.warnings });
        this.promptService.showWarning('Warnings:');
        result.warnings.forEach(w => this.promptService.showWarning(`  - ${w}`));
      }

      console.log(chalk.cyan(`\nNext steps:\n${nextSteps.map((s, i) => `  ${i + 1}. ${s}`).join('\n')}\n`));
    } else {
      errorReporter.report(result.errors, { operation: 'InitializeProjectUseCase.execute' });
      logger.error('Project initialization failed', { errors: result.errors, durationMs });
      this.promptService.showError('✗ Initialisation failed');
      result.errors.forEach(e => this.promptService.showError(`  - ${e}`));
      errorReporter.printSummary();
      // nest-commander exits 0 unless the exit code is set explicitly: a failed
      // init used to be indistinguishable from a successful one for any script.
      process.exitCode = 1;
    }

    this.promptService.showOutro(result.success ? chalk.green('Done!') : chalk.red('Error'));
  }

  /**
   * Resolve WHERE the satellite is initialized.
   *
   * `evolith init`                -> the current directory (the documented
   *                                  `init && validate` sequence works as written)
   * `evolith init my-sat`         -> ./my-sat
   * `evolith init --dir ./my-sat` -> ./my-sat (flag form, for machine surfaces)
   *
   * `--name` names the PROJECT, never the directory.
   */
  private resolveTarget(passedParam?: string[], options?: InitCommandOptions): InitTarget {
    const explicit = (options?.dir ?? passedParam?.[0] ?? '').trim();
    const cwd = process.cwd();
    const targetDir = resolve(cwd, explicit.length > 0 ? explicit : '.');
    return { targetDir, inPlace: targetDir === resolve(cwd) };
  }

  private buildNextSteps(target: InitTarget, agents: readonly string[] | undefined = []): string[] {
    const steps = target.inPlace ? [] : [`cd ${relative(process.cwd(), target.targetDir) || target.targetDir}`];
    const agentStep = agents?.length ? [] : ['evolith agents --install sdlc'];
    return [...steps, 'evolith validate', ...agentStep, 'evolith sdlc handoff --from phase-0 --to phase-1'];
  }

  /** Runs {@link setUpAgents} and folds its files and warnings into the init result; never fails the init. */
  private async applyAgentSetup(
    result: { success: boolean; artifacts: string[]; warnings: string[] },
    { targetDir, input, dryRun }: { targetDir: string; input: InitProjectInput; dryRun: boolean },
  ): Promise<void> {
    if (!result.success) return;
    try {
      const agentSetup = await this.setUpAgents(targetDir, input.agents ?? [], dryRun);
      result.artifacts.push(...agentSetup.files.map(f => `${input.name}/${f}`));
      if (agentSetup.unknown.length > 0) {
        result.warnings.push(`Unknown agent(s) not installed: ${agentSetup.unknown.join(', ')}. See \`evolith agents --list\`.`);
      }
      for (const s of agentSetup.bridge.skipped) result.warnings.push(`Kept ${s.path}: ${s.reason}`);
    } catch (error: unknown) {
      result.warnings.push(`Agents/assistant files not set up: ${error instanceof Error ? error.message : String(error)}. Run \`evolith agents sync\`.`);
    }
  }

  /** Installs the requested built-in agents and regenerates the assistant bridge. Returns the files written (relative). */
  private async setUpAgents(
    targetDir: string,
    names: readonly string[],
    dryRun: boolean,
  ): Promise<{ files: string[]; unknown: string[]; bridge: BridgeSyncResult }> {
    const { agents, unknown } = resolveBuiltinAgents(names);
    const files: string[] = [];
    const registry = new AgentRegistryService(this.fileSystem);
    for (const agent of agents) {
      if (!dryRun) await writeBuiltinAgentFiles(registry, targetDir, agent);
      files.push(
        `rulesets/agents/${agent.name}/agent.config.json`,
        `rulesets/agents/${agent.name}/agent.rules.json`,
        `rulesets/agents/${agent.name}/${agent.instructionsFile}`,
      );
    }
    if (agents.length > 0) files.push('rulesets/agents/agents-registry.json');
    const bridge = await syncAssistantBridge(this.fileSystem, targetDir, { dryRun, mcpVersion: cliVersion() });
    files.push(...bridge.instructionsCreated, ...bridge.written);
    return { files: [...new Set(files)], unknown, bridge };
  }

  /**
   * True when the invocation must not prompt: no TTY on stdin (CI, a pipe, an
   * agent, a closed stdin) or a machine-readable output format was requested.
   * Prompting there emitted a raw ANSI escape sequence instead of an envelope.
   */
  private isNonInteractive(options?: InitCommandOptions): boolean {
    return options?.format === 'json' || !process.stdin.isTTY;
  }

  /**
   * Build a complete, prompt-free InitProjectInput for batch/CI usage.
   *
   * Precedence:
   *   1. `--config <evolith.setup.json>` — read name/runtime/monorepo/arch/db
   *      (and any other InitProjectInput fields) directly from the file. CLI flags
   *      still override individual fields.
   *   2. `--name` + `--yes` (all flags) — fully flagged invocation, no file needed.
   *   3. A non-interactive invocation (`--format json`, or stdin without a TTY):
   *      prompting there is never right, so batch mode is implied.
   *
   * The project name defaults to the target directory name, the way every other
   * scaffolder does it, so `evolith init --yes` is enough to get a satellite.
   *
   * Returns `null` when none of those applies, so the caller falls back to the
   * interactive wizard.
   */
  private async resolveBatchInput(
    options?: InitCommandOptions,
    target?: InitTarget,
  ): Promise<Partial<InitProjectInput> | null> {
    const fromFile = options?.config ? await this.readSetupFile(options.config) : {};

    // Map CLI flags onto canonical InitProjectInput field names.
    const flagOverrides: Partial<InitProjectInput> = {};
    if (options?.name) flagOverrides.name = options.name;
    if (options?.runtime) flagOverrides.runtime = options.runtime;
    if (options?.monorepo) flagOverrides.monorepo = options.monorepo;
    if (options?.arch) flagOverrides.architecture = options.arch;
    if (options?.db) flagOverrides.database = options.db;
    if (options?.languages) flagOverrides.languages = normalizeDocumentationLanguages(options.languages);

    const merged: Partial<InitProjectInput> = { ...fromFile, ...flagOverrides };

    // A config file, an explicit --yes, or an invocation that cannot prompt.
    const batchRequested =
      Boolean(options?.config) || Boolean(options?.yes) || this.isNonInteractive(options);
    if (!batchRequested) return null;

    const defaultName = target ? basename(target.targetDir) : '';

    // Apply safe defaults so a minimal `--name X --yes` never prompts.
    const resolved: InitProjectInput = {
      name: merged.name ?? defaultName,
      runtime: merged.runtime ?? 'nodejs',
      monorepo: merged.monorepo ?? 'none',
      architecture: merged.architecture ?? 'clean',
      database: merged.database ?? 'postgresql',
      apiProtocol: merged.apiProtocol ?? 'rest',
      ciCd: merged.ciCd ?? 'github-actions',
      observability: merged.observability ?? 'opentelemetry',
      features: merged.features ?? [],
      agents: resolveAgentNames(options?.agents, merged.agents),
      // C-03 — from `--languages` or the config file's `languages`; absent = bilingual.
      ...(merged.languages ? { languages: normalizeDocumentationLanguages(merged.languages) } : {}),
    };

    if (!resolved.name) {
      throw new Error(
        'Non-interactive init requires a project name. Pass --name <project> ' +
          '(with --yes) or set "name" in the --config file.',
      );
    }

    return resolved;
  }

  private async readSetupFile(configPath: string): Promise<Partial<InitProjectInput>> {
    const fsExtra = await import('fs-extra');
    const path = await import('path');
    const resolved = path.resolve(configPath);
    if (!(await fsExtra.pathExists(resolved))) {
      throw new Error(`Config file not found: ${resolved}`);
    }
    const raw = await fsExtra.readFile(resolved, 'utf-8');
    try {
      return JSON.parse(raw) as Partial<InitProjectInput>;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid JSON in config file ${resolved}: ${message}`);
    }
  }

  @Option({
    flags: '-d, --dry-run',
    description: 'Dry run: change nothing on disk',
  })
  parseDryRun(): boolean {
    return true;
  }

  @Option({
    flags: '-n, --name [string]',
    description:
      'PROJECT name (not the directory name). Defaults to the target directory name',
  })
  parseName(val: string): string {
    return val;
  }

  @Option({
    flags: '-D, --dir [string]',
    description:
      'Target directory; equivalent to the positional [directory] argument. Defaults to the current one (.)',
  })
  parseDir(val: string): string {
    return val;
  }

  @Option({
    flags: '--languages [codes]',
    description:
      'Documentation languages, comma-separated: es, en or en,es (default en,es). A single language scaffolds X.md only, with no .es.md pairs',
  })
  parseLanguages(val: string): string {
    return val;
  }

  @Option({
    flags: '--agents [names]',
    description:
      'Built-in agents to install, comma-separated: `sdlc` (Kratos and every SDLC persona), `kratos`, `architect`, `dev`… ' +
      'The assistant files (AGENTS.md, CLAUDE.md, .claude/agents, Cursor, Copilot, .mcp.json) are written either way',
  })
  parseAgents(val: string): string {
    return val;
  }

  @Option({
    flags: '-y, --yes',
    description: 'Non-interactive batch mode: use flags/--config and defaults, no prompts',
  })
  parseYes(): boolean {
    return true;
  }

  @Option({
    flags: '-c, --config [string]',
    description: 'Path to an evolith.setup.json for batch mode (skips every prompt)',
  })
  parseConfig(val: string): string {
    return val;
  }

  @Option({
    flags: '-r, --runtime [string]',
    description: 'Runtime: nodejs, dotnet, python',
  })
  parseRuntime(val: string): string {
    return val;
  }

  @Option({
    flags: '-m, --monorepo [string]',
    description: 'Monorepo: none, nx, npm-workspaces, rush',
  })
  parseMonorepo(val: string): string {
    return val;
  }

  @Option({
    flags: '-a, --arch [string]',
    description: 'Arquitectura: clean, hexagonal, ddd',
  })
  parseArch(val: string): string {
    return val;
  }

  @Option({
    flags: '--db [string]',
    description: 'Database: postgresql, mongodb, sqlserver',
  })
  parseDb(val: string): string {
    return val;
  }

  @Option({
    flags: '-f, --format <string>',
    description: 'Output format: json (ADR-0073 envelope) or human (default)',
  })
  parseFormat(val: string): string {
    return val;
  }
}

/** `--agents a,b` wins over the setup file's `agents`; neither means none. */
function resolveAgentNames(flag: string | undefined, fromFile: string[] | undefined): string[] {
  if (flag === undefined) return fromFile ?? [];
  return flag.split(',').map(v => v.trim()).filter(Boolean);
}

/** This CLI's version, used to pin the MCP server the bridge configures. */
function cliVersion(): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'package.json'), 'utf-8')) as { version?: string }).version;
  } catch {
    return undefined;
  }
}
