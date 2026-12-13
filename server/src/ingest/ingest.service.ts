import { Injectable } from '@nestjs/common';
import { sessionId } from './ids.js';
import type { IngestBatch, IngestResult } from './ingest.schemas.js';
import {
  DEFAULT_WORKSPACE,
  type EventRow,
  IngestRepository,
  type RefRow,
  type SessionRow,
} from './ingest.repository.js';
import { withoutNul } from './sanitize.js';
import { parseEvent } from './sources.js';

@Injectable()
export class IngestService {
  constructor(private readonly repository: IngestRepository) {}

  // Reads each event through its source's schema: the valid ones are stored,
  // the rest come back with their issues, so one bad event never holds back a batch.
  async ingest(batch: IngestBatch): Promise<IngestResult> {
    const { installation } = batch;
    const rejected: IngestResult['rejected'] = [];
    const rows: EventRow[] = [];
    const refs: RefRow[] = [];
    const sessionsById = new Map<string, SessionRow>();

    for (const event of batch.events) {
      const parsed = parseEvent(event);
      if (!parsed.ok) {
        rejected.push({ seq: event.seq, issues: parsed.issues });
        continue;
      }
      const p = parsed.value;
      const session = sessionId(installation.id, event.agent, event.sessionId);
      const known = sessionsById.get(session);
      if (!known) {
        sessionsById.set(session, {
          id: session,
          installationId: installation.id,
          agent: event.agent,
          externalId: event.sessionId,
          startedAt: p.capturedAt,
        });
      } else if (p.capturedAt < known.startedAt) {
        known.startedAt = p.capturedAt;
      }
      // An evaluation replay's marker (SessionStart / prompt hooks): kept in
      // the session's data. Sessions are insert-only, so a session stored by an
      // earlier batch keeps what it had.
      if (event.eval) {
        const s = sessionsById.get(session)!;
        s.data = { ...(s.data as object | null), eval: event.eval };
      }
      rows.push({
        installationId: installation.id,
        seq: event.seq,
        sessionId: session,
        subagentId: p.subagentId,
        turnId: p.turnId,
        callId: p.callId,
        source: p.source,
        type: p.type,
        version: p.version,
        capturedAt: p.capturedAt,
        data: withoutNul(event.payload) as EventRow['data'],
      });
      const git = event.git;
      if (git && (git.repo || git.branch || git.commit)) {
        refs.push({
          installationId: installation.id,
          seq: event.seq,
          sessionId: session,
          capturedAt: p.capturedAt,
          repo: git.repo ?? null,
          branch: git.branch ?? null,
          commit: git.commit ?? null,
          subagentId: p.subagentId ?? null,
        });
      }
    }

    const accepted = await this.repository.append(
      {
        id: installation.id,
        workspaceId: DEFAULT_WORKSPACE,
        data: {
          host: installation.host,
          osUser: installation.osUser,
          thoughtVersion: installation.thoughtVersion,
        },
      },
      [...sessionsById.values()],
      rows,
      refs,
    );
    return { accepted, duplicates: rows.length - accepted, rejected };
  }
}
