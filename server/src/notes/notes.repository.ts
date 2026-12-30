import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  embeddings,
  noteDeliveries,
  noteVotes,
  notes,
  users,
} from '../db/schema.js';
import { REPO_TTL_MS, SWARM_TTL_MS } from './notes.logic.js';

export type NoteRow = typeof notes.$inferSelect & { author: string | null };
export type NewNote = typeof notes.$inferInsert;

const columns = {
  id: notes.id,
  organizationId: notes.organizationId,
  repo: notes.repo,
  clientId: notes.clientId,
  swarm: notes.swarm,
  installationId: notes.installationId,
  sessionExternal: notes.sessionExternal,
  agent: notes.agent,
  authorId: notes.authorId,
  kind: notes.kind,
  text: notes.text,
  normalized: notes.normalized,
  files: notes.files,
  commit: notes.commit,
  branch: notes.branch,
  scope: notes.scope,
  confirmations: notes.confirmations,
  refutations: notes.refutations,
  rediscoveries: notes.rediscoveries,
  status: notes.status,
  createdAt: notes.createdAt,
  expiresAt: notes.expiresAt,
  rev: notes.rev,
  author: users.login,
};

// The live notes' queries. Counters change in one UPDATE each (never read,
// add, write), and every change takes a new rev from notes_rev_seq so clients
// pulling by cursor see it.
@Injectable()
export class NotesRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  private select() {
    return this.db
      .select(columns)
      .from(notes)
      .leftJoin(users, eq(users.id, notes.authorId));
  }

  async byIdOrClientId(repoOrg: string, id: string): Promise<NoteRow | null> {
    const isUuid = /^[0-9a-f-]{36}$/i.test(id);
    const [row] = await this.select()
      .where(
        and(
          eq(notes.organizationId, repoOrg),
          isUuid
            ? or(eq(notes.id, id), eq(notes.clientId, id))
            : eq(notes.clientId, id),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async byClientId(clientId: string): Promise<NoteRow | null> {
    const [row] = await this.select()
      .where(eq(notes.clientId, clientId))
      .limit(1);
    return row ?? null;
  }

  async byId(id: string): Promise<NoteRow> {
    const [row] = await this.select().where(eq(notes.id, id)).limit(1);
    return row;
  }

  // A live note of the repo with the same normalized text.
  async sameText(repo: string, normalized: string): Promise<NoteRow | null> {
    const [row] = await this.select()
      .where(
        and(
          eq(notes.repo, repo),
          eq(notes.normalized, normalized),
          eq(notes.status, 'active'),
          gt(notes.expiresAt, sql`now()`),
        ),
      )
      .orderBy(asc(notes.createdAt))
      .limit(1);
    return row ?? null;
  }

  // The live note of the repo closest in meaning, with its similarity.
  async closest(
    repo: string,
    vector: number[],
    model: string,
  ): Promise<{ id: string; similarity: number } | null> {
    const v = `[${vector.join(',')}]`;
    const res = await this.db.execute<{ id: string; similarity: number }>(sql`
      select n.id, 1 - (e.embedding <=> ${v}::vector) as similarity
      from ${notes} n join ${embeddings} e
        on e.subject_type = 'note' and e.subject_id = n.id and e.model = ${model}
      where n.repo = ${repo} and n.status = 'active' and n.expires_at > now()
      order by e.embedding <=> ${v}::vector limit 1`);
    return res.rows[0] ?? null;
  }

  async saveEmbedding(
    noteId: string,
    model: string,
    text: string,
    vector: number[],
  ): Promise<void> {
    await this.db
      .insert(embeddings)
      .values({
        subjectType: 'note',
        subjectId: noteId,
        kind: 'note',
        model,
        text,
        embedding: vector,
      })
      .onConflictDoNothing();
  }

  async writtenBy(installationId: string, session: string): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(notes)
      .where(
        and(
          eq(notes.installationId, installationId),
          eq(notes.sessionExternal, session),
        ),
      );
    return r.n;
  }

  // Inserts unless the clientId is known; returns the stored row either way.
  async insert(n: NewNote): Promise<NoteRow> {
    await this.db.insert(notes).values(n).onConflictDoNothing();
    return (await this.byClientId(n.clientId)) as NoteRow;
  }

  async wasShown(
    noteId: string,
    installationId: string,
    session: string,
  ): Promise<boolean> {
    const [r] = await this.db
      .select({ one: sql<number>`1` })
      .from(noteDeliveries)
      .where(
        and(
          eq(noteDeliveries.noteId, noteId),
          eq(noteDeliveries.installationId, installationId),
          eq(noteDeliveries.sessionExternal, session),
        ),
      )
      .limit(1);
    return !!r;
  }

  // Records a session's vote once; true when it is new.
  async addVote(
    noteId: string,
    voter: string,
    vote: 'confirm' | 'refute',
    reason: string,
  ): Promise<boolean> {
    const res = await this.db
      .insert(noteVotes)
      .values({ noteId, voter, vote, reason: reason || null })
      .onConflictDoNothing()
      .returning({ noteId: noteVotes.noteId });
    return res.length > 0;
  }

  // The counters after a vote, in one statement (notes.logic.ts afterVote).
  async applyVote(
    noteId: string,
    vote: 'confirm' | 'refute',
    rediscovery = false,
  ): Promise<void> {
    const confirm = vote === 'confirm' ? 1 : 0;
    const refute = vote === 'refute' ? 1 : 0;
    const ttl = sql`(case when ${notes.scope} = 'repo' then ${REPO_TTL_MS}::bigint else ${SWARM_TTL_MS}::bigint end) * interval '1 millisecond'`;
    await this.db
      .update(notes)
      .set({
        confirmations: sql`${notes.confirmations} + ${confirm}`,
        refutations: sql`${notes.refutations} + ${refute}`,
        rediscoveries: sql`${notes.rediscoveries} + ${rediscovery ? 1 : 0}`,
        expiresAt: confirm
          ? sql`greatest(${notes.expiresAt}, now() + ${ttl})`
          : notes.expiresAt,
        status: sql`case when ${notes.refutations} + ${refute} >= 2
          or ${notes.refutations} + ${refute} > ${notes.confirmations} + ${confirm}
          then 'refuted' else ${notes.status} end`,
        rev: sql`nextval('notes_rev_seq')`,
      })
      .where(eq(notes.id, noteId));
  }

  async addDeliveries(
    rows: {
      noteId: string;
      installationId: string;
      sessionExternal: string;
      deliveredAt: Date;
    }[],
  ): Promise<number> {
    if (!rows.length) return 0;
    const res = await this.db
      .insert(noteDeliveries)
      .values(rows)
      .onConflictDoNothing()
      .returning({ noteId: noteDeliveries.noteId });
    return res.length;
  }

  // clientId or id → id, for the notes of an organization.
  async resolve(
    organizationId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!ids.length) return out;
    const uuids = ids.filter((i) => /^[0-9a-f-]{36}$/i.test(i));
    const rows = await this.db
      .select({ id: notes.id, clientId: notes.clientId })
      .from(notes)
      .where(
        and(
          eq(notes.organizationId, organizationId),
          uuids.length
            ? or(inArray(notes.clientId, ids), inArray(notes.id, uuids))
            : inArray(notes.clientId, ids),
        ),
      );
    for (const r of rows) {
      out.set(r.clientId, r.id);
      out.set(r.id, r.id);
    }
    return out;
  }

  // Changes since a cursor, refuted and expired included (clients drop them).
  async since(repo: string, rev: number, limit: number): Promise<NoteRow[]> {
    return this.select()
      .where(and(eq(notes.repo, repo), gt(notes.rev, rev)))
      .orderBy(asc(notes.rev))
      .limit(limit);
  }

  async live(repo: string, limit = 500): Promise<NoteRow[]> {
    return this.select()
      .where(
        and(
          eq(notes.repo, repo),
          eq(notes.status, 'active'),
          gt(notes.expiresAt, sql`now()`),
        ),
      )
      .orderBy(desc(notes.createdAt))
      .limit(limit);
  }

  async vectors(ids: string[], model: string): Promise<Map<string, number[]>> {
    const out = new Map<string, number[]>();
    if (!ids.length) return out;
    const rows = await this.db
      .select({ id: embeddings.subjectId, v: embeddings.embedding })
      .from(embeddings)
      .where(
        and(
          eq(embeddings.subjectType, 'note'),
          eq(embeddings.model, model),
          inArray(embeddings.subjectId, ids),
        ),
      );
    for (const r of rows) out.set(r.id, r.v);
    return out;
  }

  async recent(repo: string, limit = 200): Promise<NoteRow[]> {
    return this.select()
      .where(eq(notes.repo, repo))
      .orderBy(desc(notes.createdAt))
      .limit(limit);
  }

  async stats(repo: string) {
    const res = await this.db.execute<{
      notes: number;
      deliveries: number;
      confirmations: number;
      refutations: number;
      rediscoveries: number;
      refuted: number;
      live: number;
    }>(sql`
      select count(*)::int as notes,
        coalesce(sum(confirmations), 0)::int as confirmations,
        coalesce(sum(refutations), 0)::int as refutations,
        coalesce(sum(rediscoveries), 0)::int as rediscoveries,
        count(*) filter (where status = 'refuted')::int as refuted,
        count(*) filter (where status = 'active' and expires_at > now())::int as live,
        (select count(*)::int from ${noteDeliveries} d join ${notes} m on m.id = d.note_id
          where m.repo = ${repo}) as deliveries
      from ${notes} where repo = ${repo}`);
    return res.rows[0];
  }
}
