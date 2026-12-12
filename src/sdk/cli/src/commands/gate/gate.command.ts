import { Command, Option } from 'nest-commander';
import { randomUUID } from 'node:crypto';
import chalk from 'chalk';
import { EvaluateGateUseCase } from '@beyondnet/evolith-core-domain/application/use-cases/evaluate-gate.use-case';
import {
  ExecutionContext,
  GateEvidence,
  OutputMeta,
  OUTPUT_ENVELOPE_SCHEMA_VERSION,
  createErrorEnvelope,
  createSuccessEnvelope,
  isGatePhase,
  GATE_PHASES,
  ErrorCode,
  elapsedMsSince,
} from '@beyondnet/evolith-core-domain/domain/gate-evidence';
import { BaseEvolithCommand } from '../../infrastructure/cli/base-command';
import { PromptService } from '../../infrastructure/prompts/prompt.service';
import { ConfigService } from '../../infrastructure/config/config.service';
import { resolveSatellitePath } from '../../infrastructure/paths/satellite-resolver';
import { resolveGateCorePath } from '../../infrastructure/paths/core-resolver';
import { CLI_EXIT_CODES, CliUsageError, exitCodeForErrorCode, exitWith } from '../../infrastructure/cli/exit-codes';

interface GateCommandOptions {
  phase?: string;
  satellite?: string;
  /** @deprecated ADR-0109 — use --satellite. Retained as an alias. */
  project?: string;
  core?: string;
  format?: string;
  evaluatedBy?: string;
  initiative?: string;
  tenant?: string;
  webhookUrl?: string;
}

/**
 * `gate evaluate` — evaluates one SDLC phase gate and emits the ADR-0073
 * contract: GateEvidence wrapped in the machine output envelope when
 * `--format json`, human-readable output otherwise.
 */
@Command({
  name: 'gate',
  arguments: '<action>',
  description: 'Phase gate operations (action: evaluate) emitting ADR-0073 GateEvidence',
})
export class GateCommand extends BaseEvolithCommand {
  constructor(
    private readonly useCase: EvaluateGateUseCase,
    promptService: PromptService,
    configService?: ConfigService,
  ) {
    super('GateCommand', promptService, configService);
  }

