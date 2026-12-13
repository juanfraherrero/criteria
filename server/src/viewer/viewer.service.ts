import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { type SQL, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { QueryResult } from 'pg';
import { type Role, summarize } from './summarize.js';

export interface SessionView {
  id: string;
  agent: string;
  externalId: string;
  startedAt: string;
  parentSessionId: string | null;
  host: string | null;
  osUser: string | null;
  events: number;
  subagents: number;
  lastAt: string | null;
  firstPrompt: string | null;
}

export interface EventView {
  installationId: string;
  seq: number;
  subagentId: string | null;
  turnId: string | null;
  callId: string | null;
  source: string;
  type: string;
  capturedAt: string;
  role: Role;
  text: string;
  conversation: boolean;
}

type Row = Record<string, unknown>;

const iso = (v: unknown): string | null =>
  v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null;
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

// Read-only queries for the viewer. Rows are mapped to views: raw payloads
// leave only through event(), one at a time, when someone opens it.
@Injectable()
export class ViewerService {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  private async rows(query: SQL): Promise<Row[]> {
    // One statement, so one result (node-postgres returns an array only for several).
    const result = (await this.db.execute(query)) as
      QueryResult<Row> | QueryResult<Row>[];
    return Array.isArray(result) ? (result[0]?.rows ?? []) : result.rows;
  }

  async sessions(limit: number): Promise<SessionView[]> {
    const rows = await this.rows(sql`
      select s.id, s.agent, s.external_id, s.started_at, s.parent_session_id,
             i.data->>'host' as host, i.data->>'osUser' as os_user,
             st.events, st.subagents, st.last_at,
             (select left(coalesce(e.data->>'prompt', e.data->'hook'->>'prompt'), 200) from events e
               where e.session_id = s.id and e.type in ('UserPromptSubmit', 'prompt-submitted')
               order by e.seq limit 1) as first_prompt
      from sessions s
      join installations i on i.id = s.installation_id
      join lateral (
        select count(*)::int as events, count(distinct subagent_id)::int as subagents, max(captured_at) as last_at
        from events where session_id = s.id
      ) st on true
      order by st.last_at desc nulls last
      limit ${limit}`);
    return rows.map((r) => ({
      id: String(r.id),
      agent: String(r.agent),
      externalId: String(r.external_id),
      startedAt: iso(r.started_at) ?? '',
      parentSessionId: text(r.parent_session_id),
      host: text(r.host),
      osUser: text(r.os_user),
      events: Number(r.events),
      subagents: Number(r.subagents),
      lastAt: iso(r.last_at),
      firstPrompt: text(r.first_prompt),
    }));
  }

  // A session's events after a seq, in the order thought sent them: the page
  // polls with the last seq it has and gets only what's new.
  async events(
    sessionId: string,
    after: number,
    limit: number,
  ): Promise<EventView[]> {
    const rows = await this.rows(sql`
      select installation_id, seq, subagent_id, turn_id, call_id, source, type, captured_at, data
      from events
      where session_id = ${sessionId} and seq > ${after}
      order by seq
      limit ${limit}`);
    return rows.map((r) => {
      const s = summarize(String(r.source), String(r.type), r.data);
      return {
        installationId: String(r.installation_id),
        seq: Number(r.seq),
        subagentId: text(r.subagent_id),
        turnId: text(r.turn_id),
        callId: text(r.call_id),
        source: String(r.source),
        type: String(r.type),
        capturedAt: iso(r.captured_at) ?? '',
        role: s.role,
        text: s.text,
        conversation: s.conversation,
      };
    });
  }

  async event(installationId: string, seq: number): Promise<unknown> {
    const rows = await this.rows(sql`
      select data from events where installation_id = ${installationId} and seq = ${seq}`);
    if (!rows.length) throw new NotFoundException('No such event');
    return rows[0].data;
  }
}
