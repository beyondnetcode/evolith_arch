import { IFileSystem, ILogger } from '../../domain/interfaces';
import { WorkflowEngine, PhaseService } from '../../domain/services';
import { WorkflowDefinition } from '../../domain/ports/workflow-definition.port';
import { IWebhookNotifier } from '../ports/webhook-notifier.port';
import { PhaseGateValidatorService } from '../validators/phase-gate-validator.service';
import { PhaseTransitionResult } from '../services/use-case.types';
import type { GateResult } from '../../domain/entities';
import { persistManifestPhase, describePhasePersistence } from '../services/phase-manifest-writer';

export interface PhaseTransitionOptions {
  /**
   * #877 — record the target phase in `<cwd>/evolith.yaml` when every required
   * gate passes. Off by default so read-only callers (gate status, the API)
   * keep their behaviour.
   */
  persist?: boolean;
  /** With `persist`, report what would be written without writing it. */
  dryRun?: boolean;
}

export class PhaseTransitionUseCase {
  private readonly fs: IFileSystem;
  private readonly engine: WorkflowEngine;
  private readonly gateValidator: PhaseGateValidatorService;
  private readonly logger: ILogger;

  constructor(
    fs: IFileSystem,
    corePath?: string,
    private readonly webhookNotifier?: IWebhookNotifier,
    logger?: ILogger,
    workflow?: WorkflowDefinition,
  ) {
    this.fs = fs;
    this.logger = (logger as ILogger) || { log: () => {}, warn: () => {}, error: () => {}, info: () => {}, debug: () => {} } as ILogger;
    this.engine = workflow ? new WorkflowEngine(workflow) : new PhaseService();
    this.gateValidator = new PhaseGateValidatorService(corePath, { fileSystem: fs, logger: this.logger });
  }

  async execute(
    from: string,
    to: string,
    tools: string[],
    cwd: string,
    options: PhaseTransitionOptions = {},
  ): Promise<PhaseTransitionResult> {
    const warnings: string[] = [];
    const errors: string[] = [];

    if (!this.engine.canTransition(from, to)) {
      errors.push(`Invalid phase transition: ${from} → ${to}. Must be a valid transition.`);
      return { success: false, from, to, gateResults: [], executedTools: [], warnings, errors };
    }

    const targetPhaseNumber = this.engine.getPhaseIndex(to);
    const gateResults = targetPhaseNumber >= 0
      ? await this.validateGatesWithValidator(targetPhaseNumber, cwd)
      : await this.validateGatesLegacy(from, cwd);

    // #877 follow-up (Codex P2) — no gate evaluated means nothing was validated
    // (e.g. the legacy fallback has no checks for phase-3..5). That is not a
    // pass: the transition fails and nothing is persisted.
    if (gateResults.length === 0) {
      errors.push(`Transition ${from} → ${to} is unvalidated: no gate was evaluated for ${to}.`);
    }

    const failedRequiredGates = gateResults.filter(g => !g.passed && g.required);

    if (failedRequiredGates.length > 0) {
      errors.push(...failedRequiredGates.map(g => `Gate ${g.id} failed: ${g.description}`));
    }

    const executedTools: string[] = [];
    for (const tool of tools) {
      executedTools.push(tool);
    }

    const success = errors.length === 0;
    let phasePersistence: PhaseTransitionResult['phasePersistence'];
    if (success && (options.persist || options.dryRun)) {
      phasePersistence = await persistManifestPhase(this.fs, cwd, to, { dryRun: options.dryRun });
      const note = describePhasePersistence(phasePersistence);
      if (note) warnings.push(note);
    }

    return {
      success,
      from,
      to,
      gateResults,
      executedTools,
      warnings,
      errors,
      ...(phasePersistence ? { phasePersistence } : {}),
    };
  }

  async getGateStatus(cwd: string) {
    return this.gateValidator.getGateStatus(cwd);
  }

  private async validateGatesWithValidator(phaseNumber: number, cwd: string): Promise<GateResult[]> {
    try {
      const result = await this.gateValidator.validateGate(phaseNumber, cwd);
      const gates: GateResult[] = [];

      for (const evidence of result.evidenceResults) {
        gates.push({
          id: `${result.gateId}-${evidence.artifact.replace(/\\s+/g, '-')}`,
          passed: evidence.passed,
          description: evidence.validationMessage,
          required: evidence.required,
        });
      }

      for (const blocking of result.blockingChecks) {
        if (blocking.triggered) {
          gates.push({
            id: `${result.gateId}-BLOCK-${blocking.criterion.replace(/\\s+/g, '-').substring(0, 30)}`,
            passed: false,
            description: `Blocking: ${blocking.criterion} — ${blocking.action}`,
            required: true,
          });
        }
      }

      return gates;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Gate validator failed, falling back to legacy validation: ${message}`);
      return this.validateGatesLegacy(this.engine.getAllPhases()[phaseNumber]?.value || 'phase-0', cwd);
    }
  }

  private async validateGatesLegacy(phase: string, cwd: string): Promise<GateResult[]> {
    const gates: GateResult[] = [];
    const evolithYamlPath = `${cwd}/evolith.yaml`;

    switch (phase) {
      case 'phase-0':
        gates.push({ id: 'PG0-01', passed: await this.fs.exists(evolithYamlPath), description: 'evolith.yaml exists', required: true });
        if (await this.fs.exists(evolithYamlPath)) {
          const config = await this.fs.readJson(evolithYamlPath) as { coreRef?: { version?: string } };
          gates.push({ id: 'PG0-02', passed: !!config.coreRef?.version, description: 'coreRef.version pinned', required: true });
        }
        break;
      case 'phase-1':
        gates.push({ id: 'PG1-01', passed: await this.fs.exists(`${cwd}/package.json`), description: 'package.json exists', required: true });
        gates.push({ id: 'PG1-02', passed: await this.fs.exists(`${cwd}/src`), description: 'src/ directory exists', required: true });
        break;
      case 'phase-2':
        gates.push({ id: 'PG2-01', passed: await this.fs.exists(`${cwd}/rulesets`), description: 'rulesets/ exists', required: true });
        gates.push({ id: 'PG2-02', passed: await this.fs.exists(`${cwd}/.harness`), description: '.harness/ exists', required: true });
        break;
    }

    return gates;
  }
}
