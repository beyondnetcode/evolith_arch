import { Command, Option } from 'nest-commander';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { EvaluationFacts } from '@beyondnet/evolith-core-domain/domain/satellite-manifest';
import {
  createErrorEnvelope,
  createSuccessEnvelope,
  elapsedMsSince,
  OUTPUT_ENVELOPE_SCHEMA_VERSION,
  type ErrorCode,
} from '@beyondnet/evolith-core-domain/domain/gate-evidence';
import { BaseEvolithCommand } from '../../infrastructure/cli/base-command';
import { exitCodeForErrorCode, setExitCode } from '../../infrastructure/cli/exit-codes';
import { PromptService } from '../../infrastructure/prompts/prompt.service';
import { parseFactsDocument } from '../validate/facts-file';
import { GitHubForgeClient, type ForgeClient } from './forge-client';
import {
  collectCoverageFacts,
  CoverageReportError,
  parseCoverageReport,
  parseLayerSpec,
  type CollectedCoverageFacts,
  type CoverageFormat,
  type LayerSpec,
} from './coverage-facts';
import { collectForgeFacts, type CollectedForgeFacts } from './forge-facts';
import { readWorkflowCiFacts } from './workflow-facts';

interface FactsOptions {
  forge?: string;
  satellite?: string;
  repo?: string;
  window?: number;
  output?: string;
  format?: string;
  coverage?: string;
  layer?: string[];
}

interface ResolvedInput {
  satellitePath: string;
  forge?: { repo: string; token: string; window: number };
  coverage?: { file: string; layers: LayerSpec[] };
}

type MeasuredCoverage = CollectedCoverageFacts & { file: string; format: CoverageFormat };

interface FactsReport {
  forge?: string;
  repository?: string;
  window?: CollectedForgeFacts['window'];
  coverage?: { report: string; format: CoverageFormat } & CollectedCoverageFacts['summary'];
  facts: EvaluationFacts;
  omitted: Array<{ facet: string; reason: string }>;
  output?: string;
}

const SUPPORTED_FORGES = ['github'] as const;

