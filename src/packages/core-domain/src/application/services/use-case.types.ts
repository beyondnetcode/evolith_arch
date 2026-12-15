import type { PhasePersistenceResult } from './phase-manifest-writer';
// Input/result contracts for the application use cases.
//
// These live in their own module rather than in `services/index.ts` because that
// barrel re-exports the use cases themselves: a use case importing its own input
// type from the barrel closed a runtime import cycle
// (services/index → initialize-project.use-case → services/index). The barrel
// still re-exports everything here, so the public entry point is unchanged.
//
// GateResult unified onto the canonical domain value object (W-Contracts).
import type { GateResult } from '../../domain/entities';

export interface InitProjectInput {
  name: string;
  runtime: string;
  monorepo: string;
  architecture: string;
  database: string;
  apiProtocol: string;
  ciCd: string;
  observability: string;
  features: string[];
  agents: string[];
  /**
   * C-03 — languages the satellite documents in (`en`, `es`). Default both:
   * bilingual `X.md` + `X.es.md` pairs. A single language writes only `X.md`
   * in that language, with no pair, no navigation line and no section in the
   * other language, and is recorded as `documentation.languages`.
   */
  languages?: Array<'en' | 'es'>;
}

export interface InitProjectResult {
  success: boolean;
  /** Files this run created (relative, prefixed with the project name). */
  artifacts: string[];
  /** Existing files that received an additive change (README section, package.json keys). */
  merged?: string[];
  /** Existing files left untouched. */
  preserved?: string[];
  warnings: string[];
  errors: string[];
}

export interface PhaseTransitionResult {
  success: boolean;
  from: string;
  to: string;
  gateResults: GateResult[];
  executedTools: string[];
  warnings: string[];
  errors: string[];
  /**
   * #877 — what happened to `evolith.yaml`'s lifecycle phase. Present only when
   * the caller asked for persistence and every required gate passed.
   */
  phasePersistence?: PhasePersistenceResult;
}
