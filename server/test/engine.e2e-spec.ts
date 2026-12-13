import { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { GITHUB_CLIENT } from './../src/analysis/analysis.service.js';
import { LLM } from './../src/analysis/insights.service.js';
import type { Llm } from './../src/analysis/llm.js';
import { EMBEDDER, type Embedder } from './../src/analysis/voyage.js';
import { AppModule } from './../src/app.module.js';
import {
  attemptAnalyses,
  attempts,
  attemptSessions,
  insights,
  sessions,
} from './../src/db/schema.js';
import { DEFAULT_WORKSPACE } from './../src/ingest/ingest.repository.js';
import {
  frictionCheckSchema,
  pairAnalysisSchema,
} from './../src/pipeline/extract/prompts.js';
import { nodeNameSchema } from './../src/pipeline/grouping/grouping.schemas.js';
import { configureApp } from './../src/setup.js';
import { hashPassword } from './../src/viewer/auth.js';

// The Engine view's API over a real database, as thought_writer: the tree, and
// the three actions with a fake LLM, embedder and GitHub client. Each run uses
// its own repo name.
const password = 'e2e master password, long enough';
const repo = `acme/engine-${randomUUID().slice(0, 8)}`;

describe('Engine (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let cookie: string;
  let embedDelayMs = 0;
  const calls: string[] = [];
  const fakeLlm: Llm = {
    structured: async (model, _system, _prompt, schema) => {
      let output: unknown;
      if ((schema as unknown) === nodeNameSchema) {
        calls.push('name');
        output = { name: 'Export work' };
      } else if ((schema as unknown) === frictionCheckSchema) {
        calls.push('extract');
        output = { facts: [] };
      } else if ((schema as unknown) === pairAnalysisSchema) {
        output = { differences: [] };
      }
      return {
        output: output as never,
        usage: { model, inputTokens: 3, outputTokens: 2 },
      };
    },
  };
  const fakeEmbedder: Embedder = {
    embed: async (texts) => {
      calls.push('embed');
      if (embedDelayMs) await new Promise((r) => setTimeout(r, embedDelayMs));
      return texts.map((t) => {
        const v = Array.from({ length: 1024 }, () => 0);
        v[/csv/.test(t) ? 0 : 1] = 1;
        return v;
      });
    },
  };
  const github = {
    defaultBranch: async () => 'main',
    pulls: async () => [],
    files: async () => [],
  };
  const server = () => request(app.getHttpServer());
  const post = (path: string, body: object, signedIn = true) => {
    const r = server().post('/ui/api/engine/' + path);
    return (signedIn ? r.set('Cookie', cookie) : r).send(body);
  };

  beforeAll(async () => {
    process.env.UI_PASSWORD_HASH = await hashPassword(password);
    process.env.UI_SESSION_SECRET = 'e'.repeat(48);
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LLM)
      .useValue(fakeLlm)
      .overrideProvider(EMBEDDER)
      .useValue(fakeEmbedder)
      .overrideProvider(GITHUB_CLIENT)
      .useValue(github)
      .compile();
    app = configureApp(
      module.createNestApplication<NestExpressApplication>(),
    ) as INestApplication<App>;
    await app.init();
    db = app.get(getDrizzleToken());
    const login = await server().post('/ui/login').send({ password });
    cookie = String(login.headers['set-cookie']).split(';')[0];

    // Six export attempts, one with a recorded session.
    const installation = {
      id: randomUUID(),
      host: 'engine-e2e',
      osUser: 'ci',
      thoughtVersion: 'test',
    };
    const external = `engine-${randomUUID()}`;
    await server()
      .post('/v1/events')
      .set('Authorization', `Bearer ${process.env.INGEST_TOKEN}`)
      .send({
        installation,
        events: [
          {
            seq: 1,
            agent: 'claude',
            kind: 'hook',
            sessionId: external,
            readAt: new Date().toISOString(),
            payload: {
              session_id: external,
              hook_event_name: 'UserPromptSubmit',
              prompt: 'export the table',
              prompt_id: 'p1',
            },
          },
        ],
      })
      .expect(200);
    const [stored] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.installationId, installation.id));
    for (let i = 0; i < 6; i++) {
      const [a] = await db
        .insert(attempts)
        .values({
          workspaceId: DEFAULT_WORKSPACE,
          repo,
          branch: `feat/${i}`,
          outcome: i === 5 ? 'abandoned' : 'merged',
          data: { metrics: { costUsd: i + 0.5, costSource: 'estimated' } },
        })
        .returning({ id: attempts.id });
      await db.insert(attemptAnalyses).values({
        attemptId: a.id,
        promptVersion: 'v1',
        model: 'fake',
        category: 'ux',
        output: { intent: `dump csv ${i}` },
        usage: {},
      });
      if (i === 0)
        await db
          .insert(attemptSessions)
          .values({ attemptId: a.id, sessionId: stored.id });
    }
    await db.insert(insights).values({
      workspaceId: DEFAULT_WORKSPACE,
      repo,
      category: 'ux',
      kind: 'repo',
      text: 'legacy insight',
      appliesWhen: 'any',
      evidence: [{ attempt: 'feat/0', detail: 'x' }],
      savings: '',
      model: 'fake',
      promptVersion: 'v1',
    });
  });

  afterAll(async () => {
    await db.delete(attempts).where(eq(attempts.repo, repo));
    delete process.env.UI_PASSWORD_HASH;
    delete process.env.UI_SESSION_SECRET;
    await app.close();
  });

  it('serves the page at /ui/engine with the nonce CSP', async () => {
    const res = await server().get('/ui/engine').expect(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['content-security-policy']).toMatch(
      /script-src 'nonce-[^']+'/,
    );
    expect(res.text).toContain('data-page="engine"');
  });

  it('keeps the API and the actions closed without a session, and validates the repo', async () => {
    await server().get(`/ui/api/engine?repo=${repo}`).expect(401);
    for (const action of ['sync', 'insights', 'pipeline'])
      await post(action, { repo }, false).expect(401);
    await server()
      .get('/ui/api/engine?repo=nope')
      .set('Cookie', cookie)
      .expect(400);
    await server().get('/ui/api/engine').set('Cookie', cookie).expect(400);
    for (const action of ['sync', 'insights', 'pipeline']) {
      await post(action, { repo: 'nope' }).expect(400);
      await post(action, { repo, extra: 1 }).expect(400);
    }
    await post('pipeline', { repo, minSplit: 1 }).expect(400);
  });

  it('answers an empty list for a repo with no groups', async () => {
    await server()
      .get(`/ui/api/engine?repo=acme/none-${randomUUID().slice(0, 8)}`)
      .set('Cookie', cookie)
      .expect(200, []);
  });

  it('runs sync in process and returns the service result', async () => {
    const res = await post('sync', { repo }).expect(200);
    expect(res.body).toMatchObject({
      repo,
      defaultBranch: 'main',
      features: { total: 0 },
    });
  });

  it('runs grouping then extraction, one run at a time, and then shows the tree', async () => {
    calls.length = 0;
    embedDelayMs = 400;
    const first = post('pipeline', {
      repo,
      minSplit: 3,
      minLeaf: 2,
      minCount: 3,
    }).then((r) => r);
    await new Promise((r) => setTimeout(r, 100));
    const busy = await post('pipeline', { repo }).expect(409);
    expect(busy.body).toMatchObject({
      statusCode: 409,
      running: { action: 'pipeline', repo },
    });
    // Another action is not blocked by it.
    await post('sync', { repo }).expect(200);
    const res = await first;
    embedDelayMs = 0;
    expect(res.status).toBe(200);
    expect(res.body.repo).toBe(repo);
    expect(res.body.categories).toEqual([
      { category: 'ux', attempts: 6, nodes: 1, depth: 0 },
    ]);
    expect(res.body.extract.repo).toBe(repo);
    expect(res.body.extract.nodes).toHaveLength(1);
    expect(calls.indexOf('embed')).toBeLessThan(calls.indexOf('name'));
    // The slot is free again.
    await post('pipeline', {
      repo,
      minSplit: 3,
      minLeaf: 2,
      minCount: 3,
    }).expect(200);
  });

  it('returns the tree with attempts on leaves and the category legacy insights', async () => {
    const res = await server()
      .get(`/ui/api/engine?repo=${repo}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(res.body).toHaveLength(1);
    const [tree] = res.body;
    expect(tree).toMatchObject({
      category: 'ux',
      unsureRate: 0,
      newCategoryAlarm: false,
      legacyInsights: [
        { source: 'legacy', text: 'legacy insight', evidenceCount: 1 },
      ],
      root: {
        name: 'Export work',
        depth: 0,
        members: 6,
        noFit: [],
        children: [],
      },
    });
    expect(tree.root.attempts).toHaveLength(6);
    const first = tree.root.attempts.find(
      (a: { branch: string }) => a.branch === 'feat/0',
    );
    expect(first).toMatchObject({
      intent: 'dump csv 0',
      outcome: 'merged',
      sessions: [{ id: expect.any(String), agent: 'claude' }],
    });
    // Sync recomputes the metrics of an attempt with a session, so the cost is
    // checked on one without.
    const second = tree.root.attempts.find(
      (a: { branch: string }) => a.branch === 'feat/5',
    );
    expect(second).toMatchObject({
      outcome: 'abandoned',
      costUsd: 5.5,
      costSource: 'estimated',
      sessions: [],
    });
  });
});
