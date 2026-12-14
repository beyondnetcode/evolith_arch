import type { ForgeClient, ForgeCommit, ForgePull, ForgeReview } from './forge-client';

/**
 * ADR-0132 — `satellite.git` and `satellite.ci.gatesRequiredBeforeMerge`,
 * DERIVED from the forge as ADR-0050 states them, never assumed.
 *
 * One rule governs every facet: **unknown is absent.** A facet whose request
 * failed, or for which the window holds no applicable evidence (no hotfix pull
 * request to judge the hotfix path by, no release to judge release tags by), is omitted and
 * listed in `omitted` with its reason. ADR-0131 then keeps its rule skipped as
 * `supplied-facet-absent`. Writing `false` or `true` there instead would be a
 * verdict nobody made.
 *
 * No exemption is invented: a bot's pull request is judged like anyone's,
 * because ADR-0050 grants none.
 */

export type GitFacet =
  | 'branchNameInvalid'
  | 'directPushToProtectedBranch'
  | 'prHasMinimumReview'
  | 'releaseTagInvalid'
  | 'hotfixNotExpeditedPath'
  | 'commitMessageInvalid'
  | 'promotionSequenceInvalid'
  | 'higherEnvPrHasTwoApprovals';

export interface OmittedFacet {
  readonly facet: string;
  readonly reason: string;
}

export interface CollectedForgeFacts {
  readonly git: Partial<Record<GitFacet, boolean>>;
  readonly ci: { gatesRequiredBeforeMerge?: boolean };
  readonly omitted: OmittedFacet[];
  readonly window: { readonly branch: string; readonly pulls: number; readonly commits: number; readonly releases: number };
}

const LONG_LIVED = ['main', 'master', 'develop', 'qa', 'uat'];

/** ADR-0050 §Branch Naming (GIT-01): `feature|bugfix|hotfix|chore/<TICKET-123>-<description>`, `release/<semver>`, or a long-lived branch (promotion PRs). */
export function isValidBranchName(head: string): boolean {
  return (
    /^(feature|bugfix|hotfix|chore)\/[A-Za-z][A-Za-z0-9]*-\d+-[a-z0-9][a-z0-9-]*$/.test(head) ||
    /^release\/\d+\.\d+\.\d+$/.test(head) ||
    LONG_LIVED.includes(head)
  );
}

/** ADR-0050: two approvals for `qa`, `uat`, `main`, `release/*` and `hotfix/*`. */
export function isHigherEnvironment(base: string): boolean {
  return ['qa', 'uat', 'main', 'master'].includes(base) || /^(release|hotfix)\//.test(base);
}

/** ADR-0050 §Commit Standard (Conventional Commits). */
export function isConventionalSubject(subject: string): boolean {
  return /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]+\))?!?: \S/.test(subject);
}

/** GIT-04: `v{major}.{minor}.{patch}`. */
export function isSemverReleaseTag(tag: string): boolean {
  return /^v\d+\.\d+\.\d+$/.test(tag);
}

/** Distinct approvers other than the author, by each reviewer's latest decisive review. */
export function approvers(reviews: readonly ForgeReview[], author: string): number {
  const latest = new Map<string, string>();
  for (const r of reviews) {
    if (r.user && r.user !== author && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state)) {
      latest.set(r.user, r.state);
    }
  }
  return [...latest.values()].filter((s) => s === 'APPROVED').length;
}

/** The promotions ADR-0050 names: develop→qa, qa→uat, uat|release/*|hotfix/*→main. `null` when the PR is not a promotion. */
export function promotionIsValid(pull: ForgePull): boolean | null {
  if (pull.base === 'qa') return pull.head === 'develop';
  if (pull.base === 'uat') return pull.head === 'qa';
  if (pull.base === 'main' || pull.base === 'master') return pull.head === 'uat' || /^(release|hotfix)\//.test(pull.head);
  return null;
}

const HOTFIX_BASES = ['main', 'master', 'develop', 'qa', 'uat'];

/**
 * GIT-06: a `hotfix/*` branch merges into `main` AND back into `develop` (and into an
 * impacted qa/uat/release). `true` when a hotfix merged anywhere else (a violation the
 * window proves), `false` when every hotfix branch in the window shows BOTH merges, and
 * `null` when one shows only one side: the other may lie outside the window, so the
 * window cannot establish the path either way.
 */
export function hotfixPathViolated(hotfixes: readonly ForgePull[]): boolean | null {
  if (hotfixes.some((p) => !HOTFIX_BASES.includes(p.base) && !p.base.startsWith('release/'))) return true;
  const bases = new Map<string, Set<string>>();
  for (const p of hotfixes) bases.set(p.head, (bases.get(p.head) ?? new Set()).add(p.base === 'master' ? 'main' : p.base));
  return [...bases.values()].every((b) => b.has('main') && b.has('develop')) ? false : null;
}

type Recorder = (facets: readonly string[], reason: string) => void;

async function attempt<T>(facets: readonly string[], omit: Recorder, run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run();
  } catch (err) {
    omit(facets, (err as Error).message);
    return undefined;
  }
}

