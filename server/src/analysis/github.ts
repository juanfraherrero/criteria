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

const PAGE = 100;
const MAX_PAGES = 10; // 1000 pull requests, 1000 files: plenty for one repo here

export class GithubClient {
  constructor(
    private readonly token: string | undefined,
    private readonly baseUrl = 'https://api.github.com',
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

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
    const res = await this.fetchFn(this.baseUrl + path, {
      headers: {
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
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
