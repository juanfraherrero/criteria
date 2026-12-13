import { z } from 'zod';

// The few GitHub REST endpoints the analysis reads: a repository's default
// branch, its pull requests (every state) and each one's files. Responses are
// read through Zod like any other input. Without a token only public
// repositories can be read, at GitHub's anonymous rate (60 requests an hour).

const repoSchema = z.looseObject({ default_branch: z.string() });

const pullSchema = z.looseObject({
  number: z.int(),
  title: z.string(),
  body: z.string().nullable(),
  state: z.enum(['open', 'closed']),
  html_url: z.string(),
  merged_at: z.string().nullable(),
  closed_at: z.string().nullable(),
  updated_at: z.string(),
  merge_commit_sha: z.string().nullable().optional(), // the merge (or squash) commit once merged
  head: z.looseObject({
    ref: z.string(),
    sha: z.string(),
    repo: z.looseObject({ full_name: z.string() }).nullable(),
  }),
  base: z.looseObject({ ref: z.string(), sha: z.string() }),
});

const fileSchema = z.looseObject({
  filename: z.string(),
  status: z.string(),
  additions: z.int(),
  deletions: z.int(),
});

export type Pull = z.infer<typeof pullSchema>;
export type PullFile = z.infer<typeof fileSchema>;

export class GithubError extends Error {}

// GITHUB_OWNER_TOKENS: `owner=token` pairs, comma-separated. Owners are
// lowercased (GitHub owners are case-insensitive). Returns the error text
// instead of throwing; it never repeats a token.
export function parseOwnerTokens(
  raw: string,
): { tokens: Record<string, string> } | { error: string } {
  const tokens: Record<string, string> = {};
  const pairs = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  for (const [i, pair] of pairs.entries()) {
    const eq = pair.indexOf('=');
    const owner = pair.slice(0, eq).trim().toLowerCase();
    const token = pair.slice(eq + 1).trim();
    if (eq < 1 || !/^[a-z0-9-]+$/.test(owner) || !token) {
      return { error: `entry ${i + 1} is not owner=token` };
    }
    tokens[owner] = token;
  }
  return { tokens };
}

// Issues a pull request closes, from its body: `closes #12`, `Fixes #3`,
// `resolved owner/repo#7` (same repository only). Case-insensitive, in order
// of appearance, without repeats. GitHub's own `closingIssuesReferences`
// would be exact, but needs GraphQL; the keywords are what authors write.
const CLOSING =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?[ \t]+(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/gi;

export function closedIssues(body: string | null | undefined, repo: string): number[] {
  const out: number[] = [];
  for (const m of (body ?? '').matchAll(CLOSING)) {
    if (m[1] && m[1].toLowerCase() !== repo.toLowerCase()) continue;
    const n = Number(m[2]);
    if (Number.isSafeInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
}

const PAGE = 100;
const MAX_PAGES = 10; // 1000 pull requests, 1000 files: plenty for one repo here

export class GithubClient {
  constructor(
    private readonly token: string | undefined,
    private readonly baseUrl = 'https://api.github.com',
    private readonly fetchFn: typeof fetch = fetch,
    // Token per repository owner (lowercase keys), tried before `token`.
    private readonly ownerTokens: Record<string, string> = {},
  ) {}

  // The matching owner's token, else the general one, else none.
  tokenFor(path: string): string | undefined {
    const owner = /^\/repos\/([^/]+)\//.exec(path)?.[1]?.toLowerCase();
    return (owner && this.ownerTokens[owner]) || this.token;
  }

  async defaultBranch(repo: string): Promise<string> {
    return repoSchema.parse(await this.get(`/repos/${repo}`)).default_branch;
  }

  pulls(repo: string): Promise<Pull[]> {
    return this.pages(
      `/repos/${repo}/pulls?state=all&sort=created&direction=asc`,
      pullSchema,
    );
  }

  files(repo: string, pr: number): Promise<PullFile[]> {
    return this.pages(`/repos/${repo}/pulls/${pr}/files?`, fileSchema);
  }

  private async pages<T>(path: string, schema: z.ZodType<T>): Promise<T[]> {
    const all: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const sep = path.endsWith('?') ? '' : '&';
      const items = z
        .array(schema)
        .parse(await this.get(`${path}${sep}per_page=${PAGE}&page=${page}`));
      all.push(...items);
      if (items.length < PAGE) break;
    }
    return all;
  }

  private async get(path: string): Promise<unknown> {
    const token = this.tokenFor(path);
    const res = await this.fetchFn(this.baseUrl + path, {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new GithubError(`GitHub ${path.split('?')[0]}: ${res.status}`);
    }
    return res.json();
  }
}
