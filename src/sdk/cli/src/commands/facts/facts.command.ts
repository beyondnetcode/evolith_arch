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
import { collectForgeFacts, type CollectedForgeFacts } from './forge-facts';
import { readWorkflowCiFacts } from './workflow-facts';

interface FactsOptions {
  forge?: string;
  satellite?: string;
  repo?: string;
  window?: number;
  output?: string;
  format?: string;
}

const SUPPORTED_FORGES = ['github'] as const;

/** `owner/name` from an `origin` remote on github.com (https or ssh). */
export function repositoryFromRemote(url: string): string | null {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

class FactsInputError extends Error {}

/**
 * ADR-0132 — `evolith facts --forge github`: collect the facts a forge can
 * establish about a satellite, outside the Core, as an `EvaluationFacts`
 * document for `validate --facts`.
 *
 * Collection and evaluation stay two steps on purpose: the document can be
 * read, diffed and archived before any verdict rests on it.
 */
@Command({
  name: 'facts',
  description:
    'Collect the facts a forge can establish about a satellite (branch protection, reviews, branches, releases, CI workflows) ' +
    'as an EvaluationFacts document for `validate --facts` (ADR-0132). Unestablished facets are omitted, never guessed.',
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

    let input: { satellitePath: string; repo: string; token: string; window: number };
    try {
      input = this.resolveInput(options);
    } catch (err) {
      fail('VALIDATION_FAILED', (err as Error).message);
      return;
    }

    let collected: CollectedForgeFacts;
    try {
      collected = await collectForgeFacts(this.forgeFactory(input.repo, input.token), input.window);
    } catch (err) {
      fail('IO_ERROR', `--forge ${options?.forge}: cannot read ${input.repo} (${(err as Error).message})`);
      return;
    }

    const facts = this.toDocument(collected, input.satellitePath);
    if (options?.output) fs.writeFileSync(options.output, `${JSON.stringify(facts, null, 2)}\n`);
    const report = {
      forge: options?.forge,
      repository: input.repo,
      window: collected.window,
      facts,
      omitted: collected.omitted,
      ...(options?.output ? { output: options.output } : {}),
    };
    if (json) {
      console.log(JSON.stringify(createSuccessEnvelope(report, { ...meta, durationMs: elapsedMsSince(startedAt) }), null, 2));
      return;
    }
    this.showReport(report);
    if (!options?.output) console.log(JSON.stringify(facts, null, 2));
  }

  private resolveInput(options?: FactsOptions): { satellitePath: string; repo: string; token: string; window: number } {
    if (!options?.forge) throw new FactsInputError(`--forge is required (${SUPPORTED_FORGES.join(', ')})`);
    if (!(SUPPORTED_FORGES as readonly string[]).includes(options.forge)) {
      throw new FactsInputError(`--forge ${options.forge} has no adapter yet; supported: ${SUPPORTED_FORGES.join(', ')}`);
    }
    const window = options.window ?? 30;
    if (!Number.isInteger(window) || window < 1 || window > 100) throw new FactsInputError('--window must be an integer from 1 to 100');
    const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
    if (!token) throw new FactsInputError('--forge github needs a read token in GH_TOKEN or GITHUB_TOKEN');
    const satellitePath = path.resolve(options.satellite ?? process.cwd());
    const repo = options.repo ?? process.env.GITHUB_REPOSITORY ?? this.repositoryFromGit(satellitePath);
    if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
      throw new FactsInputError('cannot tell which repository to read: pass --repo owner/name');
    }
    return { satellitePath, repo, token, window };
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
  private toDocument(collected: CollectedForgeFacts, satellitePath: string): EvaluationFacts {
    const satellite: Record<string, unknown> = { ci: { ...readWorkflowCiFacts(satellitePath), ...collected.ci } };
    if (Object.keys(collected.git).length) satellite.git = collected.git;
    return parseFactsDocument(JSON.stringify({ satellite }), 'evolith facts');
  }

  private showReport(report: {
    repository: string;
    window: CollectedForgeFacts['window'];
    facts: EvaluationFacts;
    omitted: CollectedForgeFacts['omitted'];
    output?: string;
  }): void {
    const w = report.window;
    this.promptService.showIntro(`Evolith facts — ${report.repository}`);
    this.promptService.showInfo(`Window: ${w.pulls} merged pull request(s), ${w.commits} commit(s) on ${w.branch}, ${w.releases} release(s)`);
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

  @Option({ flags: '--format <format>', description: 'Output format: text (default) or json (ADR-0073 envelope)' })
  parseFormat(val: string): string {
    return val;
  }
}
