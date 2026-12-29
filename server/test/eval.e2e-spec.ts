import { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import {
  attempts,
  attemptSessions,
  features,
  sessions,
} from './../src/db/schema.js';
import { DEFAULT_ORGANIZATION } from './../src/auth/principal.js';
import { configureApp } from './../src/setup.js';

// Needs a migrated database, as criteria_writer (see app.e2e-spec.ts).
const token = process.env.INGEST_TOKEN!;
const repo = `acme/eval-${randomUUID().slice(0, 8)}`;
const sid = `s-${randomUUID()}`;

describe('GET /v1/eval/seed (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  const auth = `Bearer ${token}`;
  const seed = (id: string, a: string | null = auth) => {
    const r = request(app.getHttpServer()).get(`/v1/eval/seed/${id}`);
    return a ? r.set('Authorization', a) : r;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(
      module.createNestApplication<NestExpressApplication>(),
    ) as INestApplication<App>;
    await app.init();
    db = app.get(getDrizzleToken());

    const installation = {
      id: randomUUID(),
      host: 'e2e',
      osUser: 'ci',
      thoughtVersion: 'test',
    };
    const hook = (seq: number, prompt: string, commit: string) => ({
      seq,
      agent: 'claude',
      kind: 'hook',
      sessionId: sid,
      readAt: `2026-12-13T10:00:0${seq}Z`,
      git: { repo, branch: 'feat/x', commit },
      payload: {
        session_id: sid,
        hook_event_name: 'UserPromptSubmit',
        prompt,
      },
    });
    await request(app.getHttpServer())
      .post('/v1/events')
      .set('Authorization', auth)
      .send({
        installation,
        events: [
          hook(1, '<task-notification>x</task-notification>', 'a'.repeat(40)),
          hook(2, 'add an export button', 'b'.repeat(40)),
          hook(3, 'and make it blue', 'c'.repeat(40)),
        ],
      })
      .expect(200);

    // A merged pull request linked to the session's attempt.
    const [feature] = await db
      .insert(features)
      .values({
        organizationId: DEFAULT_ORGANIZATION,
        repo,
        prNumber: 12,
        title: 'Export',
        state: 'merged',
        headBranch: 'feat/x',
        data: {
          mergeCommit: 'd'.repeat(40),
          files: [
            { path: 'src/table.tsx' },
            { path: 'src/table.spec.tsx' },
            { path: 'internal/x/x_test.go' },
          ],
        },
      })
      .returning({ id: features.id });
    const [attempt] = await db
      .insert(attempts)
      .values({
        organizationId: DEFAULT_ORGANIZATION,
        repo,
        branch: 'feat/x',
        featureId: feature.id,
        outcome: 'merged',
      })
      .returning({ id: attempts.id });
    const [session] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.externalId, sid));
    await db
      .insert(attemptSessions)
      .values({ attemptId: attempt.id, sessionId: session.id });
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns the repo, the commit and prompt of the first developer prompt, and the merged feature', async () => {
    const res = await seed(sid).expect(200);
    expect(res.body).toEqual({
      sessionId: sid,
      repo,
      baseCommit: 'b'.repeat(40),
      prompt: 'add an export button',
      adviceBlock: null,
      feature: {
        prNumber: 12,
        merged: true,
        mergeCommit: 'd'.repeat(40),
        testFiles: ['src/table.spec.tsx', 'internal/x/x_test.go'],
      },
    });
  });

  it('answers 404 for an unknown session', async () => {
    await seed(`nope-${randomUUID()}`).expect(404);
  });

  it('needs the ingest token', async () => {
    await seed(sid, null).expect(401);
    await seed(sid, 'Bearer wrong').expect(401);
  });
});
