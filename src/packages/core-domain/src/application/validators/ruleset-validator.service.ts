import { Injectable, Optional, Inject } from '@nestjs/common';
import { findCoreFromSatellite } from '../paths/rulesets-location';
import * as path from 'path';
import { ILogger, IFileSystem, IConfigParser } from '../../domain/interfaces';
import { RuleEvaluationEngine, emptyRuleCoverage, summarizeRuleCoverage } from './rule-evaluation-engine';
import { IRulesetRepository, RulesetsNotFoundError } from '../../domain/ports/ruleset-repository.port';
import { NativeEvaluator } from './evaluators/native-evaluator';
import { OpaEvaluator } from './evaluators/opa-evaluator';
import { SuppliedFactsFallbackEvaluator } from './evaluators/supplied-facts-fallback.evaluator';
import { createCompositeEnforcerStrategy } from './enforcement/enforcer-subsystem';
import type { IProcessRunner } from './enforcement/enforcer.types';
import type { IEnforcerMetrics } from './enforcement/enforcer-metrics';
import { TopologyCatalogService } from '../services/topology-catalog.service';
import {
  ArchitectureValidationResult, EvolithYaml, RULESET_VALIDATOR_OPTIONS,
  RuleCoverage, RulesetValidatorOptions, SelectionReport, ValidationIssue, ValidationResult,
} from './ruleset-validator.types';
import { loadRulesetById } from './ruleset-id-loader';
import type { RulesetSelection } from './ruleset-selection';
import {
  FATAL_OVERRIDE_CODES,
  OverrideIssue,
  OverridesReport,
  emptyOverridesReport,
} from './rule-overrides';
import type { RuleOverridesInput } from './rule-overrides';
import { RuleOverridesLoader, readRuleOverridesRef } from './rule-overrides.loader';
import type { RulesetCatalog } from './ruleset-catalog';
import { runArchitectureValidation } from './architecture-validator';
import type { NotApplicableRule, RuleApplicabilityFilter } from './rule-evaluation-engine';
import {
  ApplicabilityContext,
  RuleApplicabilityIndex,
  describeNotApplicable,
  progressiveAxisConflict,
  resolveApplicabilityContext,
} from './rule-applicability';
import type { EvaluationFacts } from '../../domain/satellite-manifest';
import { readCoreRef } from './satellite-contract';


export {
  ValidationResult, ValidationIssue, EvolithYaml, ArchitectureValidationResult,
  RuleCoverage, RuleApplicabilitySummary, RulesetValidatorOptions, RULESET_VALIDATOR_OPTIONS,
  SelectionReport,
} from './ruleset-validator.types';

/**
 * GT-716 AC5 — the skips of one run, by the class each rule states, in the words a
 * reader can act on. Classes are grouped by what closes them: a fact only the caller
 * can supply (through `facts.satellite`, GT-694), an adapter over an external or
 * running system, documentation that no engine can run, and the engine's own debt.
 * The known-limitations table groups them the same way (guard 73's `SKIP_GROUPS`).
 */
const SPLIT_GROUPS = [
  'needs-supplied-facts', 'supplied-facet-absent', 'needs-external-system', 'needs-runtime',
  'documentation-only', 'underspecified', 'no-policy-in-bundle', 'unimplemented-native', 'handler-declined',
];

function describeSkipSplit(byClass: Record<string, number> | undefined, opa: boolean): string {
  if (!byClass || Object.keys(byClass).length === 0) return '. ';
  const n = (k: string) => byClass[k] ?? 0;
  const supplied = n('needs-supplied-facts') + n('supplied-facet-absent');
  const adapters = n('needs-external-system') + n('needs-runtime');
  const docs = n('documentation-only') + n('underspecified');
  const debt = opa ? n('no-policy-in-bundle') : n('unimplemented-native') + n('handler-declined');
  const parts: string[] = [];
  if (supplied > 0) {
    parts.push(
      `${supplied} read a fact this run did not supply (${opa ? 'supplied-facet-absent' : 'needs-supplied-facts'}) — ` +
        "a posture only the repository's owners can declare; supply it through `facts.satellite` (`validate --facts <file>`) and " +
        (opa ? 'the policy decides it' : 'the OPA engine decides it'),
    );
  }
  if (adapters > 0) parts.push(`${adapters} need an adapter over an external system or a running one (needs-external-system, needs-runtime)`);
  if (docs > 0) parts.push(`${docs} carry no check any engine could run (documentation-only, underspecified)`);
  if (debt > 0) parts.push(`${debt} have no ${opa ? 'policy in the bundle yet (no-policy-in-bundle)' : 'native handler yet (unimplemented-native)'}`);
  const rest = Object.entries(byClass).filter(([k]) => !SPLIT_GROUPS.includes(k)).map(([k, v]) => `${v} ${k}`);
  if (rest.length > 0) parts.push(rest.join(', '));
  return `: ${parts.join('; ')}. `;
}

