import type { NormalizedRule } from '../../../domain/models/normalized-rule';
import type { IRuleEvaluatorStrategy, RuleEvaluationResult, WorkspaceEvaluationContext } from './evaluator.interface';
import { SuppliedFactsFallbackEvaluator } from './supplied-facts-fallback.evaluator';

/**
 * ADR-0131 — a native run has OPA decide only what native skipped for lack of
 * supplied facts, only when facts are supplied, and only with a real verdict.
 */
describe('SuppliedFactsFallbackEvaluator · ADR-0131', () => {
  const rule = (id: string) => ({ id, severity: 'MUST', category: 'c', title: id, description: id, blocking: true }) as NormalizedRule;
  const strategy = (fn: (rules: NormalizedRule[]) => RuleEvaluationResult[]) => {
    const evaluateAll = jest.fn(async (rules: NormalizedRule[]) => fn(rules));
    return { evaluateAll } as jest.Mocked<IRuleEvaluatorStrategy> & { evaluateAll: jest.Mock };
  };
  const withFacts: WorkspaceEvaluationContext = { satellitePath: '/s', corePath: '/c', facts: { satellite: { ci: { hasCodeql: true } } } };
  const noFacts: WorkspaceEvaluationContext = { satellitePath: '/s', corePath: '/c' };

  const NATIVE = (rules: NormalizedRule[]): RuleEvaluationResult[] =>
    rules.map((r) => {
      switch (r.id) {
        case 'DECIDED': return { rule: r, result: 'passed' };
        case 'SUPPLIED': return { rule: r, result: 'skipped', evaluability: 'needs-supplied-facts' };
        case 'EXTERNAL': return { rule: r, result: 'skipped', evaluability: 'needs-external-system' };
        case 'RUNTIME': return { rule: r, result: 'skipped', evaluability: 'needs-runtime' };
        default: return { rule: r, result: 'skipped', evaluability: 'unimplemented-native' };
      }
    });
  const ALL = ['DECIDED', 'SUPPLIED', 'EXTERNAL', 'RUNTIME', 'NOHANDLER'].map(rule);

  it('WITHOUT FACTS never consults OPA and returns the native results untouched', async () => {
    const native = strategy(NATIVE);
    const opa = strategy(() => { throw new Error('must not be called'); });
    const out = await new SuppliedFactsFallbackEvaluator(native, opa).evaluateAll(ALL, noFacts);
    expect(opa.evaluateAll).not.toHaveBeenCalled();
    expect(out).toEqual(NATIVE(ALL));
  });

  it('an empty facts.satellite counts as no facts', async () => {
    const opa = strategy(() => []);
    await new SuppliedFactsFallbackEvaluator(strategy(NATIVE), opa).evaluateAll(ALL, { ...noFacts, facts: { satellite: {} } });
    expect(opa.evaluateAll).not.toHaveBeenCalled();
  });

  it('a supplied Definition of Done (facts.context.dod) counts as facts; the context echo alone does not', async () => {
    const withDod = strategy((rules) => rules.map((r) => ({ rule: r, result: 'failed' as const })));
    const out = await new SuppliedFactsFallbackEvaluator(strategy(NATIVE), withDod)
      .evaluateAll(ALL, { ...noFacts, facts: { context: { dod: { coveragePercent: 61 } } } });
    expect(withDod.evaluateAll).toHaveBeenCalledTimes(1);
    expect(out.find((r) => r.rule.id === 'SUPPLIED')).toMatchObject({ result: 'failed', decidedBy: 'opa' });

    const echoOnly = strategy(() => []);
    await new SuppliedFactsFallbackEvaluator(strategy(NATIVE), echoOnly)
      .evaluateAll(ALL, { ...noFacts, facts: { context: { tenant: 't', phaseId: '04' } } });
    expect(echoOnly.evaluateAll).not.toHaveBeenCalled();
  });

  it('asks OPA ONLY about the supplied-fact, external-system and runtime skips', async () => {
    const opa = strategy((rules) => rules.map((r) => ({ rule: r, result: 'passed' as const })));
    await new SuppliedFactsFallbackEvaluator(strategy(NATIVE), opa).evaluateAll(ALL, withFacts);
    expect(opa.evaluateAll.mock.calls[0][0].map((r: NormalizedRule) => r.id)).toEqual(['SUPPLIED', 'EXTERNAL', 'RUNTIME']);
  });

  it('ADR-0133 · a runtime skip yields only to a verdict that rests on supplied premises', async () => {
    const opa = (premisesSupplied: boolean) =>
      strategy((rules) => rules.map((r) => ({ rule: r, result: 'failed' as const, ...(premisesSupplied ? { premisesSupplied: true as const } : {}) })));

    const observed = await new SuppliedFactsFallbackEvaluator(strategy(NATIVE), opa(false)).evaluateAll(ALL, withFacts);
    expect(observed[3]).toEqual(NATIVE(ALL)[3]);
    expect(observed[1]).toMatchObject({ result: 'failed', decidedBy: 'opa' });

    const supplied = await new SuppliedFactsFallbackEvaluator(strategy(NATIVE), opa(true)).evaluateAll(ALL, withFacts);
    expect(supplied[3]).toMatchObject({ rule: ALL[3], result: 'failed', decidedBy: 'opa' });
  });

  it('an OPA pass or fail replaces the skip and is disclosed', async () => {
    const opa = strategy((rules) => rules.map((r) =>
      r.id === 'SUPPLIED' ? { rule: r, result: 'failed' as const, message: 'no CodeQL' } : { rule: r, result: 'passed' as const }));
    const out = await new SuppliedFactsFallbackEvaluator(strategy(NATIVE), opa).evaluateAll(ALL, withFacts);
    const byId = Object.fromEntries(out.map((r) => [r.rule.id, r]));
    expect(byId.SUPPLIED).toMatchObject({ result: 'failed', decidedBy: 'opa' });
    expect(byId.SUPPLIED.message).toMatch(/^no CodeQL \(decided by the OPA engine from supplied facts, ADR-0131\)$/);
    expect(byId.SUPPLIED.evaluability).toBeUndefined();
    expect(byId.EXTERNAL).toMatchObject({ result: 'passed', decidedBy: 'opa' });
  });

  it('NEVER re-judges a rule native decided, and keeps the order and the other skips', async () => {
    const opa = strategy((rules) => rules.map((r) => ({ rule: r, result: 'failed' as const })));
    const out = await new SuppliedFactsFallbackEvaluator(strategy(NATIVE), opa).evaluateAll(ALL, withFacts);
    expect(out.map((r) => r.rule.id)).toEqual(['DECIDED', 'SUPPLIED', 'EXTERNAL', 'RUNTIME', 'NOHANDLER']);
    expect(out[0]).toEqual({ rule: ALL[0], result: 'passed' });
    expect(out[3]).toEqual(NATIVE(ALL)[3]);
    expect(out[4]).toEqual(NATIVE(ALL)[4]);
  });

  it.each([
    ['a skip', { result: 'skipped', evaluability: 'supplied-facet-absent' }],
    ['an error', { result: 'errored' }],
    ['an engine refusal', { result: 'failed', notAVerdict: true }],
    ['an unconfirmed pass', { result: 'passed', notAVerdict: true }],
  ])('keeps the native skip when OPA returns %s', async (_label, partial) => {
    const opa = strategy((rules) => rules.map((r) => ({ rule: r, ...partial }) as RuleEvaluationResult));
    const out = await new SuppliedFactsFallbackEvaluator(strategy(NATIVE), opa).evaluateAll(ALL, withFacts);
    expect(out).toEqual(NATIVE(ALL));
  });
});
