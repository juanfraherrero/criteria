import {
  BadGatewayException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Digest, digest, renderDigest } from './digest.js';
import { AnalysisRepository, type FeatureRow } from './analysis.repository.js';
import type { SyncRequest, SyncResult } from './analysis.schemas.js';
import {
  closedIssues,
  GithubClient,
  GithubError,
  type Pull,
} from './github.js';
import { planAttempts } from './link.js';

export const GITHUB_CLIENT = Symbol('GITHUB_CLIENT');

const stateOf = (p: Pull) =>
  p.merged_at ? 'merged' : p.state === 'open' ? 'open' : 'closed';

@Injectable()
export class AnalysisService {
  async repoOfAttempt(id: string): Promise<string | null> {
    return (await this.repository.attempt(id))?.repo ?? null;
  }

  // An attempt's digest: as JSON, or as the text the LLM steps read.
  async digestOf(id: string): Promise<{ digest: Digest; text: string }> {
    const attempt = await this.repository.attempt(id);
    if (!attempt) throw new NotFoundException('no such attempt');
    const d = digest(await this.repository.eventsOf(attempt.sessionIds));
    return { digest: d, text: renderDigest(d) };
  }

  constructor(
    private readonly repository: AnalysisRepository,
    @Inject(GITHUB_CLIENT) private readonly github: GithubClient,
  ) {}

  // Pull requests from GitHub into features, then sessions into attempts.
  async sync(req: SyncRequest, now = new Date()): Promise<SyncResult> {
    try {
      return await this.syncRepo(req, now);
    } catch (err) {
      // GitHub said no (private repo without a token, rate limit, not found).
      if (err instanceof GithubError)
        throw new BadGatewayException(err.message);
      throw err;
    }
  }

  private async syncRepo(req: SyncRequest, now: Date): Promise<SyncResult> {
    const { repo } = req;
    const defaultBranch = await this.github.defaultBranch(repo);
    const pulls = (await this.github.pulls(repo)).filter(
      (p) => p.head.repo?.full_name === repo, // forks' branches aren't ours
    );
    const stored = await this.repository.storedFeatures(repo);

    const rows: FeatureRow[] = [];
    for (const p of pulls) {
      const before = stored.get(p.number);
      const files =
        before?.updatedAt === p.updated_at && before.files
          ? before.files
          : (await this.github.files(repo, p.number)).map((f) => ({
              path: f.filename,
              status: f.status,
              additions: f.additions,
              deletions: f.deletions,
            }));
      rows.push({
        repo,
        prNumber: p.number,
        title: p.title,
        state: stateOf(p),
        headBranch: p.head.ref,
        mergedAt: p.merged_at ? new Date(p.merged_at) : null,
        closedAt: p.closed_at ? new Date(p.closed_at) : null,
        data: {
          body: p.body ?? '',
          closes: closedIssues(p.body, repo), // issues it closes: the task key
          url: p.html_url,
          baseBranch: p.base.ref,
          baseSha: p.base.sha,
          headSha: p.head.sha,
          mergeCommit: p.merge_commit_sha ?? null, // in jsonb: no migration
          updatedAt: p.updated_at,
          files,
        },
      });
    }
    const features = await this.repository.upsertFeatures(rows);

    const plans = planAttempts(
      await this.repository.sessionsOnBranches(repo),
      features,
      {
        defaultBranch,
        now,
        abandonAfterMs: req.abandonAfterHours * 3_600_000,
      },
    );
    await this.repository.saveAttempts(repo, plans);
    // Each attempt's metrics, from its sessions' events (docs: digest.ts).
    for (const a of await this.repository.attemptsOf(repo)) {
      const d = digest(await this.repository.eventsOf(a.sessionIds));
      await this.repository.setMetrics(a.id, d.metrics);
    }

    const count = (s: string) => features.filter((f) => f.state === s).length;
    const attempts: SyncResult['attempts'] = {
      merged: 0,
      closed: 0,
      abandoned: 0,
      in_progress: 0,
    };
    for (const p of plans) attempts[p.outcome]++;
    return {
      repo,
      defaultBranch,
      features: {
        total: features.length,
        merged: count('merged'),
        closed: count('closed'),
        open: count('open'),
      },
      attempts,
    };
  }
}
