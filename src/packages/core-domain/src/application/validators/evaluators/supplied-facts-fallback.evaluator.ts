import type { NormalizedRule } from '../../../domain/models/normalized-rule';
import type { RuleEvaluability } from '../rule-evaluability';
import type { IRuleEvaluatorStrategy, RuleEvaluationResult, WorkspaceEvaluationContext } from './evaluator.interface';

/**
 * ADR-0131 — the classes of native skip the OPA engine can turn into a verdict
 * once the caller supplies `facts.satellite`: a fact only the repository's
 * owners can declare, or one that lives in an external system the caller read.
 */
export const OPA_DECIDABLE_WITH_FACTS: readonly RuleEvaluability[] = ['needs-supplied-facts', 'needs-external-system'];

function hasSatelliteFacts(ctx: WorkspaceEvaluationContext): boolean {
  const satellite = ctx.facts?.satellite;
  return !!satellite && typeof satellite === 'object' && Object.keys(satellite).length > 0;
}

/**
 * ADR-0131 — a native run that has the OPA engine decide the rules it cannot
 * decide without supplied facts.
 *
 * 1. The native strategy evaluates every rule, as it always has.
 * 2. Only when the context carries `facts.satellite`, each rule native skipped
 *    as {@link OPA_DECIDABLE_WITH_FACTS} is evaluated again by OPA, same context.
 * 3. An OPA `passed`/`failed` that is a verdict replaces the skip and is marked
 *    `decidedBy: 'opa'`. Anything else (`skipped`, `errored`, `notAVerdict`)
 *    leaves the native result in place.
 *
 * A rule native decided is never re-judged, and without facts the second engine
 * is never consulted, so the verdict of a run that declares nothing is unchanged.
 */
export class SuppliedFactsFallbackEvaluator implements IRuleEvaluatorStrategy {
  constructor(
    private readonly native: IRuleEvaluatorStrategy,
    private readonly opa: IRuleEvaluatorStrategy,
  ) {}

  async evaluateAll(rules: NormalizedRule[], ctx: WorkspaceEvaluationContext): Promise<RuleEvaluationResult[]> {
    const results = await this.native.evaluateAll(rules, ctx);
    if (!hasSatelliteFacts(ctx)) return results;

    const candidates = results.filter(
      (r) => r.result === 'skipped' && r.evaluability !== undefined && OPA_DECIDABLE_WITH_FACTS.includes(r.evaluability),
    );
    if (candidates.length === 0) return results;

    const decided = new Map<string, RuleEvaluationResult>();
    for (const r of await this.opa.evaluateAll(candidates.map((c) => c.rule), ctx)) {
      if ((r.result === 'passed' || r.result === 'failed') && !r.notAVerdict) decided.set(r.rule.id, r);
    }
    if (decided.size === 0) return results;

    return results.map((r) => {
      const byOpa = r.result === 'skipped' ? decided.get(r.rule.id) : undefined;
      if (!byOpa) return r;
      return {
        rule: r.rule,
        result: byOpa.result,
        decidedBy: 'opa' as const,
        message: byOpa.message
          ? `${byOpa.message} (decided by the OPA engine from supplied facts, ADR-0131)`
          : 'Decided by the OPA engine from supplied facts (ADR-0131).',
        ...(byOpa.evidencePath ? { evidencePath: byOpa.evidencePath } : {}),
      };
    });
  }
}
