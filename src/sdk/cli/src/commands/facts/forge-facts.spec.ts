import type { ForgeClient, ForgeCommit, ForgePull, ForgeReview } from './forge-client';
import {
  approvers,
  collectForgeFacts,
  hotfixPathViolated,
  isConventionalSubject,
  isHigherEnvironment,
  isSemverReleaseTag,
  isValidBranchName,
  promotionIsValid,
} from './forge-facts';

/** A forge in memory: every list defaults to empty, every call can be made to fail. */
function fakeForge(opts: {
  pulls?: ForgePull[];
  reviews?: Record<number, ForgeReview[]>;
  commits?: ForgeCommit[];
  owners?: Record<string, number[]>;
  releases?: string[];
  protection?: { enforcementLevel: string; requiredChecks: number };
  failing?: Array<keyof ForgeClient>;
}): ForgeClient {
  const guard = <T>(name: keyof ForgeClient, value: T): Promise<T> =>
    opts.failing?.includes(name) ? Promise.reject(new Error(`${String(name)} answered HTTP 403`)) : Promise.resolve(value);
  return {
    name: 'fake',
    repository: 'acme/app',
    defaultBranch: () => guard('defaultBranch', 'main'),
    branchProtection: () => guard('branchProtection', opts.protection ?? { enforcementLevel: 'off', requiredChecks: 0 }),
    mergedPulls: (limit) => guard('mergedPulls', (opts.pulls ?? []).slice(0, limit)),
    reviews: (n) => guard('reviews', opts.reviews?.[n] ?? []),
    commits: (_b, limit) => guard('commits', (opts.commits ?? []).slice(0, limit)),
    pullsForCommit: (sha) => guard('pullsForCommit', opts.owners?.[sha] ?? []),
    releaseTags: () => guard('releaseTags', opts.releases ?? []),
  };
}

const pr = (number: number, head: string, base: string): ForgePull => ({
  number,
  head,
  base,
  author: 'alice',
  mergedAt: `2026-12-${String(10 + number).padStart(2, '0')}T00:00:00Z`,
});
const approve = (user: string): ForgeReview => ({ user, state: 'APPROVED' });

describe('ADR-0132 · ADR-0050 derivations', () => {
  it.each([
    ['feature/UMS-123-user-onboarding', true],
    ['feature/UMS-123-user-onboarding-api', true],
    ['bugfix/UMS-231-fix-token-refresh', true],
    ['chore/OPS-45-update-ci-cache', true],
    ['hotfix/PROD-789-patch-login-timeout', true],
    ['release/1.4.0', true],
    ['develop', true],
    ['feat/hechos-ci-evolith', false],
    ['feature/user-onboarding', false],
    ['dependabot/npm_and_yarn/src/jsdom-31.2.0', false],
    ['release/next', false],
  ])('branch name %s is valid: %s', (head, valid) => {
    expect(isValidBranchName(head)).toBe(valid);
  });

  it('higher environments are qa, uat, main, release/* and hotfix/*', () => {
    expect(['qa', 'uat', 'main', 'release/1.0.0', 'hotfix/X-1-y'].every(isHigherEnvironment)).toBe(true);
    expect(isHigherEnvironment('develop')).toBe(false);
  });

  it('reads Conventional Commits subjects and semver release tags strictly', () => {
    expect(isConventionalSubject('feat(cli): add facts')).toBe(true);
    expect(isConventionalSubject('chore(deps-dev): Bump jsdom')).toBe(true);
    expect(isConventionalSubject('Update README')).toBe(false);
    expect(isSemverReleaseTag('v1.7.0')).toBe(true);
    expect(isSemverReleaseTag('cli-v1.7.0')).toBe(false);
    expect(isSemverReleaseTag('1.7.0')).toBe(false);
  });

  it('counts distinct approvers other than the author, by their latest decisive review', () => {
    expect(approvers([approve('alice'), approve('bob')], 'alice')).toBe(1);
    expect(approvers([approve('bob'), { user: 'bob', state: 'CHANGES_REQUESTED' }], 'alice')).toBe(0);
    expect(approvers([approve('bob'), { user: 'bob', state: 'COMMENTED' }, approve('carol')], 'alice')).toBe(2);
  });

  it('judges only the promotions ADR-0050 names', () => {
    expect(promotionIsValid(pr(1, 'develop', 'qa'))).toBe(true);
    expect(promotionIsValid(pr(1, 'qa', 'uat'))).toBe(true);
    expect(promotionIsValid(pr(1, 'release/1.0.0', 'main'))).toBe(true);
    expect(promotionIsValid(pr(1, 'feature/X-1-y', 'main'))).toBe(false);
    expect(promotionIsValid(pr(1, 'feature/X-1-y', 'develop'))).toBeNull();
  });

  it('GIT-06: a hotfix path is established only when the window shows BOTH its main and develop merges', () => {
    const toMain = pr(1, 'hotfix/P-1-x', 'main');
    const toDevelop = pr(2, 'hotfix/P-1-x', 'develop');
    expect(hotfixPathViolated([toMain, toDevelop])).toBe(false);
    // One side only: the other may lie outside the window — unknown, not a pass or a fail.
    expect(hotfixPathViolated([toMain])).toBeNull();
    expect(hotfixPathViolated([toDevelop])).toBeNull();
    // A merge into a branch ADR-0050 does not allow is proven by the window itself.
    expect(hotfixPathViolated([toMain, toDevelop, pr(3, 'hotfix/P-2-y', 'feature/X-1-y')])).toBe(true);
  });
});

