import test from 'node:test';
import assert from 'node:assert/strict';
import { pickRun, parseCoverage, summaryFor, MAX_RUN_AGE_DAYS, OBSERVERS } from './reobserve-maturity-evidence.mjs';

const now = new Date('2026-12-12T12:00:00Z');
const run = (id, created_at, conclusion = 'success', status = 'completed') => ({ id, created_at, conclusion, status });

test('pickRun takes the newest SUCCESSFUL completed run inside the window, never a red or running one', () => {
  const runs = [
    run(1, '2026-12-11T10:00:00Z', 'failure'),
    run(2, '2026-12-10T10:00:00Z'),
    run(3, '2026-12-12T09:00:00Z', null, 'in_progress'),
    run(4, '2026-12-09T10:00:00Z'),
  ];
  assert.equal(pickRun(runs, now).id, 2);
});

test(`pickRun refuses a green run older than ${MAX_RUN_AGE_DAYS} days: an old observation is not re-dated`, () => {
  assert.equal(pickRun([run(9, '2026-12-01T10:00:00Z')], now), null);
  assert.equal(pickRun([], now), null);
});

test('parseCoverage reads the figures the Unit Tests job prints, and returns null when any is missing or a test failed', () => {
  const log = 'Branches     : 76.06% ( 2399/3154 )\nTest Suites: 109 passed, 109 total\nTests:       1502 passed, 1502 total\n';
  assert.deepEqual(parseCoverage(log), { pct: '76.06', covered: '2399', total: '3154', suites: '109', tests: '1502' });
  assert.equal(parseCoverage('Test Suites: 1 passed, 1 total\nTests: 1 passed, 1 total'), null);
  assert.equal(parseCoverage('Branches : 80% ( 8/10 )\nTest Suites: 1 failed, 1 passed, 2 total\nTests: 3 passed, 3 total'), null);
});

test('the summary says what the run shows: its id, date, commit and jobs, and that a release run published nothing', () => {
  const r = { id: 42, created_at: '2026-12-10T08:00:00Z', head_branch: 'develop', head_sha: 'abcdef1234567890' };
  const jobs = [{ name: 'build-and-test', conclusion: 'success' }, { name: 'publish-npm', conclusion: 'skipped' }];
  const s = summaryFor('release', r, jobs, null);
  assert.match(s, /2026-12-10/);
  assert.match(s, /abcdef12/);
  assert.match(s, /Run 42 /);
  assert.match(s, /skipped: publish-npm/);
  assert.match(s, /nothing was published/);
});

test('every required check has an observer, and the release pipeline is only ever dispatched without a release tag', () => {
  assert.deepEqual(Object.keys(OBSERVERS).sort(), ['cli-baseline', 'coverage', 'documentation', 'release']);
  assert.deepEqual(OBSERVERS.release.dispatchInputs, ['-f', 'release_tag=']);
});
