import { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { events, sessionRefs, sessions } from './../src/db/schema.js';
import { configureApp } from './../src/setup.js';
import { E2E_TOKEN } from './organization.js';

// Needs a migrated database at DATABASE_URL, as criteria_writer (deploy/compose.yaml,
// or CI's service), and a personal API token. Each run uses a new installation, so runs
// don't see each other's rows; the writer can't delete them, by design.
const token = E2E_TOKEN;

describe('App (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  const installation = {
    id: randomUUID(),
    host: 'e2e',
    osUser: 'ci',
    thoughtVersion: 'test',
  };
  const readAt = new Date().toISOString();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(
      module.createNestApplication<NestExpressApplication>(),
    ) as INestApplication<App>;
    await app.init();
    db = app.get(getDrizzleToken());
  });

  afterAll(async () => {
    await app.close();
  });

  const post = (body: unknown, auth = `Bearer ${token}`) =>
    request(app.getHttpServer())
      .post('/v1/events')
      .set('Authorization', auth)
      .send(body as object);

  const batch = {
    installation,
    events: [
      {
        seq: 1,
        agent: 'claude',
        kind: 'hook',
        sessionId: 'e2e-session',
        readAt,
        git: { repo: 'acme/shop', branch: 'feat/export', commit: 'abc123' },
        eval: { of: 'orig-session', side: 'with' },
        payload: {
          session_id: 'e2e-session',
          hook_event_name: 'SessionStart',
          source: 'startup',
        },
      },
      {
        seq: 2,
        agent: 'claude',
        kind: 'transcript',
        sessionId: 'e2e-session',
        turnId: 'p1',
        readAt,
        payload: {
          type: 'assistant',
          timestamp: '2026-12-13T01:00:00.000Z',
          message: {
            content: [
              { type: 'tool_use', id: 'toolu_e2e', name: 'Read', input: {} },
            ],
          },
        },
      },
      {
        seq: 3,
        agent: 'claude',
        kind: 'hook',
        sessionId: 'e2e-session',
        readAt,
        payload: { session_id: 'someone-else', hook_event_name: 'Stop' },
      },
    ],
  };

  it('GET /health answers ok, without a token', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('refuses a missing or wrong token with 401', async () => {
    await request(app.getHttpServer())
      .post('/v1/events')
      .send(batch)
      .expect(401);
    await post(batch, 'Bearer wrong').expect(401);
  });

  it('refuses a malformed envelope with 400, saying where', async () => {
    const res = await post({
      ...batch,
      events: [{ ...batch.events[0], seq: 'one' }],
    }).expect(400);
    expect(JSON.stringify(res.body.message)).toContain('seq');
  });

  it('stores the valid events, the eval marker, and where the session stood in git, and reports the invalid one', async () => {
    const res = await post(batch).expect(200);
    expect(res.body).toEqual({
      accepted: 2,
      duplicates: 0,
      rejected: [
        {
          seq: 3,
          issues: [
            expect.stringContaining("doesn't match the envelope's sessionId"),
          ],
        },
      ],
    });

    const rows = await db
      .select()
      .from(events)
      .where(eq(events.installationId, installation.id));
    expect(
      rows.map((r) => [r.seq, r.source, r.type, r.turnId, r.callId]),
    ).toEqual(
      expect.arrayContaining([
        [1, 'claude.hook', 'SessionStart', null, null],
        [2, 'claude.transcript', 'assistant', 'p1', 'toolu_e2e'],
      ]),
    );
    const [session] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.installationId, installation.id));
    expect(session).toMatchObject({
      agent: 'claude',
      externalId: 'e2e-session',
      data: { eval: { of: 'orig-session', side: 'with' } }, // the replay marker
    });
    expect(session.startedAt).toEqual(new Date('2026-12-13T01:00:00.000Z')); // the earliest captured_at

    // The hook that carried git left where the session stood.
    const refs = await db
      .select()
      .from(sessionRefs)
      .where(eq(sessionRefs.installationId, installation.id));
    expect(refs).toEqual([
      expect.objectContaining({
        seq: 1,
        sessionId: session.id,
        repo: 'acme/shop',
        branch: 'feat/export',
        commit: 'abc123',
      }),
    ]);
  });

  it('stores a payload with U+0000 in it, replaced', async () => {
    const res = await post({
      installation,
      events: [
        {
          seq: 50,
          agent: 'claude',
          kind: 'hook',
          sessionId: 'e2e-session',
          readAt,
          payload: {
            session_id: 'e2e-session',
            hook_event_name: 'PostToolUse',
            tool_response: { stdout: 'bin\u0000ary' },
          },
        },
      ],
    }).expect(200);
    expect(res.body).toMatchObject({ accepted: 1 });
    const [row] = await db
      .select()
      .from(events)
      .where(
        and(eq(events.installationId, installation.id), eq(events.seq, 50)),
      );
    expect(row.data).toMatchObject({
      tool_response: { stdout: 'bin\uFFFDary' },
    });
  });

  it('stores nothing twice when Criteria retries', async () => {
    const res = await post(batch).expect(200);
    expect(res.body).toMatchObject({ accepted: 0, duplicates: 2 });
  });

  it('refuses a body over 10 MB with 413', async () => {
    const big = {
      ...batch,
      events: [
        {
          ...batch.events[0],
          seq: 9,
          payload: { x: 'a'.repeat(11 * 1024 * 1024) },
        },
      ],
    };
    await post(big).expect(413);
  });
});