describe('ADR-0132 · collectForgeFacts', () => {
  it('derives every facet from a forge that answers, with the window it judged', async () => {
    const pulls = [pr(1, 'feature/APP-1-login', 'develop'), pr(2, 'develop', 'qa'), pr(3, 'hotfix/APP-2-fix', 'main'), pr(4, 'hotfix/APP-2-fix', 'develop')];
    const facts = await collectForgeFacts(
      fakeForge({
        pulls,
        reviews: { 1: [approve('bob')], 2: [approve('bob'), approve('carol')], 3: [approve('bob'), approve('carol')], 4: [approve('bob')] },
        commits: [
          { sha: 'a', subject: 'feat: login', parents: 1 },
          { sha: 'b', subject: 'Merge pull request #3', parents: 2 },
        ],
        owners: { a: [1], b: [3] },
        releases: ['v1.0.0'],
        protection: { enforcementLevel: 'non_admins', requiredChecks: 3 },
      }),
      30,
    );

    expect(facts.git).toEqual({
      branchNameInvalid: false,
      promotionSequenceInvalid: false,
      hotfixNotExpeditedPath: false,
      prHasMinimumReview: true,
      higherEnvPrHasTwoApprovals: true,
      commitMessageInvalid: false,
      directPushToProtectedBranch: false,
      releaseTagInvalid: false,
    });
    expect(facts.ci).toEqual({ gatesRequiredBeforeMerge: true });
    expect(facts.omitted).toEqual([]);
    expect(facts.window).toEqual({ branch: 'main', pulls: 4, commits: 2, releases: 1 });
  });

  it('reports violations as true: an unreviewed PR, a direct push, a bad name, a bad tag, no protection', async () => {
    const facts = await collectForgeFacts(
      fakeForge({
        pulls: [pr(1, 'feat/thing', 'main')],
        reviews: { 1: [approve('alice')] },
        commits: [{ sha: 'x', subject: 'quick fix', parents: 1 }],
        owners: { x: [] },
        releases: ['cli-v1.0.0'],
      }),
      30,
    );

    expect(facts.git).toMatchObject({
      branchNameInvalid: true,
      promotionSequenceInvalid: true,
      prHasMinimumReview: false,
      higherEnvPrHasTwoApprovals: false,
      directPushToProtectedBranch: true,
      commitMessageInvalid: true,
      releaseTagInvalid: true,
    });
    expect(facts.ci.gatesRequiredBeforeMerge).toBe(false);
  });

  it('UNKNOWN IS ABSENT: a failed request omits exactly its facets, with the reason', async () => {
    const facts = await collectForgeFacts(
      fakeForge({ pulls: [pr(1, 'feature/A-1-b', 'develop')], failing: ['reviews', 'branchProtection'] }),
      30,
    );

    expect(facts.git).not.toHaveProperty('prHasMinimumReview');
    expect(facts.git).not.toHaveProperty('higherEnvPrHasTwoApprovals');
    expect(facts.ci).not.toHaveProperty('gatesRequiredBeforeMerge');
    expect(facts.git.branchNameInvalid).toBe(false);
    expect(facts.omitted).toEqual(
      expect.arrayContaining([
        { facet: 'git.prHasMinimumReview', reason: 'reviews answered HTTP 403' },
        { facet: 'ci.gatesRequiredBeforeMerge', reason: 'branchProtection answered HTTP 403' },
      ]),
    );
  });

  it('UNKNOWN IS ABSENT: no applicable evidence in the window omits the facet rather than passing it', async () => {
    const facts = await collectForgeFacts(fakeForge({ pulls: [pr(1, 'feature/A-1-b', 'develop')], reviews: { 1: [approve('bob')] } }), 30);

    for (const facet of ['promotionSequenceInvalid', 'hotfixNotExpeditedPath', 'higherEnvPrHasTwoApprovals', 'releaseTagInvalid', 'commitMessageInvalid', 'directPushToProtectedBranch']) {
      expect(facts.git).not.toHaveProperty(facet);
      expect(facts.omitted.map((o) => o.facet)).toContain(`git.${facet}`);
    }
  });

  it('UNKNOWN IS ABSENT: a hotfix merged into develop with no main merge in the window omits GIT-06', async () => {
    const facts = await collectForgeFacts(
      fakeForge({ pulls: [pr(1, 'hotfix/APP-2-fix', 'develop')], reviews: { 1: [approve('bob')] } }),
      30,
    );
    expect(facts.git).not.toHaveProperty('hotfixNotExpeditedPath');
    expect(facts.omitted).toContainEqual({
      facet: 'git.hotfixNotExpeditedPath',
      reason: 'a hotfix/* branch shows only one of its main and develop merges in the window',
    });
  });

  it('UNKNOWN IS ABSENT: no published release omits GIT-04', async () => {
    const facts = await collectForgeFacts(fakeForge({}), 30);
    expect(facts.git).not.toHaveProperty('releaseTagInvalid');
    expect(facts.omitted).toContainEqual({ facet: 'git.releaseTagInvalid', reason: 'the repository has no published release' });
  });

  it('honours the window', async () => {
    const pulls = Array.from({ length: 5 }, (_, i) => pr(i + 1, 'feature/A-1-b', 'develop'));
    const facts = await collectForgeFacts(fakeForge({ pulls }), 2);
    expect(facts.window.pulls).toBe(2);
  });

  it('throws when the repository itself cannot be read', async () => {
    await expect(collectForgeFacts(fakeForge({ failing: ['defaultBranch'] }), 30)).rejects.toThrow(/HTTP 403/);
  });
});
