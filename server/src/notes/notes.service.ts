import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EMBEDDER,
  EMBEDDING_MODEL,
  type Embedder,
} from '../analysis/voyage.js';
import type { Principal } from '../auth/principal.js';
import {
  DUPLICATE_SIMILARITY,
  MAX_WRITES_PER_SESSION,
  expiryOf,
  normalizeForDedupe,
  rankNotes,
} from './notes.logic.js';
import { type NoteRow, NotesRepository } from './notes.repository.js';
import type {
  Deliveries,
  PullQuery,
  SearchNotes,
  VoteNote,
  WriteNote,
} from './notes.schemas.js';

// What clients see of a note (the Go client's notes.Note).
export interface NoteView {
  id: string;
  clientId: string;
  repo: string;
  swarm: string;
  kind: string;
  text: string;
  files: string[];
  commit: string;
  branch: string;
  scope: string;
  agent: string;
  sessionId: string;
  author: string;
  confirmations: number;
  refutations: number;
  rediscoveries: number;
  status: string;
  createdAt: string;
  expiresAt: string;
  rev: number;
}

export function view(n: NoteRow): NoteView {
  return {
    id: n.id,
    clientId: n.clientId,
    repo: n.repo,
    swarm: n.swarm ?? '',
    kind: n.kind,
    text: n.text,
    files: n.files,
    commit: n.commit ?? '',
    branch: n.branch ?? '',
    scope: n.scope,
    agent: n.agent,
    sessionId: n.sessionExternal,
    author: n.author ?? '',
    confirmations: n.confirmations,
    refutations: n.refutations,
    rediscoveries: n.rediscoveries,
    status: n.status,
    createdAt: n.createdAt.toISOString(),
    expiresAt: n.expiresAt.toISOString(),
    rev: n.rev,
  };
}

const voter = (installationId: string, session: string) =>
  `${installationId}:${session}`;

@Injectable()
export class NotesService {
  private readonly log = new Logger(NotesService.name);

  constructor(
    private readonly repo: NotesRepository,
    @Inject(EMBEDDER) private readonly embedder: Embedder | null,
  ) {}

  // A new note, or a confirmation of the live note that already says it
  // (a rediscovery when the writer's session was never shown it).
  async write(
    p: Principal,
    w: WriteNote,
  ): Promise<{ note: NoteView; merged: boolean }> {
    const known = await this.repo.byClientId(w.clientId);
    if (known) {
      if (known.organizationId !== p.organizationId)
        throw new NotFoundException('no such note');
      return { note: view(known), merged: false };
    }
    const normalized = normalizeForDedupe(w.text);
    const vector = await this.embed(w.text, 'document');
    let twin = await this.repo.sameText(w.repo, normalized);
    if (!twin && vector) {
      const near = await this.repo.closest(w.repo, vector, EMBEDDING_MODEL);
      if (near && near.similarity >= DUPLICATE_SIMILARITY)
        twin = await this.repo.byId(near.id);
    }
    if (twin) return { note: await this.merge(twin, w), merged: true };

    if (
      (await this.repo.writtenBy(w.installationId, w.sessionId)) >=
      MAX_WRITES_PER_SESSION
    )
      throw new HttpException(
        `a session may write ${MAX_WRITES_PER_SESSION} notes: keep them for real discoveries`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const row = await this.repo.insert({
      organizationId: p.organizationId,
      repo: w.repo,
      clientId: w.clientId,
      swarm: w.swarm || null,
      installationId: w.installationId,
      sessionExternal: w.sessionId,
      agent: w.agent,
      authorId: p.userId,
      kind: w.kind,
      text: w.text,
      normalized,
      files: w.files,
      commit: w.commit || null,
      branch: w.branch || null,
      scope: w.scope,
      expiresAt: expiryOf(w.scope, new Date()),
    });
    if (vector)
      await this.repo.saveEmbedding(row.id, EMBEDDING_MODEL, w.text, vector);
    return { note: view(row), merged: false };
  }

  private async merge(twin: NoteRow, w: WriteNote): Promise<NoteView> {
    const sameSession =
      twin.installationId === w.installationId &&
      twin.sessionExternal === w.sessionId;
    if (
      !sameSession &&
      (await this.repo.addVote(
        twin.id,
        voter(w.installationId, w.sessionId),
        'confirm',
        'rewrote it',
      ))
    ) {
      const shown = await this.repo.wasShown(
        twin.id,
        w.installationId,
        w.sessionId,
      );
      await this.repo.applyVote(twin.id, 'confirm', !shown);
    }
    return view(await this.repo.byId(twin.id));
  }

  async vote(p: Principal, id: string, v: VoteNote): Promise<NoteView> {
    const n = await this.repo.byIdOrClientId(p.organizationId, id);
    if (!n) throw new NotFoundException(`no note ${id}`);
    if (
      await this.repo.addVote(
        n.id,
        voter(v.installationId, v.sessionId),
        v.vote,
        v.reason,
      )
    )
      await this.repo.applyVote(n.id, v.vote);
    return view(await this.repo.byId(n.id));
  }

  async deliveries(p: Principal, d: Deliveries): Promise<number> {
    const ids = await this.repo.resolve(
      p.organizationId,
      d.items.map((i) => i.noteId),
    );
    const seen = new Set<string>();
    const rows = [];
    for (const i of d.items) {
      const noteId = ids.get(i.noteId);
      const key = `${noteId}:${i.sessionId}`;
      if (!noteId || seen.has(key)) continue;
      seen.add(key);
      rows.push({
        noteId,
        installationId: d.installationId,
        sessionExternal: i.sessionId,
        deliveredAt: i.at,
      });
    }
    return this.repo.addDeliveries(rows);
  }

  async pull(q: PullQuery): Promise<{ notes: NoteView[]; cursor: number }> {
    const rows = await this.repo.since(q.repo, q.since, q.limit);
    return {
      notes: rows.map(view),
      cursor: rows.length ? rows[rows.length - 1].rev : q.since,
    };
  }

  async search(s: SearchNotes): Promise<NoteView[]> {
    const live = await this.repo.live(s.repo);
    let vectors: { query: number[]; notes: Map<string, number[]> } | undefined;
    const q = await this.embed(s.query, 'query');
    if (q)
      vectors = {
        query: q,
        notes: await this.repo.vectors(
          live.map((n) => n.id),
          EMBEDDING_MODEL,
        ),
      };
    return rankNotes(live, s.query, s.files, vectors)
      .slice(0, s.limit)
      .map(view);
  }

  async list(repo: string): Promise<NoteView[]> {
    return (await this.repo.recent(repo)).map(view);
  }

  async stats(repo: string) {
    return { repo, ...(await this.repo.stats(repo)) };
  }

  // Embeddings are an improvement, never a requirement: without a key or with
  // Voyage down, duplicates are spotted by text and search ranks by words.
  private async embed(
    text: string,
    kind: 'document' | 'query',
  ): Promise<number[] | null> {
    if (!this.embedder) return null;
    try {
      const [v] = await this.embedder.embed([text], kind);
      return v ?? null;
    } catch (err) {
      this.log.warn(`notes: no embedding (${(err as Error).message})`);
      return null;
    }
  }
}
