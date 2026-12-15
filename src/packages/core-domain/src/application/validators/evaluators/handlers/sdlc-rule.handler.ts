import * as path from 'path';
import { IFileSystem } from '../../../../domain/interfaces';
import { NormalizedRule } from '../../../../domain/models/normalized-rule';
import { WorkspaceEvaluationContext, RuleEvaluationResult } from '../evaluator.interface';
import { INativeRuleHandler } from './rule-handler.interface';

/** QT rules whose fact is a test run's measurement, which no file listing can judge. */
const UNCLAIMED: ReadonlySet<string> = new Set(['QT-01', 'QT-05']);

export class SdlcRuleHandler implements INativeRuleHandler {
  constructor(private readonly fs: IFileSystem) {}

  canHandle(rule: NormalizedRule): boolean {
    // GT-716 AC4: QT-05 (testing-pyramid distribution) is a test run's fact —
    // the rule declares `satellite.testing` — and this handler used to answer
    // `passed` for it with "requires runtime analysis": a fixed answer, not a
    // verdict. Unclaimed, so the engine reports the declaration's class instead.
    //
    // ADR-0133: QT-01 likewise. It answered `passed` whenever a `coverage/` folder or
    // an `lcov.info` existed, whatever the figure inside, and that pass also kept the
    // measured `satellite.testing.businessLogicCoverage` from ever reaching the policy
    // (only a skip is delegated). Unclaimed, it skips as `needs-runtime` and the
    // supplied measurement decides it.
    return rule.id.startsWith('QT-') && !UNCLAIMED.has(rule.id);
  }

  async evaluate(rule: NormalizedRule, ctx: WorkspaceEvaluationContext): Promise<RuleEvaluationResult> {
    switch (rule.id) {
      case 'QT-02': return this.checkForEvidence(rule, ctx, 'complexity report', ['complexity-report.json']);
      case 'QT-03': return this.checkForEvidence(rule, ctx, 'security scan', ['security-scan.json']);
      case 'QT-04': return this.checkForEvidence(rule, ctx, 'debt report', ['debt-report.json']);
      case 'QT-06': return this.evalDocumentationDelta(rule, ctx);
      case 'QT-07': return this.checkForEvidence(rule, ctx, 'observability config', [
        'otel.config.js', 'opentelemetry.config.js', 'src/instrumentation.ts',
      ]);
      case 'QT-08': return this.checkForEvidence(rule, ctx, 'contract definitions', ['contracts']);
      default: return { rule, result: 'skipped', message: 'Unhandled QT rule' };
    }
  }

  private async checkForEvidence(
    rule: NormalizedRule, ctx: WorkspaceEvaluationContext, label: string, candidates: string[],
  ): Promise<RuleEvaluationResult> {
    for (const c of candidates) {
      if (await this.fs.exists(path.join(ctx.satellitePath, c))) return { rule, result: 'passed' };
    }
    for (const c of candidates) {
      if (await this.fs.exists(path.join(ctx.corePath, c))) return { rule, result: 'passed' };
    }
    return { rule, result: 'skipped', message: `Requires external verification: ${label}` };
  }

  private async evalDocumentationDelta(rule: NormalizedRule, ctx: WorkspaceEvaluationContext): Promise<RuleEvaluationResult> {
    const candidates = ['docs', 'README.md'];
    for (const c of candidates) {
      if (await this.fs.exists(path.join(ctx.satellitePath, c))) return { rule, result: 'passed' };
    }
    return { rule, result: 'skipped', message: 'Documentation delta requires manual verification' };
  }
}
