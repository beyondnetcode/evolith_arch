#!/usr/bin/env node
/**
 * ADR-0130 — re-observe the four runtime maturity checks from REAL green runs.
 *
 * The 30-day window of `maturity-evidence.json` is the point (GT-711): evidence that ages out
 * is re-taken, never extended. This script automates the re-taking exactly as the manual
 * procedure of 3e5aac80 / 2ee3f9a0 describes it, and nothing more:
 *
 *   - for each check it looks up the most recent COMPLETED, SUCCESSFUL run of the workflow that
 *     observes it, on the integration branch (develop), no older than MAX_RUN_AGE_DAYS;
 *   - `observedAt` is the day that run was created, `commit` its head SHA, `source` its URL, and
 *     the `summary` is built from what the run itself reports (job names and conclusions, and for
 *     coverage the suites / tests / branch figures printed by the Unit Tests job);
 *   - if ANY due check has no such run, it writes NOTHING. With `--dispatch` it starts the missing
 *     workflows on develop (validation only: the release pipeline is dispatched without a
 *     `release_tag`, which publishes nothing) so the next scheduled run can observe them.
 *
 * It never moves a date it did not see, never records PASS for a red run, and leaves a check
 * whose evidence is still fresh alone unless `--all` is given.
 *
 * Usage (needs GH_TOKEN and GITHUB_REPOSITORY, as in Actions):
 *   node .github/scripts/reobserve-maturity-evidence.mjs [--dispatch] [--all] [--branch=develop]
 * Exit codes: 0 evidence rewritten or nothing due, 3 runs missing (dispatched if asked), 1 error.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assessEvidenceFreshness } from '../../.harness/scripts/ci/09-reconcile-maturity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EVIDENCE = path.join(ROOT, 'reference/core/control-center/maturity-reports/maturity-evidence.json');
const RECONCILER = path.join(ROOT, '.harness/scripts/ci/09-reconcile-maturity.mjs');
export const MAX_RUN_AGE_DAYS = 7;

// Which workflow observes which check. Coverage is read from the same CLI CI run as the
// baseline: the Unit Tests job of that pipeline carries the blocking coverage gate.
export const OBSERVERS = {
  'cli-baseline': { workflow: 'sdk-cli-ci.yml', label: 'Evolith SDK CLI - CI Pipeline' },
  coverage: { workflow: 'sdk-cli-ci.yml', label: 'Evolith SDK CLI - CI Pipeline' },
  documentation: { workflow: 'docs.yml', label: 'Documentation Validation' },
  release: { workflow: 'sdk-cli-release.yml', label: 'Evolith SDK CLI - Release Pipeline', dispatchInputs: ['-f', 'release_tag='] },
};

function gh(args, { json = true } = {}) {
  const out = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return json ? JSON.parse(out) : out;
}

/** The newest successful completed run no older than MAX_RUN_AGE_DAYS. Pure, so it is testable. */
export function pickRun(runs, now = new Date()) {
  return runs
    .filter((r) => r.status === 'completed' && r.conclusion === 'success')
    .filter((r) => (now - new Date(r.created_at)) / 86400000 <= MAX_RUN_AGE_DAYS)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0] ?? null;
}

/** The coverage figures the Unit Tests job prints; null when any is missing or a test failed. */
export function parseCoverage(log) {
  const branches = log.match(/Branches\s*:\s*([\d.]+)%\s*\(\s*(\d+)\/(\d+)\s*\)/);
  const suites = log.match(/Test Suites:\s*(\d+) passed, (\d+) total/);
  const tests = log.match(/Tests:\s*(\d+) passed, (\d+) total/);
  if (!branches || !suites || !tests) return null;
  return { pct: branches[1], covered: branches[2], total: branches[3], suites: suites[2], tests: tests[2] };
}

function describeJobs(jobs) {
  const ok = jobs.filter((j) => j.conclusion === 'success').map((j) => j.name);
  const skipped = jobs.filter((j) => j.conclusion === 'skipped').map((j) => j.name);
  return `${ok.length} job(s) succeeding (${ok.join(', ')})${skipped.length ? `; skipped: ${skipped.join(', ')}` : ''}`;
}