/** `owner/name` from an `origin` remote on github.com (https or ssh). */
export function repositoryFromRemote(url: string): string | null {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

class FactsInputError extends Error {}
class FactsReadError extends Error {}

/**
 * ADR-0132 — `evolith facts --forge github`: collect the facts a forge can
 * establish about a satellite, outside the Core, as an `EvaluationFacts`
 * document for `validate --facts`. ADR-0133 — `--coverage <report>` adds the
 * coverage facets the satellite's own test run measured, per declared layer.
 *
 * Collection and evaluation stay two steps on purpose: the document can be
 * read, diffed and archived before any verdict rests on it.
 */
@Command({
  name: 'facts',
  description:
    'Collect the facts a forge can establish about a satellite (branch protection, reviews, branches, releases, CI workflows; ADR-0132) ' +
    'and the coverage its own test report measured per declared layer (ADR-0133), as an EvaluationFacts document for `validate --facts`. ' +
    'Unestablished facets are omitted, never guessed.',
})
export class FactsCommand extends BaseEvolithCommand {
  /** Seam for specs: a fake forge instead of the network. */
  forgeFactory: (repo: string, token: string) => ForgeClient = (repo, token) =>
    new GitHubForgeClient(repo, token, { apiUrl: process.env.GITHUB_API_URL });

  constructor(promptService?: PromptService) {
    super('FactsCommand', promptService);
  }

  async executeCommand(_params: string[], options?: FactsOptions): Promise<void> {
    const json = options?.format === 'json';
    const startedAt = Date.now();
    const meta = {
      command: 'evolith facts',
      executedAt: new Date().toISOString(),
      correlationId: randomUUID(),
      schemaVersion: OUTPUT_ENVELOPE_SCHEMA_VERSION,
    };
    const fail = (code: ErrorCode, message: string): void => {
      if (json) console.log(JSON.stringify(createErrorEnvelope(code, message, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      else this.promptService.showError(message);
      setExitCode(exitCodeForErrorCode(code));
    };

    let input: ResolvedInput;
    try {
      input = this.resolveInput(options);
    } catch (err) {
      fail('VALIDATION_FAILED', (err as Error).message);
      return;
    }

    let forge: CollectedForgeFacts | undefined;
    let coverage: MeasuredCoverage | undefined;
    try {
      if (input.forge) forge = await this.collectForge(input.forge, options?.forge);
      if (input.coverage) coverage = this.measureCoverage(input.coverage, input.satellitePath);
    } catch (err) {
      fail(err instanceof CoverageReportError ? 'VALIDATION_FAILED' : 'IO_ERROR', (err as Error).message);
      return;
    }

    const facts = this.toDocument({ forge, coverage, satellitePath: input.satellitePath });
    if (options?.output) fs.writeFileSync(options.output, `${JSON.stringify(facts, null, 2)}\n`);
    const report = this.buildReport({ forge, coverage, facts }, input, options);
    if (json) {
      console.log(JSON.stringify(createSuccessEnvelope(report, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      return;
    }
    this.showReport(report);
    if (!options?.output) console.log(JSON.stringify(facts, null, 2));
  }

  private buildReport(
    parts: { forge?: CollectedForgeFacts; coverage?: MeasuredCoverage; facts: EvaluationFacts },
    input: ResolvedInput,
    options?: FactsOptions,
  ): FactsReport {
    const { forge, coverage, facts } = parts;
    return {
      ...(forge ? { forge: options?.forge, repository: input.forge?.repo, window: forge.window } : {}),
      ...(coverage ? { coverage: { report: coverage.file, format: coverage.format, ...coverage.summary } } : {}),
      facts,
      omitted: [...(forge?.omitted ?? []), ...(coverage?.omitted ?? [])],
      ...(options?.output ? { output: options.output } : {}),
    };
  }

  private async collectForge(forge: NonNullable<ResolvedInput['forge']>, name?: string): Promise<CollectedForgeFacts> {
    try {
      return await collectForgeFacts(this.forgeFactory(forge.repo, forge.token), forge.window);
    } catch (err) {
      throw new FactsReadError(`--forge ${name}: cannot read ${forge.repo} (${(err as Error).message})`);
    }
  }

  private measureCoverage(coverage: NonNullable<ResolvedInput['coverage']>, satellitePath: string): MeasuredCoverage {
    let text: string;
    try {
      text = fs.readFileSync(coverage.file, 'utf8');
    } catch (err) {
      throw new FactsReadError(`--coverage ${coverage.file}: cannot read the report (${(err as NodeJS.ErrnoException).code ?? (err as Error).message})`);
    }
    const { format, files } = parseCoverageReport(text);
    return { file: coverage.file, format, ...collectCoverageFacts(files, coverage.layers, satellitePath) };
  }

  private resolveInput(options?: FactsOptions): ResolvedInput {
    if (!options?.forge && !options?.coverage) {
      throw new FactsInputError(`--forge (${SUPPORTED_FORGES.join(', ')}) or --coverage <report> is required`);
    }
    const satellitePath = path.resolve(options.satellite ?? process.cwd());
    const layers = this.resolveLayers(options);
    return {
      satellitePath,
      ...(options.forge ? { forge: this.resolveForge(options, satellitePath) } : {}),
      ...(options.coverage ? { coverage: { file: path.resolve(options.coverage), layers } } : {}),
    };
  }

  private resolveLayers(options: FactsOptions): LayerSpec[] {
    if (options.layer?.length && !options.coverage) throw new FactsInputError('--layer applies to a --coverage report');
    try {
      return (options.layer ?? []).map(parseLayerSpec);
    } catch (err) {
      throw new FactsInputError((err as Error).message);
    }
  }

  private resolveForge(options: FactsOptions, satellitePath: string): NonNullable<ResolvedInput['forge']> {
    const forge = options.forge as string;
    if (!(SUPPORTED_FORGES as readonly string[]).includes(forge)) {
      throw new FactsInputError(`--forge ${forge} has no adapter yet; supported: ${SUPPORTED_FORGES.join(', ')}`);
    }
    const window = options.window ?? 30;
    if (!Number.isInteger(window) || window < 1 || window > 100) throw new FactsInputError('--window must be an integer from 1 to 100');
    const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
    if (!token) throw new FactsInputError('--forge github needs a read token in GH_TOKEN or GITHUB_TOKEN');
    const repo = options.repo ?? process.env.GITHUB_REPOSITORY ?? this.repositoryFromGit(satellitePath);
    if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
      throw new FactsInputError('cannot tell which repository to read: pass --repo owner/name');
    }
    return { repo, token, window };
  }

  private repositoryFromGit(satellitePath: string): string | null {
    try {
      const url = execFileSync('git', ['-C', satellitePath, 'remote', 'get-url', 'origin'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return repositoryFromRemote(url);
    } catch {
      return null;
    }
  }

  /** The document `validate --facts` reads, checked by the same parser. */
  private toDocument(parts: { forge?: CollectedForgeFacts; coverage?: MeasuredCoverage; satellitePath: string }): EvaluationFacts {
    const satellite: Record<string, unknown> = {};
    if (parts.forge) {
      satellite.ci = { ...readWorkflowCiFacts(parts.satellitePath), ...parts.forge.ci };
      if (Object.keys(parts.forge.git).length) satellite.git = parts.forge.git;
    }
    if (parts.coverage && Object.keys(parts.coverage.testing).length) satellite.testing = parts.coverage.testing;
    return parseFactsDocument(JSON.stringify({ satellite }), 'evolith facts');
  }

  private showReport(report: FactsReport): void {
    this.promptService.showIntro(`Evolith facts — ${report.repository ?? report.coverage?.report ?? ''}`);
    const w = report.window;
    if (w) this.promptService.showInfo(`Window: ${w.pulls} merged pull request(s), ${w.commits} commit(s) on ${w.branch}, ${w.releases} release(s)`);
    const c = report.coverage;
    if (c) this.promptService.showInfo(`Coverage: ${c.format} report, ${c.files} file(s), ${c.percent ?? '—'}% of lines`);
    for (const [group, values] of Object.entries(report.facts.satellite ?? {})) {
      for (const [facet, value] of Object.entries(values as Record<string, unknown>)) {
        this.promptService.showInfo(`  ${group}.${facet}: ${String(value)}`);
      }
    }
    for (const o of report.omitted) this.promptService.showWarning(`  ${o.facet}: omitted — ${o.reason}`);
    if (report.output) this.promptService.showSuccess(`Written to ${report.output}`);
  }

  @Option({ flags: '--forge <name>', description: 'The forge to read: github' })
  parseForge(val: string): string {
    return val;
  }

  @Option({ flags: '-s, --satellite <path>', description: 'Satellite root, for its CI workflows and git remote (default: current directory)' })
  parseSatellite(val: string): string {
    return val;
  }

  @Option({ flags: '--repo <owner/name>', description: 'Repository on the forge (default: GITHUB_REPOSITORY, then the origin remote)' })
  parseRepo(val: string): string {
    return val;
  }

  @Option({ flags: '--window <n>', description: 'How many recent merged pull requests and commits to judge (1-100, default 30)' })
  parseWindow(val: string): number {
    return Number(val);
  }

  @Option({ flags: '-o, --output <file>', description: 'Write the EvaluationFacts document to this file' })
  parseOutput(val: string): string {
    return val;
  }

  @Option({
    flags: '--coverage <report>',
    description: 'A coverage report from the satellite test run: lcov, Istanbul coverage-summary.json or Cobertura XML (ADR-0133)',
  })
  parseCoverage(val: string): string {
    return val;
  }

  @Option({
    flags: '--layer <layer=glob>',
    description: 'Which report files are domain, application, infrastructure or api code, e.g. domain=src/domain/** (repeatable)',
  })
  parseLayer(val: string, previous: string[] = []): string[] {
    return [...previous, val];
  }

  @Option({ flags: '--format <format>', description: 'Output format: text (default) or json (ADR-0073 envelope)' })
  parseFormat(val: string): string {
    return val;
  }
}
