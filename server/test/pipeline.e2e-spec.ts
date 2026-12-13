import { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { LLM } from './../src/analysis/insights.service.js';
import type { Llm } from './../src/analysis/llm.js';
import { EMBEDDER, type Embedder } from './../src/analysis/voyage.js';
import { AppModule } from './../src/app.module.js';
import {
  attemptAnalyses,
  attempts,
  categoryModels,
  embeddings,
  groupMembers,
  groups,
} from './../src/db/schema.js';
import { DEFAULT_WORKSPACE } from './../src/ingest/ingest.repository.js';
import { configureApp } from './../src/setup.js';

// Needs a migrated database, as thought_writer (see app.e2e-spec.ts). The
// attempts and their analyses are inserted directly; the LLM and the embedder
// are fakes. Each run uses its own repo name.
const token = process.env.INGEST_TOKEN!;
const repo = `acme/pipe-${randomUUID().slice(0, 8)}`;

describe('Pipeline grouping (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  const embedCalls: string[][] = [];
  const names: string[] = [];
  const fakeLlm: Llm = {
    structured: async (model) => {
      names.push(model);
      return {
        output: { name: `Group ${names.length}` } as never,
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
        v[/export/.test(t) ? 0 : /filter/.test(t) ? 1 : 2] = 1;
        return v;
      });
    },
  };

  const post = (body: object, auth = `Bearer ${token}`) =>
    request(app.getHttpServer())
      .post('/v1/analysis/pipeline')
      .set('Authorization', auth)
      .send(body);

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

    // 12 ux attempts (two kinds of task) and 4 tests attempts.
    const rows = [
      ...Array.from({ length: 6 }, (_, i) => ['ux', `export csv ${i}`]),
      ...Array.from({ length: 6 }, (_, i) => ['ux', `filter table ${i}`]),
      ...Array.from({ length: 4 }, (_, i) => ['tests', `cover module ${i}`]),
    ];
    for (const [i, [category, intent]] of rows.entries()) {
      const [a] = await db
        .insert(attempts)
        .values({
          workspaceId: DEFAULT_WORKSPACE,
          repo,
          branch: `feat/${i}`,
          outcome: 'merged',
        })
        .returning({ id: attempts.id });
      await db.insert(attemptAnalyses).values({
        attemptId: a.id,
        promptVersion: 'v1',
        model: 'fake',
        category,
        output: { intent },
        usage: {},
      });
    }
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
    expect(res.body).toEqual({
      repo,
      categories: [
        { category: 'tests', attempts: 4, nodes: 1, depth: 0 },
        { category: 'ux', attempts: 12, nodes: 3, depth: 1 },
      ],
      unsureRate: 0,
      alarms: { newCategory: false, noFit: [] },
    });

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
      .select()
      .from(embeddings)
      .where(eq(embeddings.kind, 'task'));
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

  it('takes the split thresholds from the request', async () => {
    const res = await post({ repo, minSplit: 1000 }).expect(200);
    expect(res.body.categories).toEqual([
      { category: 'tests', attempts: 4, nodes: 1, depth: 0 },
      { category: 'ux', attempts: 12, nodes: 1, depth: 0 },
    ]);
  });
});
