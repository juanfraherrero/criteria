import { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { LLM } from './../src/analysis/insights.service.js';
import {
  frictionCheckSchema,
  pairAnalysisSchema,
} from './../src/pipeline/extract/prompts.js';
import { nodeNameSchema } from './../src/pipeline/grouping/grouping.schemas.js';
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
import { configureApp } from './../src/setup.js';
import { ViewerService } from './../src/viewer/viewer.service.js';

// Codex attempts through the whole pipeline: Codex rollout lines in, an
// estimated cost on the attempt's digest and a playbook out of its steps.
// Needs a migrated database, as criteria_writer (see app.e2e-spec.ts).
const token = process.env.INGEST_TOKEN!;
const repo = `acme/codex-${randomUUID().slice(0, 8)}`;

const PATCH = `*** Begin Patch
*** Update File: src/table.ts
@@
-a
+b
*** End Patch`;

describe('Codex attempts in the insight pipeline (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  const fakeLlm: Llm = {
    structured: async (model, _system, _prompt, schema) => {
      let output: unknown = {};
      if ((schema as unknown) === nodeNameSchema) output = { name: 'Group' };
      else if ((schema as unknown) === frictionCheckSchema)
        output = { facts: [] };
      else if ((schema as unknown) === pairAnalysisSchema)
        output = { differences: [] };
      return {
        output: output as never,
        usage: { model, inputTokens: 1, outputTokens: 1 },
      };
    },
  };
  const fakeEmbedder: Embedder = {
    embed: async (texts) =>
      texts.map(() =>
        Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0)),
      ),
  };
  const auth = `Bearer ${token}`;
  const installation = {
    id: randomUUID(),
    host: 'e2e',
    osUser: 'ci',
    thoughtVersion: 'test',
  };
  const attemptIds: string[] = [];

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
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

    // 12 Codex sessions: 9 cheap and merged, 3 costly and closed (10x the
    // tokens). Only the cheap ones ran `make check`. One has reported costs.
    let seq = 0;
    const events: object[] = [];
    const bad = (i: number) => i >= 9;
    for (let i = 0; i < 12; i++) {
      const session = `cx-${repo}-${i}`;
      const t = (s: number) =>
        `2026-12-13T10:${String(i).padStart(2, '0')}:${String(s).padStart(2, '0')}.000Z`;
      const line = (s: number, type: string, payload: object) => ({
        seq: ++seq,
        agent: 'codex',
        kind: 'transcript',
        sessionId: session,
        readAt: t(s),
        file: `/t/${session}.jsonl`,
        payload: { timestamp: t(s), type, payload },
      });
      const call = (s: number, name: string, args: object | string) =>
        line(s, 'response_item', {
          type: name === 'apply_patch' ? 'custom_tool_call' : 'function_call',
          call_id: `c${s}`,
          name,
          ...(name === 'apply_patch'
            ? { input: args }
            : { arguments: JSON.stringify(args) }),
        });
      events.push(
        {
          seq: ++seq,
          agent: 'codex',
          kind: 'hook',
          sessionId: session,
          readAt: t(0),
          git: { repo, branch: `feat/${i}`, commit: 'c'.repeat(40) },
          payload: {
            session_id: session,
            hook_event_name: 'UserPromptSubmit',
            prompt: 'export the table to csv',
          },
        },
        line(1, 'turn_context', { model: 'gpt-5.3-codex' }),
        call(2, 'shell', {
          command: ['bash', '-lc', 'sed -n 1,60p src/table.ts'],
        }),
        call(3, 'apply_patch', PATCH),
        ...(bad(i)
          ? []
          : [
              call(4, 'exec_command', {
                cmd: 'cd server && make check | tail -5',
              }),
            ]),
        line(5, 'token_usage_record', {
          response_id: `r-${i}`,
          model: 'gpt-5.3-codex',
          usage: {
            input_tokens: (bad(i) ? 10 : 1) * 100_000,
            cached_input_tokens: (bad(i) ? 10 : 1) * 50_000,
            output_tokens: (bad(i) ? 10 : 1) * 5_000,
            total_tokens: (bad(i) ? 10 : 1) * 105_000,
          },
        }),
      );
      if (i === 1) {
        for (const [s, micros] of [
          [6, 25_000],
          [7, 123_456],
        ]) {
          events.push({
            seq: ++seq,
            agent: 'codex',
            kind: 'usage',
            sessionId: session,
            readAt: t(s),
            payload: {
              threadId: session,
              nativeUsageUsdMicros: micros,
            },
          });
        }
      }
    }
    await request(app.getHttpServer())
      .post('/v1/events')
      .set('Authorization', auth)
      .send({ installation, events })
      .expect(200);
    const stored = await db
      .select()
      .from(sessions)
      .where(eq(sessions.installationId, installation.id));
    const idOf = new Map(stored.map((s) => [s.externalId, s.id]));
    for (let i = 0; i < 12; i++) {
      const [a] = await db
        .insert(attempts)
        .values({
          workspaceId: DEFAULT_WORKSPACE,
          repo,
          branch: `feat/${i}`,
          outcome: bad(i) ? 'closed' : 'merged',
          data: {},
        })
        .returning({ id: attempts.id });
      attemptIds.push(a.id);
      await db.insert(attemptSessions).values({
        attemptId: a.id,
        sessionId: idOf.get(`cx-${repo}-${i}`)!,
      });
      await db.insert(attemptAnalyses).values({
        attemptId: a.id,
        promptVersion: 'v1',
        model: 'fake',
        category: 'ux',
        output: { intent: `dump table as csv ${i}` },
        usage: {},
      });
    }
  });

  afterAll(async () => {
    await db.delete(attempts).where(eq(attempts.repo, repo));
    await app.close();
  });

  it('gives a Codex attempt an estimated cost and steps the extraction understands', async () => {
    const res = await request(app.getHttpServer())
      .get(`/v1/analysis/attempts/${attemptIds[0]}/digest`)
      .set('Authorization', auth)
      .expect(200);
    const { metrics, turns } = res.body.digest;
    // 50k uncached x 1.75 + 50k cached x 0.175 + 5k x 14, per million
    expect(metrics.costUsd).toBeCloseTo(0.0875 + 0.00875 + 0.07, 6);
    expect(metrics.costSource).toBe('estimated');
    expect(
      turns[0].steps.map((s: { tool: string; input: string }) => [
        s.tool,
        s.input,
      ]),
    ).toEqual([
      ['shell', 'sed -n 1,60p src/table.ts'],
      ['apply_patch', 'src/table.ts'],
      ['exec_command', 'cd server && make check | tail -5'],
    ]);
  });

  it('uses reported thread USD in the digest and viewer instead of the token estimate', async () => {
    const res = await request(app.getHttpServer())
      .get(`/v1/analysis/attempts/${attemptIds[1]}/digest`)
      .set('Authorization', auth)
      .expect(200);
    expect(res.body.digest.metrics).toMatchObject({
      costUsd: 0.123456,
      costSource: 'reported',
      durationMs: 5000,
    });
    const views = await app.get(ViewerService).features(repo);
    const view = views.find((a) => a.id === attemptIds[1])!;
    expect(view.metrics).toMatchObject({
      costUsd: 0.123456,
      costSource: 'reported',
    });
    expect(view.sessions[0].usage).toMatchObject({
      tokens: 105_000,
      costUsd: 0.123456,
    });
    expect(
      views.find((a) => a.id === attemptIds[0])!.metrics.costUsd,
    ).toBeNull();
  });

  it('extracts a playbook from Codex steps', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/analysis/pipeline')
      .set('Authorization', auth)
      .send({ repo, minCount: 3 })
      .expect(200);
    expect(res.body.extract.nodes.length).toBeGreaterThan(0);
    const all = await db
      .select()
      .from(insights)
      .where(and(eq(insights.repo, repo), ne(insights.source, 'legacy')));
    const playbook = all.find((i) => i.kind === 'playbook');
    expect(playbook?.steps).toEqual(['run make check']);
    const done = all.find((i) => i.kind === 'done' && i.source === 'pattern');
    expect(done?.text).toContain('make check');
  });
});
