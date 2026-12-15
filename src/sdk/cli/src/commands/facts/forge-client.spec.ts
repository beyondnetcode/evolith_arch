import { GitHubForgeClient } from './forge-client';

type Answer = { ok: boolean; status: number; json(): Promise<unknown> };

/** A fetch that serves canned JSON by path and records every URL it was asked for. */
function fakeFetch(routes: (path: string) => unknown) {
  const urls: string[] = [];
  const fetchImpl = async (url: string): Promise<Answer> => {
    urls.push(url);
    const body = routes(url.replace('https://api.example/repos/acme/app', ''));
    return { ok: true, status: 200, json: async () => body };
  };
  return { urls, fetchImpl };
}

/** An ISO timestamp `k` minutes before 2026-12-20, so a larger `k` is older. */
const ago = (k: number) => new Date(Date.UTC(2026, 11, 20) - k * 60_000).toISOString();

/** A closed pull request updated `n` minutes before 2026-12-20; merged then unless `mergedAt` says earlier. */
const closed = (n: number, merged: boolean, times: { mergedAt?: string } = {}) => ({
  number: n,
  merged_at: merged ? (times.mergedAt ?? ago(n)) : null,
  updated_at: ago(n),
  head: { ref: `feature/A-${n}-x` },
  base: { ref: 'develop' },
  user: { login: 'alice' },
});

describe('ADR-0132 · GitHubForgeClient', () => {
  it('reads further pages until the window holds the merged pull requests it asked for', async () => {
    // Page 1: 100 closed, 10 merged; page 2: 100 closed, 100 merged.
    const { urls, fetchImpl } = fakeFetch((path) => {
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1]);
      return Array.from({ length: 100 }, (_, i) => closed(page * 1000 + i, page === 2 || i < 10));
    });
    const client = new GitHubForgeClient('acme/app', 't', { apiUrl: 'https://api.example', fetchImpl });

    const pulls = await client.mergedPulls(30);

    expect(pulls).toHaveLength(30);
    expect(urls.filter((u) => u.includes('/pulls?'))).toHaveLength(2);
  });

  it('selects the window by merge time: a pull merged long ago and edited since does not stop the read', async () => {
    // Page 1: 30 old merges (January) edited recently, 70 unmerged; page 2: 100 merged in December.
    const january = (i: number) => new Date(Date.UTC(2026, 0, 10) - i * 60_000).toISOString();
    const { urls, fetchImpl } = fakeFetch((path) => {
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1]);
      return Array.from({ length: 100 }, (_, i) => {
        const k = (page - 1) * 100 + i;
        return page === 1 ? closed(k, i < 30, { mergedAt: january(i) }) : closed(k, true);
      });
    });
    const pulls = await new GitHubForgeClient('acme/app', 't', { apiUrl: 'https://api.example', fetchImpl }).mergedPulls(30);

    expect(pulls).toHaveLength(30);
    expect(pulls.every((p) => p.mergedAt.startsWith('2026-12'))).toBe(true);
    expect(pulls[0].number).toBe(100);
    expect(urls.filter((u) => u.includes('/pulls?'))).toHaveLength(2);
  });

  it('stops at the end of the history and never past MAX_PULL_PAGES', async () => {
    const short = fakeFetch(() => [closed(1, true)]);
    expect(await new GitHubForgeClient('acme/app', 't', { apiUrl: 'https://api.example', fetchImpl: short.fetchImpl }).mergedPulls(30)).toHaveLength(1);
    expect(short.urls).toHaveLength(1);

    const unmerged = fakeFetch(() => Array.from({ length: 100 }, (_, i) => closed(i, false)));
    await new GitHubForgeClient('acme/app', 't', { apiUrl: 'https://api.example', fetchImpl: unmerged.fetchImpl }).mergedPulls(30);
    expect(unmerged.urls).toHaveLength(GitHubForgeClient.MAX_PULL_PAGES);
  });

  it('judges release tags from published releases only, never drafts or bare tags', async () => {
    const { urls, fetchImpl } = fakeFetch(() => [
      { tag_name: 'v1.2.0', draft: false },
      { tag_name: 'v1.3.0-wip', draft: true },
    ]);
    const tags = await new GitHubForgeClient('acme/app', 't', { apiUrl: 'https://api.example', fetchImpl }).releaseTags(100);
    expect(tags).toEqual(['v1.2.0']);
    expect(urls[0]).toContain('/releases?');
  });
});
