import { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AuthService } from './../src/auth/auth.service.js';
import { configureApp } from './../src/setup.js';
import { E2E_ORGANIZATION, E2E_TOKEN, claimRepo } from './organization.js';

// Live notes end to end (docs/live-notes.md): agents write notes, other
// machines pull them by cursor, duplicates merge (and count as rediscoveries
// when the author hadn't been shown the note), votes decide how long a note
// lives, and another organization sees none of it. Needs DATABASE_URL.
const tag = randomUUID().slice(0, 8);
const repo = `acme/notes-${tag}`;

describe('Live notes (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let outsider: string; // a token of another organization
  const instA = randomUUID();
  const instB = randomUUID();
  const server = () => request(app.getHttpServer());
  const bearer = (t = E2E_TOKEN) => ({ Authorization: `Bearer ${t}` });
  const note = (over: Record<string, unknown> = {}) => ({
    clientId: randomUUID(),
    repo,
    agent: 'claude',
    sessionId: `sa-${tag}`,
    installationId: instA,
    kind: 'pitfall',
    text: 'make test needs DOCKER_HOST set',
    files: ['Makefile'],
    commit: 'a'.repeat(40),
    branch: 'feat/export',
    scope: 'swarm',
    ...over,
  });

  beforeAll(async () => {
    process.env.UI_SESSION_SECRET = 'n'.repeat(48);
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(
      module.createNestApplication<NestExpressApplication>(),
    ) as INestApplication<App>;
    await app.init();
    db = app.get(getDrizzleToken());
    await claimRepo(db, repo);
    const auth = app.get(AuthService);
    const org = await auth.createOrganization({
      name: `Outsiders ${tag}`,
      githubOwners: [`outsiders-${tag}`],
    });
    const user = await auth.addMember(org.id, `eve-${tag}`, 'owner');
    outsider = (await auth.issueToken(user.id, org.id, 'e2e')).token;
  });

  afterAll(async () => {
    await app.close();
  });

  it('stores a note, idempotent on clientId, and serves it by cursor', async () => {
    const body = note();
    const first = await server()
      .post('/v1/notes')
      .set(bearer())
      .send(body)
      .expect(200);
    expect(first.body.merged).toBe(false);
    expect(first.body.note).toMatchObject({
      clientId: body.clientId,
      repo,
      kind: 'pitfall',
      status: 'active',
      confirmations: 0,
      author: 'e2e-owner',
      sessionId: body.sessionId,
    });
    const again = await server()
      .post('/v1/notes')
      .set(bearer())
      .send(body)
      .expect(200);
    expect(again.body.note.id).toBe(first.body.note.id);

    const all = await server()
      .get('/v1/notes')
      .query({ repo, since: 0 })
      .set(bearer())
      .expect(200);
    expect(all.body.notes.map((n: { id: string }) => n.id)).toEqual([
      first.body.note.id,
    ]);
    expect(all.body.cursor).toBe(first.body.note.rev);
    const none = await server()
      .get('/v1/notes')
      .query({ repo, since: all.body.cursor })
      .set(bearer())
      .expect(200);
    expect(none.body.notes).toEqual([]);
  });

  it('merges a rediscovered note, counting a rediscovery only if it was not shown', async () => {
    const original = (
      await server()
        .post('/v1/notes')
        .set(bearer())
        .send(note({ text: 'Seed data needs `make seed`!' }))
        .expect(200)
    ).body.note;
    // Session B was shown the note; session C wasn't.
    await server()
      .post('/v1/notes/deliveries')
      .set(bearer())
      .send({
        installationId: instB,
        items: [
          {
            noteId: original.clientId,
            sessionId: `sb-${tag}`,
            at: new Date().toISOString(),
          },
        ],
      })
      .expect(200, { stored: 1 });
    const fromB = await server()
      .post('/v1/notes')
      .set(bearer())
      .send(
        note({
          text: 'seed data needs make seed',
          installationId: instB,
          sessionId: `sb-${tag}`,
        }),
      )
      .expect(200);
    expect(fromB.body.merged).toBe(true);
    expect(fromB.body.note).toMatchObject({
      id: original.id,
      confirmations: 1,
      rediscoveries: 0,
    });
    const fromC = await server()
      .post('/v1/notes')
      .set(bearer())
      .send(
        note({
          text: 'SEED DATA needs make seed.',
          installationId: instB,
          sessionId: `sc-${tag}`,
        }),
      )
      .expect(200);
    expect(fromC.body.note).toMatchObject({
      id: original.id,
      confirmations: 2,
      rediscoveries: 1,
    });
    expect(fromC.body.note.rev).toBeGreaterThan(original.rev);
  });

  it('applies one vote per session: confirmations extend, refutations bury', async () => {
    const n = (
      await server()
        .post('/v1/notes')
        .set(bearer())
        .send(note({ text: `staging is read-only ${tag}` }))
        .expect(200)
    ).body.note;
    const vote = (sessionId: string, v: string) =>
      server()
        .post(`/v1/notes/${n.clientId}/vote`)
        .set(bearer())
        .send({ vote: v, installationId: instB, sessionId });
    const confirmed = (await vote(`v1-${tag}`, 'confirm').expect(200)).body
      .note;
    expect(confirmed.confirmations).toBe(1);
    expect(new Date(confirmed.expiresAt).getTime()).toBeGreaterThanOrEqual(
      new Date(n.expiresAt).getTime(),
    );
    await vote(`v1-${tag}`, 'confirm').expect(200); // same session: no double count
    const twice = (await vote(`v1-${tag}`, 'confirm').expect(200)).body.note;
    expect(twice.confirmations).toBe(1);
    await vote(`v2-${tag}`, 'refute').expect(200);
    const buried = (await vote(`v3-${tag}`, 'refute').expect(200)).body.note;
    expect(buried.status).toBe('refuted');
    expect(buried.rev).toBeGreaterThan(n.rev);
    await server()
      .post(`/v1/notes/${randomUUID()}/vote`)
      .set(bearer())
      .send({ vote: 'confirm', installationId: instB, sessionId: 'x' })
      .expect(404);
  });

  it('searches by words and files, leaving out refuted notes', async () => {
    await server()
      .post('/v1/notes')
      .set(bearer())
      .send(
        note({
          text: 'orders CSV export tests need TZ=UTC',
          files: ['internal/orders/export.go'],
        }),
      )
      .expect(200);
    const res = await server()
      .post('/v1/notes/search')
      .set(bearer())
      .send({ repo, query: 'orders export timezone' })
      .expect(200);
    expect(res.body.notes[0].text).toBe('orders CSV export tests need TZ=UTC');
    const byFile = await server()
      .post('/v1/notes/search')
      .set(bearer())
      .send({ repo, query: 'zzz', files: ['internal/orders/export.go'] })
      .expect(200);
    expect(byFile.body.notes).toHaveLength(1);
    const refuted = await server()
      .post('/v1/notes/search')
      .set(bearer())
      .send({ repo, query: 'staging read-only' })
      .expect(200);
    expect(refuted.body.notes).toEqual([]);
  });

  it('validates notes and hides them from other organizations', async () => {
    await server()
      .post('/v1/notes')
      .set(bearer())
      .send(note({ kind: 'gossip' }))
      .expect(400);
    await server()
      .post('/v1/notes')
      .set(bearer())
      .send(note({ text: 'x'.repeat(601) }))
      .expect(400);
    await server().post('/v1/notes').send(note()).expect(401);
    await server()
      .post('/v1/notes')
      .set(bearer(outsider))
      .send(note())
      .expect(404);
    await server()
      .get('/v1/notes')
      .query({ repo, since: 0 })
      .set(bearer(outsider))
      .expect(404);
    await server()
      .post('/v1/notes/search')
      .set(bearer(outsider))
      .send({ repo, query: 'make' })
      .expect(404);
  });

  it('limits how much one session writes', async () => {
    const sessionId = `flood-${tag}`;
    for (let i = 0; i < 10; i++) {
      await server()
        .post('/v1/notes')
        .set(bearer())
        .send(note({ sessionId, text: `flood note number ${i} ${tag}` }))
        .expect(200);
    }
    await server()
      .post('/v1/notes')
      .set(bearer())
      .send(note({ sessionId, text: `one too many ${tag}` }))
      .expect(429);
  });

  it('shows the notes and their counters in the UI', async () => {
    const login = await server()
      .post('/ui/login')
      .send({ password: E2E_TOKEN })
      .expect(204);
    const cookie = String(login.headers['set-cookie']).split(';')[0];
    const list = await server()
      .get('/ui/api/notes')
      .query({ repo })
      .set('Cookie', cookie)
      .expect(200);
    expect(list.body.notes.length).toBeGreaterThanOrEqual(4);
    const stats = await server()
      .get('/ui/api/notes/stats')
      .query({ repo })
      .set('Cookie', cookie)
      .expect(200);
    expect(stats.body).toMatchObject({
      repo,
      rediscoveries: 1,
      refuted: 1,
    });
    expect(stats.body.notes).toBeGreaterThanOrEqual(4);
    expect(stats.body.deliveries).toBeGreaterThanOrEqual(1);
    expect(stats.body.confirmations).toBeGreaterThanOrEqual(3);
    expect(E2E_ORGANIZATION).toBeTruthy();
  });
});
