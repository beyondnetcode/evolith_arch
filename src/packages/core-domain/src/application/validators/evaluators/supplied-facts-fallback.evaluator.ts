import type { NormalizedRule } from '../../../domain/models/normalized-rule';
import type { RuleEvaluability } from '../rule-evaluability';
import type { IRuleEvaluatorStrategy, RuleEvaluationResult, WorkspaceEvaluationContext } from './evaluator.interface';
import { hasSuppliedDod } from './opa-evaluator';

/**
 * ADR-0131 — the classes of native skip the OPA engine can turn into a verdict
 * once the caller supplies `facts.satellite`: a fact only the repository's
 * owners can declare, or one that lives in an external system the caller read.
 */
export const OPA_DECIDABLE_WITH_FACTS: readonly RuleEvaluability[] = ['needs-supplied-facts', 'needs-external-system'];

/**
 * ADR-0133 — a skip the OPA engine may decide only from premises the caller
 * supplied: a measured execution property (coverage, test mix) the caller's own
 * run produced. Its verdict stands only when it carries `premisesSupplied`, so a
 * policy that also reads what the builder observes keeps the native skip.
 */
export const OPA_DECIDABLE_FROM_SUPPLIED_PREMISES: readonly RuleEvaluability[] = ['needs-runtime'];

function isCandidate(r: RuleEvaluationResult): boolean {
  if (r.result !== 'skipped' || r.evaluability === undefined) return false;
  return OPA_DECIDABLE_WITH_FACTS.includes(r.evaluability) || OPA_DECIDABLE_FROM_SUPPLIED_PREMISES.includes(r.evaluability);
}

function stands(byOpa: RuleEvaluationResult, skipped: RuleEvaluationResult): boolean {
  if ((byOpa.result !== 'passed' && byOpa.result !== 'failed') || byOpa.notAVerdict) return false;
  const needsSuppliedPremises = skipped.evaluability !== undefined && OPA_DECIDABLE_FROM_SUPPLIED_PREMISES.includes(skipped.evaluability);
  return !needsSuppliedPremises || byOpa.premisesSupplied === true;
}

/**
 * Whether the caller supplied anything the OPA engine could decide a skipped rule
 * from: `facts.satellite`, or a Definition-of-Done declaration (`facts.context.dod`,
 * read by `dod.rego`). The rest of `facts.context` is the builder's echo of the run
 * (tenant, phase, topology) and supplies no premise, so it does not count.
 */
function hasSuppliedFacts(ctx: WorkspaceEvaluationContext): boolean {
  const satellite = ctx.facts?.satellite;
  const fromSatellite = !!satellite && typeof satellite === 'object' && Object.keys(satellite).length > 0;
  return fromSatellite || hasSuppliedDod(ctx);
}

/**
 * ADR-0131 — a native run that has the OPA engine decide the rules it cannot
 * decide without supplied facts.
 *
 * 1. The native strategy evaluates every rule, as it always has.
 * 2. Only when the context carries `facts.satellite` or `facts.context.dod`, each rule native skipped
 *    as {@link OPA_DECIDABLE_WITH_FACTS} or {@link OPA_DECIDABLE_FROM_SUPPLIED_PREMISES}
 *    is evaluated again by OPA, same context.
 * 3. An OPA `passed`/`failed` that is a verdict replaces the skip and is marked
 *    `decidedBy: 'opa'`; for a `needs-runtime` skip it must also rest only on
 *    supplied facets (ADR-0133). Anything else (`skipped`, `errored`,
 *    `notAVerdict`) leaves the native result in place.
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
    if (!hasSuppliedFacts(ctx)) return results;

    const candidates = new Map(results.filter(isCandidate).map((r) => [r.rule.id, r]));
    if (candidates.size === 0) return results;

    const decided = new Map<string, RuleEvaluationResult>();
    for (const r of await this.opa.evaluateAll([...candidates.values()].map((c) => c.rule), ctx)) {
      const skipped = candidates.get(r.rule.id);
      if (skipped && stands(r, skipped)) decided.set(r.rule.id, r);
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