@Injectable()
export class RulesetValidatorService {
  private readonly logger: ILogger;
  private readonly fs: IFileSystem;
  private readonly configParser: IConfigParser;
  private readonly engine: RuleEvaluationEngine;
  private readonly topologyCatalog?: TopologyCatalogService;
  /** GT-569 — optional coverage floor; see {@link RulesetValidatorOptions.maxSkippedFraction}. */
  private readonly maxSkippedFraction?: number;
  private readonly rulesetRepo: IRulesetRepository;
  private readonly engineType: 'native' | 'opa';
  /** GT-571 — filter the corpus by rule audience / topology / SDLC phase. */
  private readonly applyRuleApplicability: boolean;
  /**
   * GT-664 — RETAINED so a caller that rebuilds this service can carry the
   * enforcer subsystem with it.
   *
   * The runner used to be read in the constructor and forgotten, which made a
   * rebuilt validator silently weaker than the one it was copied from:
   * `ValidateSatelliteUseCase` reconstructs on every CLI `validate` and had no
   * way to pass this on, so every `enforce:` rule fell back to the native engine
   * on that surface. Kept private and read only by that rebuild.
   */
  private readonly processRunner?: IProcessRunner;
  private readonly metrics?: IEnforcerMetrics;
  /**
   * GT-676 — the options this instance was built from, retained WHOLE.
   *
   * `rebuildValidatorForEngine` used to reconstruct from a hand-written list of
   * fields, and every option added since had to be remembered there. It was not:
   * measured the day this was added, the rebuild carried 7 of 10 and silently
   * dropped `topologyCatalog`, `applyRuleApplicability` and `maxSkippedFraction` —
   * the last of which is the coverage floor a caller had just asked for. That is
   * GT-664's defect exactly (`processRunner` dropped the same way), and the fix
   * there was to add the missing field, which left the next one to be forgotten.
   *
   * Keeping the object means the rebuild spreads it and cannot under-fill.
   */
  private readonly options: RulesetValidatorOptions;
  /**
   * GT-678 — reads and schema-checks the satellite's `spec.rulesets.overrides`
   * document. Built from the same `IFileSystem` as everything else here, so the
   * REST surface's materialised workspace (OverlayFileSystem) serves it too.
   */
  private readonly overridesLoader: RuleOverridesLoader;

  constructor(@Optional() @Inject(RULESET_VALIDATOR_OPTIONS) options?: RulesetValidatorOptions) {
    if (!options?.fileSystem) throw new Error('IFileSystem is required');
    if (!options?.logger) throw new Error('ILogger is required');
    if (!options?.configParser) throw new Error('IConfigParser is required');
    if (!options?.rulesetRepo) throw new Error('IRulesetRepository is required');

    this.options = options;
    this.logger = options.logger;
    this.fs = options.fileSystem;
    this.configParser = options.configParser;
    this.topologyCatalog = options.topologyCatalog;
    this.maxSkippedFraction = options.maxSkippedFraction;
    this.applyRuleApplicability = options.applyRuleApplicability !== false;
    this.processRunner = options.processRunner;
    this.metrics = options.metrics;
    this.rulesetRepo = options.rulesetRepo;
    this.overridesLoader = new RuleOverridesLoader(this.fs);
    // #628: the report has to be able to say WHICH engine produced it. The two
    // do not cover the same ground, and the default is the one that covers less.
    this.engineType = options.engineType === 'opa' ? 'opa' : 'native';

    // ADR-0131 — under native, the OPA engine decides the rules native skips for
    // lack of facts, and only when the run supplies `facts.satellite`; without
    // facts the wrapper returns the native results untouched.
    const baseStrategy = options.engineType === 'opa'
      ? new OpaEvaluator(this.fs, this.logger, this.configParser)
      : new SuppliedFactsFallbackEvaluator(
          new NativeEvaluator(this.fs, this.logger, this.configParser),
          new OpaEvaluator(this.fs, this.logger, this.configParser),
        );

    // GT-524 wiring: when a host injects a process runner, route `enforce:` rules through
    // the enforcer subsystem (sandbox-wrapped adapters). Non-forking — without enforcer
    // rules the composite delegates everything to the base strategy.
    const strategy = options.processRunner
      ? createCompositeEnforcerStrategy(baseStrategy, options.processRunner, { metrics: options.metrics })
      : baseStrategy;

    this.engine = new RuleEvaluationEngine({
      fileSystem: this.fs,
      logger: this.logger,
      strategy,
      rulesetRepo: options.rulesetRepo,
      configParser: this.configParser,
    });
  }