function derivePullFacets(pulls: readonly ForgePull[], git: CollectedForgeFacts['git'], omit: Recorder): void {
  git.branchNameInvalid = pulls.some((p) => !isValidBranchName(p.head));
  const promotions = pulls.map(promotionIsValid).filter((v): v is boolean => v !== null);
  if (promotions.length) git.promotionSequenceInvalid = promotions.includes(false);
  else omit(['git.promotionSequenceInvalid'], 'no promotion pull request (into qa, uat or main) in the window');
  const hotfixes = pulls.filter((p) => p.head.startsWith('hotfix/'));
  const hotfixVerdict = hotfixes.length ? hotfixPathViolated(hotfixes) : null;
  if (hotfixVerdict !== null) git.hotfixNotExpeditedPath = hotfixVerdict;
  else if (hotfixes.length) omit(['git.hotfixNotExpeditedPath'], 'a hotfix/* branch shows only one of its main and develop merges in the window');
  else omit(['git.hotfixNotExpeditedPath'], 'no hotfix/* pull request in the window');
}

interface Sink {
  readonly git: CollectedForgeFacts['git'];
  readonly omit: Recorder;
}

function deriveReviewFacets(pulls: readonly ForgePull[], reviews: readonly (readonly ForgeReview[])[], sink: Sink): void {
  const counts = pulls.map((p, i) => approvers(reviews[i], p.author));
  sink.git.prHasMinimumReview = counts.every((n) => n >= 1);
  const higher = pulls.map((p, i) => ({ p, n: counts[i] })).filter(({ p }) => isHigherEnvironment(p.base));
  if (higher.length) sink.git.higherEnvPrHasTwoApprovals = higher.every(({ n }) => n >= 2);
  else sink.omit(['git.higherEnvPrHasTwoApprovals'], 'no pull request into qa, uat, main, release/* or hotfix/* in the window');
}

function deriveCommitMessages(commits: readonly ForgeCommit[], git: CollectedForgeFacts['git'], omit: Recorder): void {
  // Merge commits carry the forge's own subject ("Merge pull request #…"), not the author's.
  const authored = commits.filter((c) => c.parents <= 1);
  if (authored.length) git.commitMessageInvalid = authored.some((c) => !isConventionalSubject(c.subject));
  else omit(['git.commitMessageInvalid'], 'no non-merge commit in the window');
}

const PULL_FACETS = ['git.branchNameInvalid', 'git.promotionSequenceInvalid', 'git.hotfixNotExpeditedPath'];
const REVIEW_FACETS = ['git.prHasMinimumReview', 'git.higherEnvPrHasTwoApprovals'];
const COMMIT_FACETS = ['git.directPushToProtectedBranch', 'git.commitMessageInvalid'];

async function collectPulls(client: ForgeClient, window: number, sink: Sink): Promise<number> {
  const pulls = await attempt([...PULL_FACETS, ...REVIEW_FACETS], sink.omit, () => client.mergedPulls(window));
  if (!pulls) return 0;
  if (!pulls.length) {
    sink.omit([...PULL_FACETS, ...REVIEW_FACETS], 'no merged pull request in the window');
    return 0;
  }
  derivePullFacets(pulls, sink.git, sink.omit);
  const reviews = await attempt(REVIEW_FACETS, sink.omit, () => Promise.all(pulls.map((p) => client.reviews(p.number))));
  if (reviews) deriveReviewFacets(pulls, reviews, sink);
  return pulls.length;
}

async function collectCommits(client: ForgeClient, scope: { branch: string; window: number }, sink: Sink): Promise<number> {
  const { branch, window } = scope;
  const commits = await attempt(COMMIT_FACETS, sink.omit, () => client.commits(branch, window));
  if (!commits) return 0;
  if (!commits.length) {
    sink.omit(COMMIT_FACETS, `no commit on ${branch}`);
    return 0;
  }
  deriveCommitMessages(commits, sink.git, sink.omit);
  const owners = await attempt(['git.directPushToProtectedBranch'], sink.omit, () =>
    Promise.all(commits.map((c) => client.pullsForCommit(c.sha))),
  );
  if (owners) sink.git.directPushToProtectedBranch = owners.some((prs) => prs.length === 0);
  return commits.length;
}

async function collectTags(client: ForgeClient, sink: Sink): Promise<number> {
  // GIT-04 governs RELEASE tags. A forge release is the record that a tag is one; other
  // tags (`nightly`, a moving `v1`) are not judged by it.
  const tags = await attempt(['git.releaseTagInvalid'], sink.omit, () => client.releaseTags(100));
  if (!tags) return 0;
  if (!tags.length) sink.omit(['git.releaseTagInvalid'], 'the repository has no published release');
  else sink.git.releaseTagInvalid = tags.some((t) => !isSemverReleaseTag(t));
  return tags.length;
}

/** Collect what the forge can establish over the last `window` pull requests and commits. Throws only when the repository itself cannot be read. */
export async function collectForgeFacts(client: ForgeClient, window: number): Promise<CollectedForgeFacts> {
  const omitted: OmittedFacet[] = [];
  const sink: Sink = { git: {}, omit: (facets, reason) => facets.forEach((facet) => omitted.push({ facet, reason })) };
  const ci: CollectedForgeFacts['ci'] = {};
  const branch = await client.defaultBranch();

  const protection = await attempt(['ci.gatesRequiredBeforeMerge'], sink.omit, () => client.branchProtection(branch));
  if (protection) ci.gatesRequiredBeforeMerge = protection.enforcementLevel !== 'off' && protection.requiredChecks > 0;

  const pulls = await collectPulls(client, window, sink);
  const commits = await collectCommits(client, { branch, window }, sink);
  const releases = await collectTags(client, sink);
  return { git: sink.git, ci, omitted, window: { branch, pulls, commits, releases } };
}
