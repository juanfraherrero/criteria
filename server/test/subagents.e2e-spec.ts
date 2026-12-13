import { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { asc, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { attempts, attemptSessions, features } from './../src/db/schema.js';
import { configureApp } from './../src/setup.js';

// An orchestrator on main hands two issues to two subagents, each in its own
// worktree on its own branch, and both pull requests are merged. Each pull
// request must become an attempt made of that subagent's events alone.
// Needs a migrated database, as criteria_writer (see app.e2e-spec.ts).
const token = process.env.INGEST_TOKEN!;
const repo = `acme/swarm-${randomUUID().slice(0, 8)}`;
const session = `orch-${randomUUID()}`;

const pull = (number: number, branch: string) => ({
  number,
  title: `Issue ${number}`,
  body: `Closes #${number}`,
  state: 'closed',
  html_url: `https://github.com/${repo}/pull/${number}`,
  merged_at: '2026-12-13T12:00:00Z',
  closed_at: '2026-12-13T12:00:00Z',
  updated_at: '2026-12-13T12:00:00Z',
  merge_commit_sha: 'm'.repeat(40),
  head: { ref: branch, sha: 'h', repo: { full_name: repo } },
  base: { ref: 'main', sha: 'b' },
});

describe('Subagents as attempts (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let github: Server;
  const saved = { ...process.env };

  beforeAll(async () => {
    github = createServer((req, res) => {
      const path = req.url!.split('?')[0];
      res.setHeader('Content-Type', 'application/json');
      if (path === `/repos/${repo}`)
        return res.end(JSON.stringify({ default_branch: 'main' }));
      if (path === `/repos/${repo}/pulls`)
        return res.end(
          JSON.stringify([pull(1, 'feat/issue-1'), pull(2, 'feat/issue-2')]),
        );
      if (path.endsWith('/files')) return res.end('[]');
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

  it("links each subagent's branch to its pull request with only its events and its own cost", async () => {
    let seq = 0;
    let second = 0;
    const at = () => `2026-12-13T10:00:${String(second++).padStart(2, '0')}Z`;
    const hook = (name: string, branch: string, agentId?: string) => ({
      seq: ++seq,
      agent: 'claude',
      kind: 'hook',
      sessionId: session,
      readAt: at(),
      git: { repo, branch, commit: 'c'.repeat(40) },
      payload: {
        session_id: session,
        hook_event_name: name,
        ...(agentId ? { agent_id: agentId } : { prompt: 'orchestrate' }),
      },
    });
    const line = (type: string, data: object, agentId?: string) => ({
      seq: ++seq,
      agent: 'claude',
      kind: 'transcript',
      sessionId: session,
      ...(agentId ? { subagentId: agentId } : {}),
      readAt: at(),
      file: agentId
        ? `/t/${session}/subagents/agent-${agentId}.jsonl`
        : `/t/${session}.jsonl`,
      payload: {
        type,
        sessionId: session,
        timestamp: at(),
        ...(agentId ? { isSidechain: true, agentId } : {}),
        ...data,
      },
    });
    const work = (agentId: string, issue: number) => [
      hook('SubagentStart', `worktree-agent-${agentId}`, agentId),
      line(
        'user',
        { message: { role: 'user', content: `Implement issue #${issue}` } },
        agentId,
      ),
      line(
        'assistant',
        {
          message: {
            id: `msg_${agentId}`,
            model: 'claude-haiku-5-5',
            usage: { input_tokens: 1000, output_tokens: 1000 },
            content: [
              {
                type: 'tool_use',
                id: `toolu_${agentId}`,
                name: 'Bash',
                input: { command: 'make check' },
              },
            ],
          },
        },
        agentId,
      ),
      hook('SubagentStop', `feat/issue-${issue}`, agentId),
    ];
    await request(app.getHttpServer())
      .post('/v1/events')
      .set('Authorization', `Bearer ${token}`)
      .send({
        installation: {
          id: randomUUID(),
          host: 'e2e',
          osUser: 'ci',
          thoughtVersion: 'test',
        },
        events: [
          hook('UserPromptSubmit', 'main'),
          line('user', { message: { role: 'user', content: 'orchestrate' } }),
          ...work('a1', 1),
          ...work('a2', 2),
          line('cost-state', { totalCostUSD: 9 }), // the whole session's
        ],
      })
      .expect(200);

    const res = await request(app.getHttpServer())
      .post('/v1/analysis/sync')
      .set('Authorization', `Bearer ${token}`)
      .send({ repo })
      .expect(200);
    expect(res.body.attempts).toEqual({
      merged: 2,
      closed: 0,
      abandoned: 0,
      in_progress: 0,
    });

    const rows = await db
      .select({
        branch: attempts.branch,
        pr: features.prNumber,
        subagentId: attemptSessions.subagentId,
        metrics: attempts.data,
      })
      .from(attempts)
      .innerJoin(features, eq(features.id, attempts.featureId))
      .innerJoin(attemptSessions, eq(attemptSessions.attemptId, attempts.id))
      .where(eq(attempts.repo, repo))
      .orderBy(asc(attempts.branch));
    expect(rows.map((r) => [r.branch, r.pr, r.subagentId])).toEqual([
      ['feat/issue-1', 1, 'a1'],
      ['feat/issue-2', 2, 'a2'],
    ]);
    for (const r of rows) {
      const m = (r.metrics as { metrics: Record<string, unknown> }).metrics;
      // 1000 input x $0.10 + 1000 output x $0.50 per 1M: not the session's $9
      expect(m.costUsd).toBe(0.0006);
      expect(m.costSource).toBe('estimated');
    }

    const [first] = await db
      .select({ id: attempts.id })
      .from(attempts)
      .where(eq(attempts.repo, repo))
      .orderBy(asc(attempts.branch))
      .limit(1);
    const digest = await request(app.getHttpServer())
      .get(`/v1/analysis/attempts/${first.id}/digest`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(JSON.stringify(digest.body)).toContain('Implement issue #1');
    expect(JSON.stringify(digest.body)).not.toContain('Implement issue #2');
  });
});