  /**
   * GT-659 — `selection` is what the CALLER asked to be evaluated against.
   *
   * Optional and additive: absent means the whole corpus, which is what every
   * existing caller gets and what every recorded verdict was produced under.
   */
  async validate(
    satellitePath: string,
    corePath?: string,
    selection?: RulesetSelection,
    /**
     * GT-688 — facts the CALLER declared about the repository that are not on
     * its disk. `topologies` is the confirmed composition, unioned with
     * `evolith.yaml` and never substituted for it; `facts` is the projected
     * `EvaluationFacts` document, forwarded to the engine so `input.context`
     * exists in the OPA input the corpus policies actually see.
     */
    declared?: {
      readonly topologies?: readonly string[];
      readonly facts?: EvaluationFacts;
    },
  ): Promise<ValidationResult> {
    const issues: ValidationIssue[] = [];
    // GT-569: the verdict reports its own denominator. `rulesChecked` keeps
    // meaning "actually evaluated"; the rest of the corpus is no longer
    // invisible — it is counted, named, and (for MUST rules) surfaced as a
    // WARNING issue by `toValidationIssues`.
    let coverage: RuleCoverage = emptyRuleCoverage();
    // GT-571: rules the corpus contains but that do not address this repository.
    // Deliberately NOT folded into `coverage` — see RuleApplicabilitySummary.
    let notApplicable: NotApplicableRule[] = [];
    // ADR-0131 — rules of this native run decided by OPA from supplied facts.
    let opaDecidedRuleIds: string[] = [];
    // GT-661 — the scope of this verdict, reported rather than left implicit.
    // Seeded as `core-default` so a run that dies before the engine returns
    // still says which scope it was attempting, instead of omitting the field
    // and letting a reader assume the caller had asked for something.
    let selectionReport: SelectionReport = {
      source: 'core-default', requested: [], matched: [], unmatched: [],
      rulesSelected: 0, corpusTotal: 0,
    };
    // GT-678 — seeded EMPTY, never absent: a run that dies before the engine
    // returns still states that no override changed it.
    let overridesReport: OverridesReport = emptyOverridesReport();

    const resolvedCorePath = corePath || this.findCorePath(satellitePath);
    const evolithYamlPath = path.join(satellitePath, 'evolith.yaml');

    let coreRefVersion: string | null = null;
    let coreRefPath: string | null = null;
    let overridesInput: RuleOverridesInput | undefined;

    if (await this.fs.exists(evolithYamlPath)) {
      const evolithYaml = await this.loadEvolithYaml(evolithYamlPath);
      // C-01: canonical `spec.coreRef` first, legacy top-level `coreRef` second.
      const coreRef = readCoreRef(evolithYaml);
      coreRefVersion = coreRef.version ?? null;
      coreRefPath = coreRef.path ?? null;
      // GT-678 — the satellite's per-rule delta. Read and schema-checked HERE,
      // outside the engine's try/catch on purpose: a document that is named
      // and cannot be honoured (missing, malformed, off-schema) must abort the
      // run as `RuleOverridesInvalidError`, which the surfaces map to
      // SCHEMA_INVALID. Letting it fall into the catch below would log a
      // warning and evaluate WITHOUT the tenant's configuration — an
      // unchanged run that looks configured, the precise defect of this row.
      const overridesRef = readRuleOverridesRef(evolithYaml);
      if (overridesRef) {
        overridesInput = await this.overridesLoader.load(satellitePath, overridesRef, resolvedCorePath);
      }
    } else {
      issues.push({
        ruleId: 'GOV-000',
        severity: 'MUST',
        category: 'governance',
        title: 'Missing evolith.yaml',
        description: 'Every satellite repository must have an evolith.yaml file at the root.',
        blocking: true,
      });
    }

    // GT-688 — the applicability context is resolved BEFORE the try/catch that
    // guards the engine, because two different things depend on it and only one
    // of them may fail open. The FILTER may fail open (a broken index must never
    // hide a rule, GT-571). The REFUSAL below may not: it is a statement about
    // what the caller declared, and the caller's own declaration is never
    // unreadable.
    const applicabilityContext = await this.resolveDeclaredContext(
      satellitePath,
      resolvedCorePath,
      declared,
    );
    const conflictIssue = this.compositionConflictIssue(applicabilityContext?.declaredTopologies);
    if (conflictIssue) issues.push(conflictIssue);

    try {
      const filter = await this.buildApplicabilityFilter(applicabilityContext, resolvedCorePath);
      const { results: engineResults, notApplicable: excluded, selection: applied, overrides: softened } =
        await this.engine.discoverAndEvaluate(
          satellitePath,
          resolvedCorePath,
          filter,
          selection,
          declared?.facts,
          overridesInput,
        );
      notApplicable = excluded;
      overridesReport = softened;
      issues.push(...this.overrideIssues(softened));

      // GT-661 — `applied` is present ONLY when the caller restricted the run
      // (see `discoverAndEvaluate`), so its absence is exactly the
      // `core-default` case and needs no separate flag.
      selectionReport = applied
        ? {
            source: 'caller',
            requested: [...applied.matched, ...applied.unmatched],
            matched: [...applied.matched],
            unmatched: [...applied.unmatched],
            rulesSelected: applied.selected.length,
            corpusTotal: applied.corpusTotal,
          }
        : {
            source: 'core-default',
            requested: [], matched: [], unmatched: [],
            rulesSelected: engineResults.length + excluded.length,
            corpusTotal: engineResults.length + excluded.length,
          };

      // GT-659 — a ref that matched NOTHING is a caller asking for a ruleset this
      // Core does not have, and the one answer it must never receive is a clean
      // report. Zero rules evaluated with zero violations is indistinguishable
      // from a passing satellite, which is exactly the shape of false assurance
      // this validator already refuses elsewhere (GT-474, the empty corpus).
      if (applied?.unmatched.length) {
        issues.push({
          ruleId: 'SEL-01',
          severity: 'MUST',
          category: 'ruleset-selection',
          title: 'Requested ruleset not found in this Core',
          description:
            `${applied.unmatched.length} requested ruleset ref(s) matched no rule in the corpus: ` +
            `${applied.unmatched.join(', ')}. Nothing was evaluated against them, so this report says ` +
            'nothing about them. The available refs are published by the reference catalogue.',
          blocking: true,
        });
      }
      coverage = summarizeRuleCoverage(engineResults);
      opaDecidedRuleIds = engineResults.filter((r) => r.decidedBy === 'opa').map((r) => r.rule.id);
      issues.push(...this.engine.toValidationIssues(engineResults));
      const applicabilityIssue = this.applicabilityAdvisory(notApplicable);
      if (applicabilityIssue) issues.push(applicabilityIssue);
      const thresholdIssue = this.coverageThresholdIssue(coverage);
      if (thresholdIssue) issues.push(thresholdIssue);
      issues.push(...this.corpusLoadIssues());
      const engineIssue = this.engineCoverageAdvisory(coverage);
      if (engineIssue) issues.push(engineIssue);
    } catch (err: unknown) {
      // GT-474: an unresolvable/empty ruleset corpus must never be downgraded to
      // a warning here — that is exactly how `validate` came to report
      // `rulesChecked: 0` with a reassuring status. Let it abort the run.
      if (err instanceof RulesetsNotFoundError) throw err;
      this.logger.warn(`Rule engine error: ${err instanceof Error ? err.message : String(err)}`);
    }

    const status = issues.some(i => i.blocking) ? 'failed' : issues.length > 0 ? 'warning' : 'passed';

    return {
      status,
      rulesChecked: coverage.rulesChecked,
      rulesSkipped: coverage.rulesSkipped,
      rulesErrored: coverage.rulesErrored,
      rulesTotal: coverage.rulesTotal,
      skippedRuleIds: coverage.skippedRuleIds,
      erroredRuleIds: coverage.erroredRuleIds,
      rulesNotApplicable: notApplicable.length,
      notApplicableRuleIds: notApplicable.map(n => n.rule.id),
      corpusTotal: coverage.rulesTotal + notApplicable.length,
      // GT-595 — the classification behind `rulesSkipped`, so a reader can tell
      // coverage debt from rules that nothing will ever run.
      rulesNonExecutable: coverage.rulesNonExecutable,
      nonExecutableRuleIds: coverage.nonExecutableRuleIds,
      rulesExecutable: coverage.rulesExecutable,
      blockingNonExecutableRuleIds: coverage.blockingNonExecutableRuleIds,
      // GT-595 AC2 — every blocking rule that did not run. Non-empty ⇒ the
      // engine emitted one `blocking: true` issue per id, so `status` is
      // 'failed' above; the ids are published so the offenders are enumerable
      // without parsing issue text.
      blockingSkippedRuleIds: coverage.blockingSkippedRuleIds,
      perRuleset: coverage.perRuleset,
      skippedByEvaluability: coverage.skippedByEvaluability,
      // #628 — WHICH engine produced these numbers. Two engines ship and they do
      // not cover the same ground, so a coverage figure without an engine beside
      // it is not readable.
      engine: this.engineType,
      // ADR-0131 — which of these verdicts the OPA engine produced inside a native run.
      ...(opaDecidedRuleIds.length ? { opaDecidedRuleIds } : {}),
      // GT-661 — WHY this scope, not just how much of it.
      selection: selectionReport,
      // GT-678 — WHICH rules were softened inside it, and which softenings were refused.
      overrides: overridesReport,
      issues,
      coreRef: { version: coreRefVersion, path: coreRefPath },
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * GT-688 — the UNION of what the repository declares on disk and what the
   * caller declared inline, resolved once per run.
   *
   * Separated from {@link buildApplicabilityFilter} so the refusal in
   * {@link compositionConflictIssue} does not depend on `applyRuleApplicability`
   * or on the index loading: a host that opted out of applicability filtering
   * has opted out of NARROWING the corpus, not out of being told that the
   * composition it sent is self-contradictory.
   *
   * Returns `undefined` only when the declaration itself could not be read, in
   * which case the run proceeds unfiltered (fail-open, GT-571).
   */
  private async resolveDeclaredContext(
    satellitePath: string,
    corePath: string,
    declared?: { readonly topologies?: readonly string[] },
  ): Promise<ApplicabilityContext | undefined> {
    try {
      return await resolveApplicabilityContext(
        { fs: this.fs, configParser: this.configParser },
        satellitePath,
        corePath,
        path.sep,
        { declaredTopologies: declared?.topologies },
      );
    } catch (err: unknown) {
      this.logger.warn(
        `Declared applicability context could not be resolved: ` +
        `${err instanceof Error ? err.message : String(err)}`,
      );
      return undefined;
    }
  }

  /**
   * GT-678 — a refused softening is a finding, not a log line.
   *
   * `OVR-BLOCKING-REMOVED` (and its severity twin `OVR-UNAPPROVED-DOWNGRADE`)
   * are BLOCKING: the tenant asked for a blocking criterion to go away without
   * the approval and expiry that make it a waiver, and the one answer that run
   * must never produce is a green built on the Core values it silently kept.
   * The rule itself is still evaluated at those values — nothing was loosened —
   * so failing the run is the only way the refusal reaches an exit code. Same
   * construction as `SEL-01` (GT-659) for a ref that matched nothing.
   *
   * Every other code (expired, unknown rule, not selected, no-op, invalid
   * severity) describes an override that changed NOTHING, leaving the run at
   * least as strict as the corpus: one non-blocking advisory names them all,
   * so a typo in a rule id is still visible without pretending it loosened a
   * gate.
   */
  private overrideIssues(report: OverridesReport): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    const fatal = report.rejected.filter(r => FATAL_OVERRIDE_CODES.has(r.code));
    const advisory = report.rejected.filter(r => !FATAL_OVERRIDE_CODES.has(r.code));

    const byCode = new Map<OverrideIssue['code'], OverrideIssue[]>();
    for (const r of fatal) byCode.set(r.code, [...(byCode.get(r.code) ?? []), r]);
    for (const [code, rs] of byCode) {
      issues.push({
        ruleId: code,
        severity: 'MUST',
        category: 'rule-overrides',
        title:
          code === 'OVR-BLOCKING-REMOVED'
            ? `${rs.length} override(s) would remove a blocking criterion without approver and expiry`
            : `${rs.length} override(s) lower a blocking rule's severity without an approver`,
        description:
          rs.map(r => `${r.ruleId} (${r.source}): ${r.message}`).join(' ') +
          ' The Core values were kept and evaluated; this run fails so the refusal cannot pass as a clean verdict.',
        blocking: true,
      });
    }

    if (advisory.length > 0) {
      issues.push({
        ruleId: 'OVR-IGNORED',
        severity: 'SHOULD',
        category: 'rule-overrides',
        title: `${advisory.length} override(s) changed nothing and were ignored`,
        description:
          advisory.map(r => `[${r.code}] ${r.ruleId} (${r.source}): ${r.message}`).join(' ') +
          ' None of them loosened a rule; the run is at least as strict as the corpus.',
        blocking: false,
      });
    }

    return issues;
  }

  /**
   * GT-688 — REFUSED, never unioned.
   *
   * A composition that confirms two progressive-axis topologies asks one
   * repository to be a single deployment unit AND a set of independently
   * deployed services. `notApplicableReason` would happily OR the two and put
   * both blocking corpora in scope, which reads as "stricter" and is in fact
   * incoherent — no repository can satisfy it, so the verdict stops carrying
   * information.
   *
   * Emitted from the validator, i.e. from the path EVERY caller traverses,
   * because the same refusal expressed in the `topology` kind evaluator is
   * bypassed by `evaluate`'s `kinds: ['gate','compliance']`.
   */
  private compositionConflictIssue(
    declaredTopologies: readonly string[] | undefined,
  ): ValidationIssue | undefined {
    const progressive = progressiveAxisConflict(declaredTopologies ?? []);
    if (progressive.length < 2) return undefined;
    return {
      ruleId: 'TOPOLOGY_COMPOSITION_CONFLICT',
      severity: 'MUST',
      category: 'topology',
      title: 'Contradictory topology composition',
      description:
        `The confirmed composition names ${progressive.length} progressive-axis topologies ` +
        `(${progressive.join(', ')}). At most ONE is admissible: they are mutually exclusive on a ` +
        'single repository (a single deployment unit versus independently deployed services), and ' +
        'their blocking rule corpora contradict each other. Nothing was narrowed away — the run is ' +
        'refused instead, because a verdict produced under an unsatisfiable premise says nothing.',
      blocking: true,
    };
  }

  /**
   * GT-571 — build the corpus pre-filter for this run, or `undefined` when the
   * host opted out via `applyRuleApplicability: false`.
   *
   * Fail-open: if the applicability facts cannot be read the run proceeds with
   * NO filter, i.e. exactly the pre-GT-571 behaviour. A broken index must never
   * be able to hide a rule.
   */
  private async buildApplicabilityFilter(
    context: ApplicabilityContext | undefined,
    corePath: string,
  ): Promise<RuleApplicabilityFilter | undefined> {
    if (!this.applyRuleApplicability || !context) return undefined;
    try {
      const index = await RuleApplicabilityIndex.load(this.fs, corePath, path.sep);
      return { index, context };
    } catch (err: unknown) {
      this.logger.warn(
        `Rule applicability could not be resolved; evaluating the full corpus: ` +
        `${err instanceof Error ? err.message : String(err)}`,
      );
      return undefined;
    }
  }

  /**
   * GT-571 — an exclusion must be visible, not silent.
   *
   * Non-blocking by construction: it reports rules that were never candidates,
   * which is information, not a violation. It is what stops "0 blocking
   * findings" from meaning "we quietly stopped looking".
   */
  /**
   * #575 -- the corpus loader reads every `*.rules.json` and some of them become
   * no rules at all. Until now the only trace was a log line, which does not
   * survive `--format json` and never reaches an exit code, so a document could
   * vanish out of every denominator the report published. That is the failure
   * this project exists to stop, occurring in its own loader.
   *
   * Two outcomes, deliberately weighted differently:
   *
   * - `classified` -- the document declares a known non-ruleset schema and
   *   satisfies it. It contributes no rules BY DESIGN (a single rule definition
   *   enforced by its paired Rego policy and CI guard, the advisory topology
   *   catalogue, an SDLC phase-gate document). Reported, NOT blocking: it is a
   *   fact about the corpus, not a violation.
   * - `rejected` -- the document claims to be a ruleset, or declares nothing,
   *   and failed the ruleset schema. Blocking. A file that says it carries rules
   *   and carries none is indistinguishable, in every downstream number, from a
   *   file that was never there.
   *
   * An implementation that cannot describe its load returns nothing here, and
   * behaviour is exactly as before.
   */
  private corpusLoadIssues(): ValidationIssue[] {
    const outcomes = this.rulesetRepo.describeLastLoad?.() ?? [];
    if (outcomes.length === 0) return [];

    const issues: ValidationIssue[] = [];
    const classified = outcomes.filter(o => o.outcome === 'classified');
    const rejected = outcomes.filter(o => o.outcome === 'rejected');

    if (classified.length > 0) {
      issues.push({
        ruleId: 'GOV-CORPUS-NOT-A-RULESET',
        severity: 'COULD',
        category: 'governance',
        title: `${classified.length} corpus file(s) declare a non-ruleset schema and contribute no rules`,
        description:
          `${classified.length} \`*.rules.json\` file(s) were read and produced no rules because they are ` +
          'a different kind of document, each satisfying the schema it declares: ' +
          classified.map(c => `\`${c.file}\` (${c.detail})`).join('; ') +
          '. They are counted here rather than in `rulesTotal`, because they were never rules. ' +
          'Enforcement for these lives in their paired Rego policies and CI guards, not in the rule engine.',
        blocking: false,
      });
    }

    if (rejected.length > 0) {
      issues.push({
        ruleId: 'GOV-CORPUS-REJECTED',
        severity: 'MUST',
        category: 'governance',
        title: `${rejected.length} corpus file(s) were rejected at load and evaluated nothing`,
        description:
          `${rejected.length} \`*.rules.json\` file(s) failed the standard ruleset schema and were dropped: ` +
          rejected.map(r => `\`${r.file}\` — ${r.detail}`).join('; ') +
          '. Every rule they carry is in no denominator: not checked, not skipped, not errored. ' +
          'Fix the file, or give it a `$schema` that declares what it actually is.',
        blocking: true,
      });
    }

    return issues;
  }

  /**
   * #628 / GT-716 AC5 -- the row that tells the reader whom the missing coverage
   * belongs to. Both totals were always honest and every skip was published; what
   * was missing was the sentence saying that a skip is the ENGINE's reach, not the
   * repository's failure -- and, since GT-716, WHY each skip happened, because "no
   * handler" was true of 14 rules and was being said of 240.
   *
   * It fires on either engine, and only when skips outnumber checks: that is the
   * shape a reader misreads, and a row on every run is noise that teaches people
   * to skim past it. What it states is this run's own coverage, in the terms the
   * known-limitations page uses (`skippedByEvaluability`), so the report and the
   * page say the same thing about the same engine. It cannot know what the other
   * engine would have decided; it says where that is measured.
   *
   * Non-blocking. The engines are ALLOWED to differ on coverage --
   * `68-validate-engine-verdict-parity.mjs` holds them to agreement on facts, and
   * `73-validate-engine-coverage-parity.mjs` registers every rule only one of them
   * decides -- so this reports a fact about the run, it does not fail it.
   */
  private engineCoverageAdvisory(coverage: RuleCoverage): ValidationIssue | undefined {
    if (coverage.rulesSkipped <= coverage.rulesChecked) return undefined;
    if (coverage.rulesTotal <= 0) return undefined;

    const opa = this.engineType === 'opa';
    const engine = opa ? 'OPA' : 'native';
    const share = Math.round((coverage.rulesSkipped / coverage.rulesTotal) * 100);
    const split = describeSkipSplit(coverage.skippedByEvaluability, opa);

    return {
      ruleId: 'GOV-ENGINE-COVERAGE',
      severity: 'COULD',
      category: 'governance',
      title:
        `The ${engine} engine skipped more rules than it checked ` +
        `(${coverage.rulesSkipped} of ${coverage.rulesTotal}) — this is the engine, not your repository`,
      description:
        (opa
          ? 'This run used the compiled Rego bundle (`--engine opa`). '
          : 'This run used the native evaluator, the default when no `--engine` is given. ') +
        `It decided ${coverage.rulesChecked} of the ${coverage.rulesTotal} rules in scope and skipped ` +
        `${coverage.rulesSkipped} (${share}%)${split}` +
        'The other engine decides a DIFFERENT part of the same corpus: every rule only one engine decides ' +
        'is registered per rule by CI (`73-validate-engine-coverage-parity.mjs`), and the two are held to ' +
        'agreement on the verdicts they both reach, not to equal reach. The measured coverage of each engine, ' +
        'on this repository and on a fresh satellite, is on the known-limitations page.',
      blocking: false,
    };
  }

  private applicabilityAdvisory(notApplicable: readonly NotApplicableRule[]): ValidationIssue | undefined {
    if (notApplicable.length === 0) return undefined;

    const byReason = new Map<string, string[]>();
    for (const n of notApplicable) {
      const bucket = byReason.get(n.reason) ?? [];
      bucket.push(n.rule.id);
      byReason.set(n.reason, bucket);
    }

    const parts = [...byReason.entries()].map(
      ([reason, ids]) =>
        `${ids.length} ${describeNotApplicable(reason as NotApplicableRule['reason'])} ` +
        `(e.g. ${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ', …' : ''})`,
    );

    return {
      ruleId: 'GOV-RULE-NOT-APPLICABLE',
      severity: 'COULD',
      category: 'governance',
      title: `${notApplicable.length} corpus rules do not apply to this repository`,
      description:
        `${notApplicable.length} of the corpus rules were excluded BEFORE evaluation: ` +
        `${parts.join('; ')}. They are not counted as checked, skipped or errored — ` +
        'they were never candidates. Declare a topology in `spec.design.topology.confirmed` ' +
        'and advance `spec.sdlc.currentPhase` in evolith.yaml to bring the corresponding ' +
        'rules into scope.',
      blocking: false,
    };
  }

  /**
   * GT-569 (AC3): a run whose unevaluated fraction exceeds the configured floor
   * must FAIL rather than sign off on a corpus that mostly did not execute.
   * Opt-in — with no `maxSkippedFraction` configured this returns `undefined`
   * and behaviour is identical to pre-GT-569.
   */
  private coverageThresholdIssue(coverage: RuleCoverage): ValidationIssue | undefined {
    const threshold = this.maxSkippedFraction;
    if (threshold === undefined || coverage.rulesTotal === 0) return undefined;

    // GT-595: measure against the EXECUTABLE corpus. Charging the gate for 129
    // rules that carry no check made the floor unreachable by any amount of
    // engineering, which is the fastest way to get a threshold switched off.
    // Non-executable rules are still named, in the description and in
    // `GOV-RULE-NON-EXECUTABLE`, so the exclusion is auditable rather than
    // convenient.
    const nonExecutable = coverage.rulesNonExecutable ?? 0;
    const denominator = coverage.rulesExecutable ?? coverage.rulesTotal;
    if (denominator === 0) return undefined;

    const unevaluated = coverage.rulesSkipped - nonExecutable + coverage.rulesErrored;
    const fraction = unevaluated / denominator;
    if (fraction <= threshold) return undefined;

    const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
    const exclusion =
      nonExecutable > 0
        ? ` ${nonExecutable} further rules are excluded from the denominator as non-executable ` +
          '(documentation-only or declaring no check at all); see GOV-RULE-NON-EXECUTABLE.'
        : '';

    return {
      ruleId: 'GOV-COVERAGE-THRESHOLD',
      severity: 'MUST',
      category: 'governance',
      title: 'Rule coverage below the configured floor',
      description:
        `${unevaluated} of ${denominator} executable rules were not evaluated ` +
        `(${coverage.rulesSkipped - nonExecutable} skipped, ${coverage.rulesErrored} errored) — ${pct(fraction)}, ` +
        `above the configured maximum of ${pct(threshold)}. Only ${coverage.rulesChecked} rules actually ran, ` +
        `so this verdict does not cover the declared corpus (${coverage.rulesTotal} rules).${exclusion}`,
      blocking: true,
    };
  }

  async loadRulesetById(corePath: string, rulesetId: string): Promise<ValidationIssue[]> {
    return loadRulesetById(this.fs, this.logger, corePath, rulesetId);
  }

  /**
   * GT-660 — publish what this Core can evaluate, so a caller can configure.
   *
   * Delegates to the engine, which loads through the same `loadAllRulesets` a
   * validation run uses. Exposed on the service because that is what every
   * surface already holds: adding a second construction path for the engine
   * would be a second answer to «what does this Core carry», and two answers to
   * that question is the defect this method exists to remove.
   *
   * It evaluates nothing and decides nothing. The Core PROPOSES.
   */
  async catalog(corePath?: string): Promise<RulesetCatalog> {
    // No satellite is involved in a catalogue read — there is nothing to
    // evaluate — so an absent path falls back to the caller's cwd exactly as
    // `findCorePath` would from a satellite root. A surface that knows better
    // (the CLI's rulesets resolver, the API's configured root) passes it in.
    return this.engine.discoverCatalog(corePath || this.findCorePath(process.cwd()));
  }

  async validateArchitecture(
    satellitePath: string,
    corePath?: string,
    options?: { level?: string; topologies?: string[] },
  ): Promise<ArchitectureValidationResult> {
    const resolvedCorePath = corePath || this.findCorePath(satellitePath);
    return runArchitectureValidation(
      { fs: this.fs, engine: this.engine, topologyCatalog: this.topologyCatalog },
      satellitePath,
      resolvedCorePath,
      options,
    );
  }

  private async loadEvolithYaml(filePath: string): Promise<EvolithYaml> {
    const content = await this.fs.readFile(filePath);
    return this.configParser.parse(content) as EvolithYaml;
  }

  /**
   * GT-705 — no name-shaped fallback, and content-qualified.
   *
   * This ended `return path.join(satellitePath, '..', 'evolith')` — a sibling directory
   * named after the vendor's own monorepo. Measured on the published MCP server:
   * 50 tools announced, RULESET_NOT_FOUND on every corpus-dependent one, because
   * nobody looked where the corpus lives. The walk also qualified by EXISTENCE,
   * which is GT-566's defect: `rulesets/agents` shares the name and holds no rules.
   *
   * Returning the satellite itself when nothing is found is deliberate: the
   * repository then reports "no corpus under <a real path>" instead of naming a
   * directory that never existed.
   */
  private findCorePath(satellitePath: string): string {
    return findCoreFromSatellite(satellitePath, { existsSync: (p) => this.fs.existsSync(p) }, path.sep) ?? satellitePath;
  }
}
