import { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { attempts, attemptSessions, features } from './../src/db/schema.js';
import { configureApp } from './../src/setup.js';

// Needs a migrated database, as thought_writer (see app.e2e-spec.ts). GitHub
// is a local fake. Each run uses its own repo name, so runs don't collide.
const token = process.env.INGEST_TOKEN!;
const repo = `acme/shop-${randomUUID().slice(0, 8)}`;

const pull = (
  number: number,
  branch: string,
  state: 'open' | 'closed',
  merged: boolean,
) => ({
  number,
  title: `PR ${number}`,
  body: 'body',
  state,
  html_url: `https://github.com/${repo}/pull/${number}`,
  merged_at: merged ? '2026-12-13T12:00:00Z' : null,
  closed_at: state === 'closed' ? '2026-12-13T12:00:00Z' : null,
  updated_at: '2026-12-13T12:00:00Z',
  head: { ref: branch, sha: 'h', repo: { full_name: repo } },
  base: { ref: 'main', sha: 'b' },
});

describe('Analysis sync (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let github: Server;
  let fileCalls = 0;
  const saved = { ...process.env };

  beforeAll(async () => {
    github = createServer((req, res) => {
      const path = req.url!.split('?')[0];
      const send = (body: unknown) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(body));
      };
      if (path === `/repos/${repo}`) return send({ default_branch: 'main' });
      if (path === `/repos/${repo}/pulls`)
        return send(
          [
            pull(1, 'feat/export-ana', 'closed', true),
            pull(2, 'feat/export-bob', 'closed', false),
            pull(3, 'feat/fork', 'open', false),
          ].map((p, i) =>
            i === 2
              ? {
                  ...p,
                  head: { ...p.head, repo: { full_name: 'someone/fork' } },
                }
              : p,
          ),
        );
      if (path.endsWith('/files')) {
        fileCalls++;
        return send([
          {
            filename: 'src/table.tsx',
            status: 'modified',
            additions: 3,
            deletions: 1,
          },
        ]);
      }
      res.statusCode = 404;
      res.end('{}');
    });
    await new Promise<void>((r) => github.listen(0, '127.0.0.1', r));
    process.env.GITHUB_TOKEN = 'g'.repeat(40);
    process.env.GITHUB_API_URL = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;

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
    github.close();
    process.env = saved;
  });

  const auth = `Bearer ${token}`;

  // Three sessions: two on branches with pull requests, one on a branch
  // without, last active long ago; one also on main, which isn't an attempt.
  it('links sessions to pull requests by branch', async () => {
    const installation = {
      id: randomUUID(),
      host: 'e2e',
      osUser: 'ci',
      thoughtVersion: 'test',
    };
    const prompt = (seq: number, session: string, branch: string) => ({
      seq,
      agent: 'claude',
      kind: 'hook',
      sessionId: session,
      readAt: '2026-12-13T10:00:00Z',
      git: { repo, branch, commit: 'c'.repeat(40) },
      payload: {
        session_id: session,
        hook_event_name: 'UserPromptSubmit',
        prompt: 'add an export button',
      },
    });
    await request(app.getHttpServer())
      .post('/v1/events')
      .set('Authorization', auth)
      .send({
        installation,
        events: [
          prompt(1, 'ana', 'feat/export-ana'),
          prompt(2, 'bob', 'feat/export-bob'),
          prompt(3, 'cyd', 'feat/export-cyd'),
          prompt(4, 'cyd', 'main'),
        ],
      })
      .expect(200);

    const res = await request(app.getHttpServer())
      .post('/v1/analysis/sync')
      .set('Authorization', auth)
      .send({ repo })
      .expect(200);
    expect(res.body).toEqual({
      repo,
      defaultBranch: 'main',
      features: { total: 2, merged: 1, closed: 1, open: 0 },
      attempts: { merged: 1, closed: 1, abandoned: 1, in_progress: 0 },
    });

    const rows = await db
      .select({
        branch: attempts.branch,
        outcome: attempts.outcome,
        pr: features.prNumber,
      })
      .from(attempts)
      .leftJoin(features, eq(features.id, attempts.featureId))
      .where(eq(attempts.repo, repo))
      .orderBy(attempts.branch);
    expect(rows).toEqual([
      { branch: 'feat/export-ana', outcome: 'merged', pr: 1 },
      { branch: 'feat/export-bob', outcome: 'closed', pr: 2 },
      { branch: 'feat/export-cyd', outcome: 'abandoned', pr: null },
    ]);
    const [feature] = await db
      .select()
      .from(features)
      .where(eq(features.repo, repo))
      .orderBy(features.prNumber)
      .limit(1);
    expect(feature.data).toMatchObject({
      files: [{ path: 'src/table.tsx', additions: 3 }],
      baseBranch: 'main',
    });
  });

  it('syncs again without duplicating, and without refetching unchanged files', async () => {
    const before = fileCalls;
    await request(app.getHttpServer())
      .post('/v1/analysis/sync')
      .set('Authorization', auth)
      .send({ repo })
      .expect(200);
    expect(fileCalls).toBe(before);
    const all = await db.select().from(attempts).where(eq(attempts.repo, repo));
    expect(all).toHaveLength(3);
    const links = await db
      .select()
      .from(attemptSessions)
      .innerJoin(attempts, eq(attempts.id, attemptSessions.attemptId))
      .where(eq(attempts.repo, repo));
    expect(links).toHaveLength(3);
  });

  it('refuses a bad repo name and a missing token', async () => {
    await request(app.getHttpServer())
      .post('/v1/analysis/sync')
      .set('Authorization', auth)
      .send({ repo: 'no-slash' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/v1/analysis/sync')
      .send({ repo })
      .expect(401);
  });
});
