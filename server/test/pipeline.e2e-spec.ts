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
  categoryModels,
  embeddings,
  features,
  groupMembers,
  groups,
  insights,
  sessions,
} from './../src/db/schema.js';
import { DEFAULT_ORGANIZATION } from './../src/auth/principal.js';
import { configureApp } from './../src/setup.js';
import { claimRepo } from './organization.js';

// Needs a migrated database, as criteria_writer (see app.e2e-spec.ts). The
// attempts and their analyses are inserted directly; the LLM and the embedder
// are fakes. Each run uses its own repo name.
const token = process.env.INGEST_TOKEN!;
const repo = `acme/pipe-${randomUUID().slice(0, 8)}`;

describe('Pipeline grouping (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  const embedCalls: string[][] = [];
  const names: string[] = [];
  // Every call words the same facts differently, with a different key, as
  // the real LLM does: only grouping by meaning makes them recur.
  let frictionCalls = 0;
  let pairCalls = 0;
  const fakeLlm: Llm = {
    structured: async (model, _system, _prompt, schema) => {
      let output: unknown;
      if ((schema as unknown) === nodeNameSchema) {
        names.push(model);
        output = { name: `Group ${names.length}` };
      } else if ((schema as unknown) === frictionCheckSchema) {
        const odd = ++frictionCalls % 2 === 1;
        output = {
          facts: [
            {
              signal: 0,
              fact: odd
                ? 'Tests run with make check'
                : 'The suite is run through make check',
              source: 'tool',
              knowableAtStart: true,
              key: odd ? 'make check' : `suite-command-${frictionCalls}`,
            },
            {
              signal: 0,
              fact: 'Use named exports',
              source: 'developer',
              knowableAtStart: true,
              key: 'named exports',
            },
            {
              signal: 0,
              fact: 'Found by luck',
              source: 'tool',
              knowableAtStart: false,
              key: 'luck',
            },
          ],
        };
      } else if ((schema as unknown) === pairAnalysisSchema) {
        const odd = ++pairCalls % 2 === 1;
        output = {
          differences: [
            {
              key: odd ? 'make check' : `knew-command-${pairCalls}`,
              text: odd
                ? 'The good attempt knew the suite runs with make check'
                : 'The good attempt was aware that make check runs the suite',
              kind: 'context',
              presentIn: 'good',
            },
            {
              key: 'ran suite',
              text: 'The good attempt ran the suite before finishing',
              kind: 'verification',
              presentIn: 'good',
            },
          ],
        };
      }
      return {
        output: output as never,
        usage: { model, inputTokens: 1, outputTokens: 1 },
      };
    },
  };
  // "export" tasks point one way, "filter" another, the rest a third.
  const fakeEmbedder: Embedder = {
    embed: async (texts) => {
      embedCalls.push(texts);
      return texts.map((t) => {
        const v = Array.from({ length: 1024 }, () => 0);
        // facts and differences first: "named exports" is not an export task
        const dim = /make check/.test(t)
          ? 3
          : /named exports/.test(t)
            ? 4
            : /export/.test(t)
              ? 0
              : /filter/.test(t)
                ? 1
                : 2;
        v[dim] = 1;
        return v;
      });
    },
  };

  const post = (body: object, auth = `Bearer ${token}`) =>
    request(app.getHttpServer())
      .post('/v1/analysis/pipeline')
      .set('Authorization', auth)
      .send(body);
  const postExtract = (body: object, auth = `Bearer ${token}`) =>
    request(app.getHttpServer())
      .post('/v1/analysis/pipeline/extract')
      .set('Authorization', auth)
      .send(body);
  const installation = {
    id: randomUUID(),
    host: 'e2e',
    osUser: 'ci',
    thoughtVersion: 'test',
  };
  let seq = 0;
  // A session's transcript: a prompt, the tools the agent used, a correction.
  const transcript = (session: string, tools: [string, object][]) => {
    const line = (type: string, data: object) => ({
      seq: ++seq,
      agent: 'claude',
      kind: 'transcript',
      sessionId: session,
      readAt: '2026-12-13T10:00:00Z',
      file: `/t/${session}.jsonl`,
      payload: {
        type,
        sessionId: session,
        timestamp: `2026-12-13T10:00:${String(seq % 60).padStart(2, '0')}.000Z`,
        ...data,
      },
    });
    return [
      line('user', { message: { role: 'user', content: 'export the table' } }),
      line('assistant', {
        message: {
          id: `msg_${session}`,
          content: tools.map(([name, input], i) => ({
            type: 'tool_use',
            id: `${session}_${i}`,
            name,
            input,
          })),
        },
      }),
      line('user', { message: { role: 'user', content: 'no, use make check' } }),
    ];
  };
  const insightsOf = (nodeId: string) =>
    db
      .select()
      .from(insights)
      .where(and(eq(insights.repo, repo), eq(insights.nodeId, nodeId)));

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
    await claimRepo(db, repo);

    // 12 ux attempts (two kinds of task) and 4 tests attempts.
    const rows = [
      ...Array.from({ length: 6 }, (_, i) => ['ux', `export csv ${i}`]),
      ...Array.from({ length: 6 }, (_, i) => ['ux', `filter table ${i}`]),
      ...Array.from({ length: 4 }, (_, i) => ['tests', `cover module ${i}`]),
    ];
    // The export attempts 0-2 are cheap, 3-5 closed and costly; the agent
    // ran `make check` only in the cheap ones.
    const bad = (i: number) => i >= 3 && i < 6;
    const batch: object[] = [];
    const sessionOf = new Map<string, string>();
    for (const [i, [category, intent]] of rows.entries()) {
      const [a] = await db
        .insert(attempts)
        .values({
          organizationId: DEFAULT_ORGANIZATION,
          repo,
          branch: `feat/${i}`,
          outcome: bad(i) ? 'closed' : 'merged',
          data: { metrics: { costUsd: bad(i) ? 5 : 1 } },
        })
        .returning({ id: attempts.id });
      if (category === 'ux') {
        const tools: [string, object][] = [
          ['Read', { file_path: 'src/table.ts' }],
          ['Edit', { file_path: 'src/table.ts' }],
        ];
        if (!bad(i)) tools.push(['Bash', { command: 'make check' }]);
        batch.push(...transcript(`s-${repo}-${i}`, tools));
        sessionOf.set(a.id, `s-${repo}-${i}`);
      }
      await db.insert(attemptAnalyses).values({
        attemptId: a.id,
        promptVersion: 'v1',
        model: 'fake',
        category,
        output: { intent },
        usage: {},
      });
    }
    await request(app.getHttpServer())
      .post('/v1/events')
      .set('Authorization', `Bearer ${token}`)
      .send({ installation, events: batch })
      .expect(200);
    const stored = await db
      .select()
      .from(sessions)
      .where(eq(sessions.installationId, installation.id));
    const idOf = new Map(stored.map((s) => [s.externalId, s.id]));
    for (const [attemptId, external] of sessionOf) {
      await db
        .insert(attemptSessions)
        .values({ attemptId, sessionId: idOf.get(external)! });
    }
    // An insight of the older synthesis, which extraction must leave alone.
    await db.insert(insights).values({
      organizationId: DEFAULT_ORGANIZATION,
      repo,
      category: 'ux',
      kind: 'repo',
      text: 'legacy insight',
      appliesWhen: 'any',
      evidence: [],
      savings: '',
      model: 'fake',
      promptVersion: 'v1',
    });
  });

  afterAll(async () => {
    await db.delete(attempts).where(eq(attempts.repo, repo));
    await app.close();
  });

  it('rejects a missing token and an invalid body', async () => {
    await post({ repo }, 'Bearer nope').expect(401);
    await post({ repo: 'not a repo' }).expect(400);
    await post({ repo, extra: 1 }).expect(400);
  });

  it('builds and stores the tree, the classifier and the names', async () => {
    const res = await post({ repo }).expect(200);
    const { extract, ...grouping } = res.body;
    expect(grouping).toEqual({
      repo,
      categories: [
        { category: 'tests', attempts: 4, nodes: 1, depth: 0 },
        { category: 'ux', attempts: 12, nodes: 3, depth: 1 },
      ],
      unsureRate: 0,
      alarms: { newCategory: false, noFit: [] },
    });
    expect(extract.repo).toBe(repo);
    expect(extract.nodes).toHaveLength(4);
    expect(extract.skipped).toEqual([]);
    // The counters say where each node's recall goes.
    const uxRoot = extract.nodes.find(
      (n: { category: string; depth: number }) =>
        n.category === 'ux' && n.depth === 0,
    );
    expect(uxRoot.diagnostics).toMatchObject({
      signalsSent: 12,
      factsKept: 24,
      factClusters: 2,
      rated: { good: 9, costly: 0, failed: 3, nullCost: 0 },
    });
    expect(uxRoot.diagnostics.pairsAnalysed).toBeGreaterThan(0);

    const nodes = await db.select().from(groups).where(eq(groups.repo, repo));
    expect(nodes).toHaveLength(4);
    expect(nodes.every((n) => n.version === 1 && n.name)).toBe(true);
    const root = nodes.find((n) => n.category === 'ux' && !n.parentId)!;
    expect(root.members).toBe(12);
    expect(root.centroid).toHaveLength(1024);
    const children = nodes.filter((n) => n.parentId === root.id);
    expect(children.map((c) => c.members)).toEqual([6, 6]);

    const members = await db
      .select()
      .from(groupMembers)
      .innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(eq(groups.repo, repo));
    // Each ux attempt is in the root and one child; each tests one in its root.
    expect(members).toHaveLength(12 * 2 + 4);

    const [model] = await db
      .select()
      .from(categoryModels)
      .where(eq(categoryModels.repo, repo));
    expect(model.labels).toEqual(['tests', 'ux']);
    expect(model.unsureRate).toBe(0);

    const tasks = await db
      .select({ text: embeddings.text })
      .from(embeddings)
      .innerJoin(attempts, eq(attempts.id, embeddings.subjectId))
      .where(
        and(
          eq(attempts.repo, repo),
          eq(embeddings.subjectType, 'attempt'),
          eq(embeddings.kind, 'task'),
        ),
      );
    expect(tasks.filter((t) => t.text.startsWith('export'))).toHaveLength(6);
  });

  it('rebuilds with the same node ids, a new version, and no new embeddings or names', async () => {
    const ids = async () =>
      (await db.select({ id: groups.id }).from(groups).where(eq(groups.repo, repo)))
        .map((g) => g.id)
        .sort();
    const before = await ids();
    const embedded = embedCalls.length;
    const named = names.length;

    await post({ repo }).expect(200);

    expect(await ids()).toEqual(before);
    expect(embedCalls).toHaveLength(embedded);
    expect(names).toHaveLength(named);
    const versions = await db
      .select({ v: groups.version })
      .from(groups)
      .where(eq(groups.repo, repo));
    expect(new Set(versions.map((v) => v.v))).toEqual(new Set([2]));
  });

  it('extracts friction, pattern and contrast insights onto the nodes', async () => {
    const nodes = await db.select().from(groups).where(eq(groups.repo, repo));
    expect(nodes.every((n) => n.extractHash)).toBe(true);
    const root = nodes.find((n) => n.category === 'ux' && !n.parentId)!;

    const all = await db
      .select()
      .from(insights)
      .where(and(eq(insights.repo, repo), ne(insights.source, 'legacy')));
    expect(all.length).toBeGreaterThan(0);
    for (const i of all) {
      expect(i.nodeId).toBeTruthy();
      expect(i.deliverKind).toBe(i.kind);
      expect(i.evidenceCount).toBeGreaterThan(0);
      expect(i.evidence).not.toEqual([]);
    }

    // The root of ux: 9 cheap and 3 costly attempts.
    const rootInsights = await insightsOf(root.id);
    const bySource = (source: string) =>
      rootInsights.filter((i) => i.source === source);
    expect(
      bySource('friction')
        .map((i) => i.kind)
        .sort(),
    ).toEqual(['ask', 'fact']);
    expect(bySource('friction')[0].evidenceCount).toBe(12);
    expect(
      bySource('pattern')
        .map((i) => i.kind)
        .sort(),
    ).toEqual(['done', 'playbook']);
    const playbook = bySource('pattern').find((i) => i.kind === 'playbook')!;
    expect(playbook.steps).toEqual(['run make check']);
    const contrast = bySource('contrast');
    expect(contrast.map((i) => i.kind).sort()).toEqual(['done', 'fact']);
    expect(contrast.every((i) => i.evidenceCount === 3)).toBe(true);
    expect(contrast.every((i) => i.savingUsd !== null)).toBe(true);

    // The tests category has 4 attempts and no traces: nothing to say.
    const testsRoot = nodes.find((n) => n.category === 'tests')!;
    expect(await insightsOf(testsRoot.id)).toEqual([]);

    // The older insight is untouched.
    const legacy = await db
      .select()
      .from(insights)
      .where(and(eq(insights.repo, repo), eq(insights.source, 'legacy')));
    expect(legacy).toHaveLength(1);
    expect(legacy[0].active).toBe(true);
  });

  it('skips unchanged nodes on a second run, and extracts alone what changed', async () => {
    const again = await post({ repo }).expect(200);
    expect(again.body.extract.skipped).toHaveLength(4);

    // One export attempt is analysed again: only its nodes are extracted.
    const [a] = await db
      .select({ id: attempts.id })
      .from(attempts)
      .where(and(eq(attempts.repo, repo), eq(attempts.branch, 'feat/0')));
    await db
      .update(attemptAnalyses)
      .set({ createdAt: new Date() })
      .where(eq(attemptAnalyses.attemptId, a.id));
    const res = await postExtract({ repo }).expect(200);
    const done = res.body.nodes.filter((n: { skipped: boolean }) => !n.skipped);
    expect(done).toHaveLength(2); // its leaf and the ux root
    expect(res.body.skipped).toHaveLength(2);
    expect(
      res.body.usage.map((u: { model: string }) => u.model).sort(),
    ).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    // Replaced, not accumulated.
    const root = done.find((n: { depth: number }) => n.depth === 0);
    const written = Object.values(root.counts as Record<string, number>).reduce(
      (x, y) => x + y,
      0,
    );
    expect(await insightsOf(root.nodeId)).toHaveLength(written);
  });

  it('validates the extract request', async () => {
    await postExtract({ repo }, 'Bearer nope').expect(401);
    await postExtract({ repo: 'not a repo' }).expect(400);
    await postExtract({ repo, minSplit: 3 }).expect(400);
  });

  it('takes the split thresholds from the request', async () => {
    const res = await post({ repo, minSplit: 1000 }).expect(200);
    expect(res.body.categories).toEqual([
      { category: 'tests', attempts: 4, nodes: 1, depth: 0 },
      { category: 'ux', attempts: 12, nodes: 1, depth: 0 },
    ]);
  });

  it('pairs attempts of different pull requests that close the same issue, and a contrast insight comes out', async () => {
    const repo2 = `acme/issue-${randomUUID().slice(0, 8)}`;
    await claimRepo(db, repo2);
    const batch: object[] = [];
    const sessionOf = new Map<string, string>();
    // Eight pull requests, each its own attempt, all closing issue #7:
    // 0-3 merged and cheap (they ran make check), 4-7 closed and costly.
    for (let i = 0; i < 8; i++) {
      const isBad = i >= 4;
      const [f] = await db
        .insert(features)
        .values({
          organizationId: DEFAULT_ORGANIZATION,
          repo: repo2,
          prNumber: i + 1,
          title: `PR ${i + 1}`,
          state: isBad ? 'closed' : 'merged',
          headBranch: `feat/${i}`,
          data: { body: 'Closes #7', closes: [7], files: [] },
        })
        .returning({ id: features.id });
      const [a] = await db
        .insert(attempts)
        .values({
          organizationId: DEFAULT_ORGANIZATION,
          repo: repo2,
          featureId: f.id,
          branch: `feat/${i}`,
          outcome: isBad ? 'closed' : 'merged',
          data: { metrics: { costUsd: isBad ? 5 : 1 } },
        })
        .returning({ id: attempts.id });
      const tools: [string, object][] = [
        ['Read', { file_path: 'src/table.ts' }],
        ['Edit', { file_path: 'src/table.ts' }],
      ];
      if (!isBad) tools.push(['Bash', { command: 'make check' }]);
      batch.push(...transcript(`s-${repo2}-${i}`, tools));
      sessionOf.set(a.id, `s-${repo2}-${i}`);
      await db.insert(attemptAnalyses).values({
        attemptId: a.id,
        promptVersion: 'v1',
        model: 'fake',
        category: 'ux',
        output: { intent: `export csv ${i}` },
        usage: {},
      });
    }
    await request(app.getHttpServer())
      .post('/v1/events')
      .set('Authorization', `Bearer ${token}`)
      .send({ installation, events: batch })
      .expect(200);
    const stored = await db
      .select()
      .from(sessions)
      .where(eq(sessions.installationId, installation.id));
    const idOf = new Map(stored.map((x) => [x.externalId, x.id]));
    for (const [attemptId, external] of sessionOf) {
      await db
        .insert(attemptSessions)
        .values({ attemptId, sessionId: idOf.get(external)! });
    }

    try {
      const res = await post({
        repo: repo2,
        minSplit: 1000,
        minCount: 3,
        similarityThreshold: 0.7,
      }).expect(200);
      const node = res.body.extract.nodes[0];
      expect(node.diagnostics.pairs.sameFeature).toBeGreaterThan(0);
      expect(node.diagnostics.pairs.twin).toBe(0);
      expect(node.diagnostics.differenceClustersAfterLlm).toBeGreaterThan(0);
      expect(node.counts.contrast).toBeGreaterThan(0);
      const stored2 = await db
        .select()
        .from(insights)
        .where(and(eq(insights.repo, repo2), eq(insights.source, 'contrast')));
      expect(stored2.length).toBeGreaterThan(0);
      await post({ repo: repo2, similarityThreshold: 0.2 }).expect(400);
    } finally {
      await db.delete(attempts).where(eq(attempts.repo, repo2));
      await db.delete(features).where(eq(features.repo, repo2));
    }
  });
});