  async executeCommand(inputs: string[], options?: GateCommandOptions): Promise<void> {
    const startedAt = Date.now();
    const meta = (command: string): OutputMeta => {
      const context: ExecutionContext = {};
      if (options?.initiative || this.profile.initiative) (context as { initiative?: string }).initiative = options?.initiative || this.profile.initiative;
      if (options?.tenant || this.profile.tenant) (context as { tenant?: string }).tenant = options?.tenant || this.profile.tenant;
      if (options?.phase) (context as { phase?: string }).phase = options.phase;
      const base: OutputMeta = {
        command,
        executedAt: new Date().toISOString(),
        durationMs: elapsedMsSince(startedAt),
        correlationId: randomUUID(),
        schemaVersion: OUTPUT_ENVELOPE_SCHEMA_VERSION,
      };
      return Object.keys(context).length > 0 ? { ...base, context } : base;
    };
    const json = options?.format === 'json';
    const commandId = 'evolith gate evaluate';

    // GT-580: the envelope already classifies the failure; the exit code now
    // says the same thing instead of collapsing every cause onto 1.
    const fail = (code: ErrorCode, message: string): void => {
      if (json) {
        console.log(JSON.stringify(createErrorEnvelope(code, message, meta(commandId)), null, 2));
        exitWith(exitCodeForErrorCode(code));
      } else {
        throw exitCodeForErrorCode(code) === CLI_EXIT_CODES.INVALID_INPUT
          ? new CliUsageError(message)
          : new Error(message);
      }
    };

    const action = inputs[0];
    if (action !== 'evaluate') {
      return fail('VALIDATION_FAILED', `Unknown gate action '${action}'. Supported: evaluate`);
    }

    const phase = options?.phase ?? '';
    if (!isGatePhase(phase)) {
      return fail('INVALID_PHASE', `Invalid --phase '${phase}'. Valid phases: ${GATE_PHASES.join(', ')}`);
    }

    const evaluatedBy = options?.evaluatedBy ?? 'human';
    if (evaluatedBy !== 'human' && evaluatedBy !== 'agent' && evaluatedBy !== 'ci') {
      return fail('VALIDATION_FAILED', `Invalid --evaluated-by '${evaluatedBy}'. Valid: human, agent, ci`);
    }

    let evidence: GateEvidence;
    // ADR-0109: --satellite (canonical) → --project (deprecated alias) →
    // nearest-ancestor evolith.yaml → profile.satellite → cwd.
    const satellitePath = resolveSatellitePath({
      explicit: options?.satellite ?? options?.project,
      profileSatellite: this.profile.satellite,
    });

    try {
      evidence = await this.useCase.execute({
        phase,
        projectPath: satellitePath,
        // GT-456 + GT-714: --core → EVOLITH_CORE_PATH → profile.core → an ancestor
        // of the satellite holding the gate tree → the gates bundled with this CLI.
        corePath: resolveGateCorePath({
          explicit: options?.core,
          profileCore: this.profile.core,
          satellitePath,
        }),
        evaluatedBy,
        webhookUrl: options?.webhookUrl,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      const code: ErrorCode = message.includes('ruleset') ? 'RULESET_NOT_FOUND' : 'INTERNAL_ERROR';
      return fail(code, message);
    }

    if (json) {
      console.log(JSON.stringify(createSuccessEnvelope(evidence, meta(commandId)), null, 2));
    } else {
      this.printHuman(evidence);
    }

    if (evidence.verdict === 'failed') {
      exitWith(CLI_EXIT_CODES.BLOCKED);
    }
  }

  private printHuman(evidence: GateEvidence): void {
    this.promptService.showIntro(`Gate ${evidence.gateId} — phase ${evidence.phase}`);
    const color = evidence.verdict === 'passed' ? chalk.green : chalk.red;
    this.promptService.showInfo(`Verdict: ${color(evidence.verdict.toUpperCase())} (ruleset ${evidence.rulesetRef}@${evidence.rulesetVersion})`);
    for (const v of evidence.violations) {
      const tag = v.severity === 'error' ? chalk.red('[error]') : chalk.yellow('[warning]');
      this.promptService.showWarning(`${tag} ${v.ruleId} @ ${v.location}: ${v.message}`);
    }
    if (evidence.violations.length === 0) {
      this.promptService.showSuccess('No violations.');
    }
    this.promptService.showOutro(`Evaluated by ${evidence.evaluatedBy} at ${evidence.evaluatedAt}`);
  }

  @Option({ flags: '-p, --phase <phase>', description: 'SDLC phase: discovery, design, construction, qa, release' })
  parsePhase(val: string): string {
    return val;
  }

  @Option({ flags: '-s, --satellite [path]', description: 'Satellite project path (default: nearest-ancestor evolith.yaml from cwd)' })
  parseSatellite(val: string): string {
    return val;
  }

  @Option({ flags: '--project [path]', description: '[deprecated] Alias for --satellite (ADR-0109)' })
  parseProject(val: string): string {
    return val;
  }

  @Option({ flags: '-c, --core [path]', description: 'Evolith Core path (default: auto-detect)' })
  parseCore(val: string): string {
    return val;
  }

  @Option({ flags: '-f, --format [string]', description: 'Output format: json (ADR-0073 envelope) or human (default)' })
  parseFormat(val: string): string {
    return val;
  }

  @Option({ flags: '--evaluated-by [actor]', description: 'Actor class: human (default), agent, ci' })
  parseEvaluatedBy(val: string): string {
    return val;
  }

  @Option({ flags: '--initiative [id]', description: 'Opaque initiative context, echoed in meta.context' })
  parseInitiative(val: string): string {
    return val;
  }

  @Option({ flags: '--tenant [id]', description: 'Opaque tenant context, echoed in meta.context' })
  parseTenant(val: string): string {
    return val;
  }

  @Option({ flags: '--webhook-url <url>', description: 'URL to POST the gate evidence upon completion' })
  parseWebhookUrl(val: string): string {
    return val;
  }
}