export function summaryFor(id, run, jobs, coverage) {
  const head = `Re-observed ${run.created_at.slice(0, 10)} automatically (ADR-0130, maturity-evidence-reobserve.yml) on ${run.head_branch} at ${run.head_sha.slice(0, 8)} and GREEN.`;
  if (id === 'coverage') {
    return `${head} The Unit Tests job of run ${run.id} succeeds with ${coverage.suites} suites and ${coverage.tests} tests, 0 failures, and the blocking coverage gate clears: Branches ${coverage.pct}% (${coverage.covered}/${coverage.total}) against the 75% global threshold.`;
  }
  const tail = id === 'release'
    ? ' publish-npm and upload-assets are skipped because the run carries no cli-v* release tag: nothing was published.'
    : '';
  return `${head} Run ${run.id} of ${OBSERVERS[id].label} has ${describeJobs(jobs)}.${tail}`;
}

export async function run(argv = process.argv) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error('GITHUB_REPOSITORY is required (owner/name)');
  const branch = argv.find((a) => a.startsWith('--branch='))?.slice('--branch='.length) || 'develop';
  const all = argv.includes('--all');
  const dispatch = argv.includes('--dispatch');

  const evidence = JSON.parse(fs.readFileSync(EVIDENCE, 'utf8'));
  const due = new Set(assessEvidenceFreshness(evidence)
    .filter((row) => all || row.state !== 'fresh').map((row) => row.id));
  if (!due.size) {
    console.log('✅ All runtime maturity evidence is fresh; nothing to re-observe.');
    return 0;
  }

  const runsByWorkflow = new Map();
  const picked = {};
  const missing = new Set();
  for (const id of due) {
    const workflow = OBSERVERS[id]?.workflow;
    if (!workflow) throw new Error(`No observer workflow is mapped for check "${id}"`);
    if (!runsByWorkflow.has(workflow)) {
      const runs = gh(['api', `repos/${repo}/actions/workflows/${workflow}/runs?branch=${branch}&per_page=30`]).workflow_runs;
      runsByWorkflow.set(workflow, pickRun(runs));
    }
    const chosen = runsByWorkflow.get(workflow);
    if (chosen) picked[id] = chosen; else missing.add(workflow);
  }

  if (missing.size) {
    console.log(`⏳ No successful run within ${MAX_RUN_AGE_DAYS} days on ${branch} for: ${[...missing].join(', ')}. Evidence NOT rewritten.`);
    if (dispatch) {
      for (const workflow of missing) {
        const inputs = Object.values(OBSERVERS).find((o) => o.workflow === workflow)?.dispatchInputs ?? [];
        gh(['workflow', 'run', workflow, '--repo', repo, '--ref', branch, ...inputs], { json: false });
        console.log(`   dispatched ${workflow} on ${branch}`);
      }
    }
    return 3;
  }

  for (const id of due) {
    const r = picked[id];
    const jobs = gh(['api', `repos/${repo}/actions/runs/${r.id}/jobs?per_page=100`]).jobs;
    let coverage = null;
    if (id === 'coverage') {
      const unit = jobs.find((j) => j.name === 'Unit Tests' && j.conclusion === 'success');
      if (!unit) throw new Error(`Run ${r.id} has no successful Unit Tests job; coverage cannot be observed from it`);
      coverage = parseCoverage(gh(['api', `repos/${repo}/actions/jobs/${unit.id}/logs`], { json: false }));
      if (!coverage) throw new Error(`Run ${r.id}: could not read the coverage figures from the Unit Tests log`);
    }
    const entry = evidence.checks.find((c) => c.id === id);
    Object.assign(entry, {
      status: 'PASS',
      observedAt: r.created_at.slice(0, 10),
      commit: r.head_sha.slice(0, 8),
      source: r.html_url,
      summary: summaryFor(id, r, jobs, coverage),
    });
    delete entry.gap;
    console.log(`✅ ${id}: run ${r.id} (${r.created_at.slice(0, 10)}, ${r.head_sha.slice(0, 8)})`);
  }

  fs.writeFileSync(EVIDENCE, `${JSON.stringify(evidence, null, 2)}\n`);
  execFileSync('node', [RECONCILER], { stdio: 'inherit' });
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().then((code) => process.exit(code), (err) => { console.error(`❌ ${err.message}`); process.exit(1); });
}
