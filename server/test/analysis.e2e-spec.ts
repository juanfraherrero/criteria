import { ViewerService } from '../src/viewer/viewer.service.js';
import { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { and, eq, like } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { attempts, attemptSessions, features } from './../src/db/schema.js';
import { LLM } from './../src/analysis/insights.service.js';
import type { Llm } from './../src/analysis/llm.js';
import { EMBEDDER, type Embedder } from './../src/analysis/voyage.js';
import { adviceLog } from './../src/db/schema.js';
import { configureApp } from './../src/setup.js';
import { E2E_TOKEN } from './organization.js';

// Needs a migrated database, as criteria_writer (see app.e2e-spec.ts). GitHub
// is a local fake. Each run uses its own repo name, so runs don't collide.
const token = E2E_TOKEN;
const repo = `acme/shop-${randomUUID().slice(0, 8)}`;
const adviseSession = `s-advise-${randomUUID()}`;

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
  merge_commit_sha: merged ? 'm'.repeat(40) : null,
  head: { ref: branch, sha: 'h', repo: { full_name: repo } },
  base: { ref: 'main', sha: 'b' },
});

describe('Analysis sync (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let github: Server;
  let fileCalls = 0;
  // A fake LLM: every attempt is "ux", every synthesis finds one insight.
  const llmCalls: string[] = [];
  const fakeLlm: Llm = {
    structured: async (model, _system, prompt) => {
      llmCalls.push(model);
      const output = model.includes('haiku')
        ? {
            category: 'ux',
            intent: 'add an export button',
            elements: [
              { element: 'objective', present: true, quote: 'export' },
            ],
            late: [
              {
                fact: 'tests run with make check',
                source: 'tool',
                where: 'turn 1, step 1',
                cost: 'medium',
              },
            ],
          }
        : {
            insights: [
              {
                kind: 'repo',
                text: 'Run the tests with make check; npm test is a dead runner.',
                appliesWhen: 'any task that runs tests',
                evidence: [
                  { attempt: 'feat/export-ana', detail: prompt.slice(0, 20) },
                ],
                savings: 'one failed command',
              },
            ],
          };
      return {
        output: output as never,
        usage: { model, inputTokens: 10, outputTokens: 5 },
      };
    },
  };
  const saved = { ...process.env };
  // A fake embedder: texts about "export" point one way, the rest another.
  const fakeEmbedder: Embedder = {
    embed: async (texts) =>
      texts.map((t) => {
        const v = Array.from({ length: 1024 }, () => 0);
        v[/export/i.test(t) ? 0 : 1] = 1;
        return v;
      }),
  };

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
    })
      .overrideProvider(LLM)
      .useValue(fakeLlm)
      .overrideProvider(EMBEDDER)
      .useValue(fakeEmbedder)
      .compile();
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
    const line = (
      seq: number,
      session: string,
      type: string,
      data: object,
    ) => ({
      seq,
      agent: 'claude',
      kind: 'transcript',
      sessionId: session,
      readAt: '2026-12-13T10:00:00Z',
      file: `/t/${session}.jsonl`,
      payload: {
        type,
        sessionId: session,
        timestamp: `2026-12-13T10:00:0${seq}.000Z`,
        ...data,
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
          // ana's transcript: a prompt, a failing command, Claude's cost.
          line(5, 'ana', 'user', {
            message: { role: 'user', content: 'add an export button' },
          }),
          line(6, 'ana', 'assistant', {
            message: {
              id: 'msg_1',
              model: 'claude-opus-5-5',
              usage: { input_tokens: 10, output_tokens: 20 },
              content: [
                {
                  type: 'tool_use',
                  id: 'toolu_1',
                  name: 'Bash',
                  input: { command: 'npm test' },
                },
              ],
            },
          }),
          line(7, 'ana', 'user', {
            message: {
              role: 'user',
              content: [
                {
                  type: 'tool_result',
                  tool_use_id: 'toolu_1',
                  content: 'no test files found',
                  is_error: true,
                },
              ],
            },
          }),
          line(8, 'ana', 'cost-state', { totalCostUSD: 0.42 }),
        ],
      })
      .expect(200);

    const res = await request(app.getHttpServer())
      .post('/v1/analysis/sync')
      .set('Authorization', auth)
      .send({ repo, abandonAfterHours: 1 }) // cyd's main session (10:00Z) is quiet well over an hour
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
      mergeCommit: 'm'.repeat(40),
    });
  });

  it("stores each attempt's metrics and serves its digest", async () => {
    const [ana] = await db
      .select()
      .from(attempts)
      .where(
        and(eq(attempts.repo, repo), eq(attempts.branch, 'feat/export-ana')),
      )
      .innerJoin(features, eq(features.id, attempts.featureId));
    const views = await app.get(ViewerService).features(repo);
    const view = views.find((a) => a.id === ana.attempts.id)!;
    expect(view).toMatchObject({
      category: 'ux',
      categorySource: 'Inferred from PR files',
      pr: { files: 1, additions: 3, deletions: 1 },
      metrics: { tokens: { total: 30 }, costUsd: 0.42 },
    });
    expect(view.sessions[0].usage).toMatchObject({ tokens: 30, costUsd: 0.42 });
    expect(
      views.find((a) => a.branch === 'feat/export-bob')?.metrics.tokens.total,
    ).toBeNull();
    expect(ana.attempts.data).toMatchObject({
      metrics: {
        prompts: 1,
        toolCalls: 1,
        failedToolCalls: 1,
        costUsd: 0.42,
        tokens: { input: 10, output: 20, total: 30 },
      },
    });
    const res = await request(app.getHttpServer())
      .get(`/v1/analysis/attempts/${ana.attempts.id}/digest`)
      .set('Authorization', auth)
      .expect(200);
    expect(res.body.text).toContain('developer: add an export button');
    expect(res.body.text).toContain(
      '1. Bash: npm test\n   FAILED: no test files found',
    );
    await request(app.getHttpServer())
      .get(`/v1/analysis/attempts/${randomUUID()}/digest`)
      .set('Authorization', auth)
      .expect(404);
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

  it('analyses each attempt once and writes the insights of each category', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/analysis/insights')
      .set('Authorization', auth)
      .send({ repo })
      .expect(200);
    // Only ana's attempt has a developer prompt in its transcript.
    expect(res.body).toMatchObject({
      repo,
      analyzed: 1,
      skipped: 2,
      categories: { ux: { attempts: 1, insights: 0 } },
    });
    expect(llmCalls).toEqual(['claude-haiku-5-5']);

    // A second run analyses nothing new; force re-analyses.
    await request(app.getHttpServer())
      .post('/v1/analysis/insights')
      .set('Authorization', auth)
      .send({ repo })
      .expect(200);
    expect(llmCalls).toHaveLength(1);
  });

  it('writes insights once a category has two analysed attempts, keeps them until something changes, and lists them', async () => {
    // bob's attempt gets a developer prompt too.
    const installation = {
      id: randomUUID(),
      host: 'e2e',
      osUser: 'ci',
      thoughtVersion: 'test',
    };
    await request(app.getHttpServer())
      .post('/v1/events')
      .set('Authorization', auth)
      .send({
        installation,
        events: [
          {
            seq: 1,
            agent: 'claude',
            kind: 'hook',
            sessionId: 'bob2',
            readAt: '2026-12-13T10:00:00Z',
            git: { repo, branch: 'feat/export-bob' },
            payload: {
              session_id: 'bob2',
              hook_event_name: 'UserPromptSubmit',
              prompt: 'x',
            },
          },
          {
            seq: 2,
            agent: 'claude',
            kind: 'transcript',
            sessionId: 'bob2',
            readAt: '2026-12-13T10:00:00Z',
            file: '/t/bob2.jsonl',
            payload: {
              type: 'user',
              sessionId: 'bob2',
              timestamp: '2026-12-13T10:00:01.000Z',
              message: { role: 'user', content: 'export the users as CSV' },
            },
          },
        ],
      })
      .expect(200);
    await request(app.getHttpServer())
      .post('/v1/analysis/sync')
      .set('Authorization', auth)
      .send({ repo })
      .expect(200);
    const res = await request(app.getHttpServer())
      .post('/v1/analysis/insights')
      .set('Authorization', auth)
      .send({ repo, force: true })
      .expect(200);
    expect(res.body.categories).toEqual({ ux: { attempts: 2, insights: 1 } });
    expect(llmCalls.filter((m) => m.includes('sonnet'))).toHaveLength(1);

    const list = await request(app.getHttpServer())
      .get('/v1/analysis/insights')
      .query({ repo })
      .set('Authorization', auth)
      .expect(200);
    expect(list.body).toEqual([
      expect.objectContaining({
        category: 'ux',
        kind: 'repo',
        text: 'Run the tests with make check; npm test is a dead runner.',
        active: true,
      }),
    ]);

    // Nothing new: the category isn't synthesised again, its insights stay.
    const sonnet = () => llmCalls.filter((m) => m.includes('sonnet')).length;
    await request(app.getHttpServer())
      .post('/v1/analysis/insights')
      .set('Authorization', auth)
      .send({ repo })
      .expect(200);
    expect(sonnet()).toBe(1);
    // Forced: synthesised again, and the new insights replace the old ones.
    await request(app.getHttpServer())
      .post('/v1/analysis/insights')
      .set('Authorization', auth)
      .send({ repo, force: true })
      .expect(200);
    expect(sonnet()).toBe(2);
    const again = await request(app.getHttpServer())
      .get('/v1/analysis/insights')
      .query({ repo })
      .set('Authorization', auth)
      .expect(200);
    expect(again.body).toHaveLength(1);
  });

  it('advises a similar prompt with its category insights, and logs every answer', async () => {
    let n = 0;
    const advise = (body: object) =>
      request(app.getHttpServer())
        .post('/v1/advise')
        .set('Authorization', auth)
        .send({
          installationId: 'i',
          agent: 'claude',
          sessionId: `${adviseSession}-${n++}`, // advice is for a session's first prompt
          ...body,
        })
        .expect(200);
    const similar = await advise({
      repo,
      branch: 'feat/x',
      prompt: 'add a CSV export to the table',
    });
    expect(similar.body.additionalContext).toMatch(
      /^\[criteria\] What earlier ux tasks/,
    );
    expect(similar.body.additionalContext).toContain(
      '- Run the tests with make check',
    );

    const unrelated = await advise({
      repo,
      prompt: 'refactor the database layer',
    });
    expect(unrelated.body).toEqual({
      additionalContext: '',
      reason: 'no match',
    });
    const noRepo = await advise({ prompt: 'add a CSV export' });
    expect(noRepo.body).toEqual({
      additionalContext: '',
      reason: 'no repo',
    });

    const logged = await db
      .select()
      .from(adviceLog)
      .where(like(adviceLog.sessionId, `${adviseSession}-%`));
    expect(logged).toHaveLength(3);
    expect(logged.map((l) => [l.reason, l.injected, l.category])).toEqual(
      expect.arrayContaining([
        ['injected', true, 'ux'],
        ['no match', false, null],
        ['no repo', false, null],
      ]),
    );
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
