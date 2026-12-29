import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  adviceLog,
  attempts,
  attemptSessions,
  events,
  features,
  installations,
  sessionRefs,
  sessions,
} from '../db/schema.js';

export interface FeatureFacts {
  prNumber: number;
  state: string;
  data: unknown; // features.data: files, mergeCommit, …
}

@Injectable()
export class EvalRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  // The block Criteria injected on the session's first prompt, as logged by
  // POST /v1/advise (advice_log.block); null when nothing was injected.
  async adviceBlock(externalId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ block: adviceLog.block })
      .from(adviceLog)
      .where(
        and(eq(adviceLog.sessionId, externalId), eq(adviceLog.injected, true)),
      )
      .orderBy(asc(adviceLog.createdAt))
      .limit(1);
    return row?.block ?? null;
  }

  // The earliest session with that agent session id, in the organization.
  async session(
    externalId: string,
    organizationId: string,
  ): Promise<{ id: string } | null> {
    const [row] = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .innerJoin(installations, eq(installations.id, sessions.installationId))
      .where(
        and(
          eq(sessions.externalId, externalId),
          eq(installations.organizationId, organizationId),
        ),
      )
      .orderBy(asc(sessions.startedAt))
      .limit(1);
    return row ?? null;
  }

  // The first prompt of the main agent that is the developer's (not the
  // harness's own, which start with "<").
  async firstPrompt(
    sessionId: string,
  ): Promise<{ seq: number; prompt: string } | null> {
    const text = sql<string>`coalesce(${events.data}->>'prompt', ${events.data}->'hook'->>'prompt')`;
    const [row] = await this.db
      .select({ seq: events.seq, prompt: text })
      .from(events)
      .where(
        and(
          eq(events.sessionId, sessionId),
          isNull(events.subagentId),
          eq(events.type, 'UserPromptSubmit'),
          sql`${text} is not null and ${text} <> '' and ${text} not like '<%'`,
        ),
      )
      .orderBy(asc(events.capturedAt), asc(events.seq))
      .limit(1);
    return row ?? null;
  }

  // Where git stood at that prompt; without it, the first ref seen.
  async refAt(
    sessionId: string,
    seq: number | null,
  ): Promise<{ repo: string | null; commit: string | null } | null> {
    const rows = await this.db
      .select({
        seq: sessionRefs.seq,
        repo: sessionRefs.repo,
        commit: sessionRefs.commit,
      })
      .from(sessionRefs)
      .where(
        and(
          eq(sessionRefs.sessionId, sessionId),
          isNotNull(sessionRefs.commit),
        ),
      )
      .orderBy(asc(sessionRefs.capturedAt), asc(sessionRefs.seq));
    const row = rows.find((r) => r.seq === seq) ?? rows[0];
    return row ? { repo: row.repo, commit: row.commit } : null;
  }

  // The pull request the session's attempt is linked to.
  async feature(sessionId: string): Promise<FeatureFacts | null> {
    const [row] = await this.db
      .select({
        prNumber: features.prNumber,
        state: features.state,
        data: features.data,
      })
      .from(attemptSessions)
      .innerJoin(attempts, eq(attempts.id, attemptSessions.attemptId))
      .innerJoin(features, eq(features.id, attempts.featureId))
      .where(eq(attemptSessions.sessionId, sessionId))
      .limit(1);
    return row ?? null;
  }
}
