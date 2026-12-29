import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, isNotNull, max, min, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  attempts,
  attemptSessions,
  events,
  features,
  sessionRefs,
} from '../db/schema.js';
import { orgOfRepo } from '../db/organization.js';
import type { DigestEvent, Metrics } from './digest.js';
import type { AttemptPlan, FeatureRef, SessionOnBranch } from './link.js';

export type FeatureRow = Omit<typeof features.$inferInsert, 'organizationId'>;

@Injectable()
export class AnalysisRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  // What's stored for each pull request of a repo: to skip refetching the
  // files of one that didn't change.
  async storedFeatures(
    repo: string,
  ): Promise<Map<number, { updatedAt?: string; files?: unknown }>> {
    const rows = await this.db
      .select({ prNumber: features.prNumber, data: features.data })
      .from(features)
      .where(eq(features.repo, repo));
    return new Map(
      rows.map((r) => [
        r.prNumber,
        r.data as { updatedAt?: string; files?: unknown },
      ]),
    );
  }

  async upsertFeatures(rows: FeatureRow[]): Promise<FeatureRef[]> {
    if (!rows.length) return [];
    const saved = await this.db
      .insert(features)
      .values(rows.map((r) => ({ ...r, organizationId: orgOfRepo(r.repo) })))
      .onConflictDoUpdate({
        target: [features.repo, features.prNumber],
        set: {
          title: sql`excluded.title`,
          state: sql`excluded.state`,
          headBranch: sql`excluded.head_branch`,
          mergedAt: sql`excluded.merged_at`,
          closedAt: sql`excluded.closed_at`,
          data: sql`excluded.data`,
          updatedAt: sql`now()`,
        },
      })
      .returning({
        id: features.id,
        prNumber: features.prNumber,
        headBranch: features.headBranch,
        state: features.state,
      });
    return saved.map((f) => ({
      ...f,
      state: f.state as FeatureRef['state'],
    }));
  }

  // Every (session, branch) seen in a repo, with when the session was first
  // on that branch and its latest event overall.
  async sessionsOnBranches(repo: string): Promise<SessionOnBranch[]> {
    const seen = await this.db
      .select({
        sessionId: sessionRefs.sessionId,
        branch: sessionRefs.branch,
        firstSeen: min(sessionRefs.capturedAt),
      })
      .from(sessionRefs)
      .where(
        and(
          eq(sessionRefs.repo, repo),
          isNotNull(sessionRefs.branch),
          // Only sessions recorded by the organization that owns the repo.
          sql`${sessionRefs.sessionId} in (select s.id from sessions s
            join installations i on i.id = s.installation_id
            where i.organization_id = ${orgOfRepo(repo)})`,
        ),
      )
      .groupBy(sessionRefs.sessionId, sessionRefs.branch);
    if (!seen.length) return [];
    const ids = [...new Set(seen.map((s) => s.sessionId))];
    const last = await this.db
      .select({ sessionId: events.sessionId, at: max(events.capturedAt) })
      .from(events)
      .where(inArray(events.sessionId, ids))
      .groupBy(events.sessionId);
    const lastBy = new Map(last.map((l) => [l.sessionId, l.at]));
    return seen.map((s) => ({
      sessionId: s.sessionId,
      branch: s.branch!,
      firstSeen: s.firstSeen!,
      lastActivity: lastBy.get(s.sessionId) ?? s.firstSeen!,
    }));
  }

  // A repo's attempts with their sessions.
  async attemptsOf(
    repo: string,
  ): Promise<{ id: string; sessionIds: string[] }[]> {
    const rows = await this.db
      .select({ id: attempts.id, sessionId: attemptSessions.sessionId })
      .from(attempts)
      .innerJoin(attemptSessions, eq(attemptSessions.attemptId, attempts.id))
      .where(eq(attempts.repo, repo));
    const by = new Map<string, string[]>();
    for (const r of rows) by.set(r.id, [...(by.get(r.id) ?? []), r.sessionId]);
    return [...by].map(([id, sessionIds]) => ({ id, sessionIds }));
  }

  async attempt(id: string) {
    const [row] = await this.db
      .select()
      .from(attempts)
      .where(eq(attempts.id, id));
    if (!row) return null;
    const links = await this.db
      .select({ sessionId: attemptSessions.sessionId })
      .from(attemptSessions)
      .where(eq(attemptSessions.attemptId, id));
    return { ...row, sessionIds: links.map((l) => l.sessionId) };
  }

  // Every event of these sessions, oldest first: the digest's input.
  async eventsOf(sessionIds: string[]): Promise<DigestEvent[]> {
    if (!sessionIds.length) return [];
    return this.db
      .select({
        sessionId: events.sessionId,
        source: events.source,
        type: events.type,
        subagentId: events.subagentId,
        capturedAt: events.capturedAt,
        data: events.data,
      })
      .from(events)
      .where(inArray(events.sessionId, sessionIds))
      .orderBy(asc(events.capturedAt), asc(events.seq));
  }

  async setMetrics(attemptId: string, metrics: Metrics): Promise<void> {
    await this.db
      .update(attempts)
      .set({
        data: sql`${attempts.data} || ${JSON.stringify({ metrics })}::jsonb`,
        updatedAt: sql`now()`,
      })
      .where(eq(attempts.id, attemptId));
  }

  // Attempts are recomputed whole: upsert by (repo, branch), and their
  // sessions replaced, in one transaction.
  async saveAttempts(repo: string, plans: AttemptPlan[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (const p of plans) {
        const [row] = await tx
          .insert(attempts)
          .values({
            organizationId: orgOfRepo(repo),
            repo,
            branch: p.branch,
            featureId: p.featureId,
            outcome: p.outcome,
            data: {
              sessions: p.sessionIds.length,
              firstActivity: p.firstActivity.toISOString(),
              lastActivity: p.lastActivity.toISOString(),
            },
          })
          .onConflictDoUpdate({
            target: [attempts.repo, attempts.branch],
            set: {
              featureId: sql`excluded.feature_id`,
              outcome: sql`excluded.outcome`,
              // keep what later steps added (metrics, category), refresh the rest
              data: sql`${attempts.data} || excluded.data`,
              updatedAt: sql`now()`,
            },
          })
          .returning({ id: attempts.id });
        await tx
          .delete(attemptSessions)
          .where(eq(attemptSessions.attemptId, row.id));
        await tx
          .insert(attemptSessions)
          .values(
            p.sessionIds.map((sessionId) => ({ attemptId: row.id, sessionId })),
          );
      }
    });
  }
}
