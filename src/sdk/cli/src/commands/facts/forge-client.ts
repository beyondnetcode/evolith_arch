/**
 * ADR-0132 — the read side of a Git host (a *forge*), as the facts collector
 * needs it. The interface is the seam: GitHub is the first implementation, and
 * the derivations in `forge-facts.ts` never see a URL, a token or a status code.
 *
 * The token is used for the read API only. It is never logged, never part of an
 * error message and never handed to the Core (ADR-0101, ADR-0080).
 */

export interface ForgePull {
  readonly number: number;
  readonly head: string;
  readonly base: string;
  readonly author: string;
  readonly mergedAt: string;
}

export interface ForgeCommit {
  readonly sha: string;
  /** First line of the commit message. */
  readonly subject: string;
  readonly parents: number;
}

export interface ForgeReview {
  readonly user: string;
  readonly state: string;
}

export interface ForgeBranchProtection {
  /** `off` when the branch requires no status check before merging. */
  readonly enforcementLevel: string;
  readonly requiredChecks: number;
}

export interface ForgeClient {
  readonly name: string;
  readonly repository: string;
  defaultBranch(): Promise<string>;
  branchProtection(branch: string): Promise<ForgeBranchProtection>;
  /** The most recently merged pull requests, newest first, at most `limit`. */
  mergedPulls(limit: number): Promise<ForgePull[]>;
  /** Reviews of a pull request, in the order they were submitted. */
  reviews(pull: number): Promise<ForgeReview[]>;
  /** The newest commits on `branch`, at most `limit`. */
  commits(branch: string, limit: number): Promise<ForgeCommit[]>;
  /** Numbers of the pull requests a commit belongs to; empty for a direct push. */
  pullsForCommit(sha: string): Promise<number[]>;
  /** Tag names of the published (non-draft) releases, newest first, at most `limit`. */
  releaseTags(limit: number): Promise<string[]>;
}

/** A forge request that did not answer. Carries the path and status, never the token. */
export class ForgeRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ForgeRequestError';
  }
}

type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

interface GitHubPull {
  number: number;
  merged_at: string | null;
  updated_at: string;
  head: { ref: string };
  base: { ref: string };
  user: { login: string } | null;
}

/** GitHub REST v3, read-only. `repository` is `owner/name`. */
export class GitHubForgeClient implements ForgeClient {
  readonly name = 'github';
  static readonly MAX_PULL_PAGES = 10;

  private readonly apiUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(
    readonly repository: string,
    private readonly token: string,
    options: { readonly apiUrl?: string; readonly fetchImpl?: FetchLike } = {},
  ) {
    this.apiUrl = (options.apiUrl || 'https://api.github.com').replace(/\/$/, '');
    this.fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.fetchImpl(`${this.apiUrl}/repos/${this.repository}${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'evolith-cli',
      },
    });
    if (!res.ok) throw new ForgeRequestError(`GET ${path || '/'} answered HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  async defaultBranch(): Promise<string> {
    return (await this.get<{ default_branch: string }>('')).default_branch;
  }

  async branchProtection(branch: string): Promise<ForgeBranchProtection> {
    const b = await this.get<{
      protection?: { required_status_checks?: { enforcement_level?: string; contexts?: unknown[]; checks?: unknown[] } };
    }>(`/branches/${encodeURIComponent(branch)}`);
    const checks = b.protection?.required_status_checks;
    return {
      enforcementLevel: checks?.enforcement_level ?? 'off',
      requiredChecks: (checks?.contexts?.length ?? 0) + (checks?.checks?.length ?? 0),
    };
  }

  /**
   * The window is the newest `limit` pull requests BY MERGE TIME. Closed pull
   * requests come newest-UPDATED first, so a merged one edited later can sit ahead
   * of newer merges: holding `limit` merged ones is not enough to stop. Merging
   * updates a pull request, so `updated_at >= merged_at`; once the last pull on a
   * page was updated before the `limit`-th newest merge in hand, no later page can
   * hold a newer merge. Pages are read until then, the end of the history, or
   * `MAX_PULL_PAGES`; the window reports how many it actually holds.
   */
  async mergedPulls(limit: number): Promise<ForgePull[]> {
    const merged: GitHubPull[] = [];
    for (let page = 1; page <= GitHubForgeClient.MAX_PULL_PAGES; page++) {
      const pulls = await this.get<GitHubPull[]>(`/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`);
      merged.push(...pulls.filter((p) => p.merged_at));
      if (pulls.length < 100 || GitHubForgeClient.windowSettled(merged, pulls, limit)) break;
    }
    return merged
      .map((p) => ({
        number: p.number,
        head: p.head.ref,
        base: p.base.ref,
        author: p.user?.login ?? '',
        mergedAt: p.merged_at as string,
      }))
      .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))
      .slice(0, limit);
  }

  /** True when no pull after `page` can be merged later than the `limit`-th newest merge in hand. */
  private static windowSettled(merged: GitHubPull[], page: GitHubPull[], limit: number): boolean {
    if (merged.length < limit) return false;
    const cutoff = merged.map((p) => p.merged_at as string).sort((a, b) => b.localeCompare(a))[limit - 1];
    return page[page.length - 1].updated_at < cutoff;
  }

  async reviews(pull: number): Promise<ForgeReview[]> {
    const reviews = await this.get<Array<{ user: { login: string } | null; state: string }>>(
      `/pulls/${pull}/reviews?per_page=100`,
    );
    return reviews.map((r) => ({ user: r.user?.login ?? '', state: r.state }));
  }

  async commits(branch: string, limit: number): Promise<ForgeCommit[]> {
    const commits = await this.get<Array<{ sha: string; commit: { message: string }; parents: unknown[] }>>(
      `/commits?sha=${encodeURIComponent(branch)}&per_page=${limit}`,
    );
    return commits.map((c) => ({ sha: c.sha, subject: c.commit.message.split('\n')[0], parents: c.parents.length }));
  }

  async pullsForCommit(sha: string): Promise<number[]> {
    return (await this.get<Array<{ number: number }>>(`/commits/${sha}/pulls`)).map((p) => p.number);
  }

  async releaseTags(limit: number): Promise<string[]> {
    const releases = await this.get<Array<{ tag_name: string; draft: boolean }>>(`/releases?per_page=${limit}`);
    return releases.filter((r) => !r.draft).map((r) => r.tag_name);
  }
}
