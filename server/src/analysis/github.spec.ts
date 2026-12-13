import {
  closedIssues,
  GithubClient,
  GithubError,
  parseOwnerTokens,
} from './github.js';

const pull = (number: number) => ({
  number,
  title: `PR ${number}`,
  body: null,
  state: 'closed',
  html_url: `https://github.com/acme/shop/pull/${number}`,
  merged_at: '2026-12-13T00:00:00Z',
  closed_at: '2026-12-13T00:00:00Z',
  updated_at: '2026-12-13T00:00:00Z',
  head: { ref: `feat/${number}`, sha: 'h', repo: { full_name: 'acme/shop' } },
  base: { ref: 'main', sha: 'b' },
});

function fakeFetch(pages: Record<string, unknown>, status = 200) {
  const calls: { url: string; auth: string | null }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({
      url,
      auth: new Headers(init?.headers).get('authorization'),
    });
    const path = url.replace('https://gh.test', '');
    return new Response(JSON.stringify(pages[path] ?? []), { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('GithubClient', () => {
  it('reads every page of pull requests, with the token', async () => {
    const first = Array.from({ length: 100 }, (_, i) => pull(i + 1));
    const { fn, calls } = fakeFetch({
      '/repos/acme/shop/pulls?state=all&sort=created&direction=asc&per_page=100&page=1':
        first,
      '/repos/acme/shop/pulls?state=all&sort=created&direction=asc&per_page=100&page=2':
        [pull(101)],
    });
    const pulls = await new GithubClient('tok', 'https://gh.test', fn).pulls(
      'acme/shop',
    );
    expect(pulls).toHaveLength(101);
    expect(calls).toHaveLength(2);
    expect(calls[0].auth).toBe('Bearer tok');
  });

  it('reads public repositories without a token', async () => {
    const { fn, calls } = fakeFetch({
      '/repos/acme/shop': { default_branch: 'main' },
    });
    await new GithubClient(undefined, 'https://gh.test', fn).defaultBranch(
      'acme/shop',
    );
    expect(calls[0].auth).toBeNull();
  });

  it('reads the default branch and a pull request files', async () => {
    const { fn } = fakeFetch({
      '/repos/acme/shop': { default_branch: 'trunk' },
      '/repos/acme/shop/pulls/7/files?per_page=100&page=1': [
        { filename: 'a.ts', status: 'modified', additions: 1, deletions: 2 },
      ],
    });
    const gh = new GithubClient('tok', 'https://gh.test', fn);
    expect(await gh.defaultBranch('acme/shop')).toBe('trunk');
    expect(await gh.files('acme/shop', 7)).toEqual([
      { filename: 'a.ts', status: 'modified', additions: 1, deletions: 2 },
    ]);
  });

  it('fails on an error status, naming the endpoint, and on an unexpected shape', async () => {
    await expect(
      new GithubClient('tok', 'https://gh.test', fakeFetch({}, 404).fn).pulls(
        'acme/shop',
      ),
    ).rejects.toThrow(new GithubError('GitHub /repos/acme/shop/pulls: 404'));
    await expect(
      new GithubClient(
        'tok',
        'https://gh.test',
        fakeFetch({ '/repos/acme/shop': { nope: 1 } }).fn,
      ).defaultBranch('acme/shop'),
    ).rejects.toThrow();
  });
});

describe('token per owner', () => {
  const owners = { 'joaco-gavernet': 'owner-tok', acme: 'acme-tok' };

  it('parses pairs, trimming and lowercasing owners', () => {
    expect(parseOwnerTokens('Joaco-gavernet=a, acme=b=c,')).toEqual({
      tokens: { 'joaco-gavernet': 'a', acme: 'b=c' },
    });
    expect(parseOwnerTokens('')).toEqual({ tokens: {} });
    expect(parseOwnerTokens('nope')).toEqual({
      error: 'entry 1 is not owner=token',
    });
    expect(parseOwnerTokens('a=b,=c')).toEqual({
      error: 'entry 2 is not owner=token',
    });
    expect(parseOwnerTokens('a=')).toEqual({
      error: 'entry 1 is not owner=token',
    });
  });

  it('uses the owner token, case-insensitively, else the general one, else none', async () => {
    const { fn, calls } = fakeFetch({});
    const gh = new GithubClient('general', 'https://gh.test', fn, owners);
    await gh.pulls('Joaco-Gavernet/serrano-lab');
    await gh.pulls('juanfraherrero/roster-demo');
    const bare = new GithubClient(undefined, 'https://gh.test', fn, owners);
    await bare.pulls('ACME/shop');
    await bare.pulls('other/repo');
    expect(calls.map((c) => c.auth)).toEqual([
      'Bearer owner-tok',
      'Bearer general',
      'Bearer acme-tok',
      null,
    ]);
  });
});

describe('closedIssues', () => {
  it('reads every closing keyword, case-insensitive, without repeats', () => {
    const body = 'Closes #12.\nfixes #3 and Resolved: #7, also FIXED #12';
    expect(closedIssues(body, 'acme/shop')).toEqual([12, 3, 7]);
  });

  it('accepts the same repository qualified, and ignores other repositories', () => {
    expect(
      closedIssues('Fixes acme/shop#4, closes other/repo#5', 'Acme/Shop'),
    ).toEqual([4]);
  });

  it('ignores mentions that do not close, and empty bodies', () => {
    expect(closedIssues('See #9, related to #10, prefixes #11', 'a/b')).toEqual([]);
    expect(closedIssues(null, 'a/b')).toEqual([]);
    expect(closedIssues('', 'a/b')).toEqual([]);
  });
});
