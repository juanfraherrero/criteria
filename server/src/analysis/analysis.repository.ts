import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  max,
  min,
  or,
  sql,
} from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  attempts,
  attemptSessions,
  events,
  features,
  sessionRefs,
} from '../db/schema.js';
import { DEFAULT_WORKSPACE } from '../ingest/ingest.repository.js';
import { asMainThread, type DigestEvent, type Metrics } from './digest.js';
import type {
  AttemptPart,
  AttemptPlan,
  FeatureRef,
  SessionOnBranch,
} from './link.js';

export type FeatureRow = typeof features.$inferInsert;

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
      .values(rows)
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

  // Every (session, subagent, branch) seen in a repo, with when it was first
  // on that branch and the session's latest event overall. subagentId is null
  // for the main thread's refs.
  async sessionsOnBranches(repo: string): Promise<SessionOnBranch[]> {
    const seen = await this.db
      .select({
        sessionId: sessionRefs.sessionId,
        subagentId: sessionRefs.subagentId,
        branch: sessionRefs.branch,
        firstSeen: min(sessionRefs.capturedAt),
      })
      .from(sessionRefs)
      .where(and(eq(sessionRefs.repo, repo), isNotNull(sessionRefs.branch)))
      .groupBy(
        sessionRefs.sessionId,
        sessionRefs.subagentId,
        sessionRefs.branch,
      );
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
      subagentId: s.subagentId,
      branch: s.branch!,
      firstSeen: s.firstSeen!,
      lastActivity: lastBy.get(s.sessionId) ?? s.firstSeen!,
    }));
  }

  // A repo's attempts with their sessions and parts.
  async attemptsOf(
    repo: string,
  ): Promise<{ id: string; sessionIds: string[]; parts: AttemptPart[] }[]> {
    const rows = await this.db
      .select({
        id: attempts.id,
        sessionId: attemptSessions.sessionId,
        subagentId: attemptSessions.subagentId,
      })
      .from(attempts)
      .innerJoin(attemptSessions, eq(attemptSessions.attemptId, attempts.id))
      .where(eq(attempts.repo, repo));
    const by = new Map<string, AttemptPart[]>();
    for (const r of rows) by.set(r.id, [...(by.get(r.id) ?? []), toPart(r)]);
    return [...by].map(([id, parts]) => ({
      id,
      sessionIds: sessionIdsOf(parts),
      parts,
    }));
  }

  async attempt(id: string) {
    const [row] = await this.db
      .select()
      .from(attempts)
      .where(eq(attempts.id, id));
    if (!row) return null;
    const links = await this.db
      .select({
        sessionId: attemptSessions.sessionId,
        subagentId: attemptSessions.subagentId,
      })
      .from(attemptSessions)
      .where(eq(attemptSessions.attemptId, id));
    const parts = links.map(toPart);
    return { ...row, sessionIds: sessionIdsOf(parts), parts };
  }

  // Every event of these parts, oldest first: the digest's input. A whole
  // session gives all its events; a subagent's part gives only that
  // subagent's, read as the attempt's main thread (asMainThread).
  async eventsOf(parts: AttemptPart[]): Promise<DigestEvent[]> {
    if (!parts.length) return [];
    const whole = new Set(
      parts.filter((p) => p.subagentId === null).map((p) => p.sessionId),
    );
    const scope = [
      ...(whole.size ? [inArray(events.sessionId, [...whole])] : []),
      ...parts
        .filter((p) => p.subagentId !== null)
        .map((p) =>
          and(
            eq(events.sessionId, p.sessionId),
            eq(events.subagentId, p.subagentId!),
          ),
        ),
    ];
    const rows = await this.db
      .select({
        sessionId: events.sessionId,
        source: events.source,
        type: events.type,
        subagentId: events.subagentId,
        capturedAt: events.capturedAt,
        data: events.data,
      })
      .from(events)
      .where(or(...scope))
      .orderBy(asc(events.capturedAt), asc(events.seq));
    return rows.map((e) => (whole.has(e.sessionId) ? e : asMainThread(e)));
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
            workspaceId: DEFAULT_WORKSPACE,
            repo,
            branch: p.branch,
            featureId: p.featureId,
            outcome: p.outcome,
            data: {
              sessions: p.sessionIds.length,
              // subagents whose events alone make this attempt
              subagents: p.parts.flatMap((x) => x.subagentId ?? []),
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
        await tx.insert(attemptSessions).values(
          p.parts.map((part) => ({
            attemptId: row.id,
            sessionId: part.sessionId,
            subagentId: part.subagentId ?? '',
          })),
        );
      }
    });
  }
}

// attempt_sessions stores '' for a whole session.
export const toPart = (r: {
  sessionId: string;
  subagentId: string;
}): AttemptPart => ({
  sessionId: r.sessionId,
  subagentId: r.subagentId || null,
});

export const sessionIdsOf = (parts: AttemptPart[]): string[] =>
  [...new Set(parts.map((p) => p.sessionId))].sort();
