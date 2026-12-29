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
import { AdviseRepository } from './../src/advise/advise.repository.js';
import { adviceLog, groups, insights } from './../src/db/schema.js';
import { DEFAULT_ORGANIZATION } from './../src/auth/principal.js';
import { configureApp } from './../src/setup.js';

// Needs a migrated database, as criteria_writer (see app.e2e-spec.ts). Groups
// and insights are inserted directly; the LLM and the embedder are fakes.
const token = process.env.INGEST_TOKEN!;
const repo = `acme/adv-${randomUUID().slice(0, 8)}`;
const bare = `acme/bare-${randomUUID().slice(0, 8)}`;
const nodeless = `acme/nodeless-${randomUUID().slice(0, 8)}`;
const run = randomUUID().slice(0, 8);

const axis = (i: number, tilt = 0) => {
  const v = Array.from({ length: 1024 }, () => 0);
  v[i] = 1;
  v[i + 1] = tilt;
  return v;
};

describe('Advise, stage D live path (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let llmFails = false;
  const intents: string[] = [];
  // Intent text "export ..." points at axis 0, everything else at axis 2.
  const fakeEmbedder: Embedder = {
    embed: async (texts) =>
      texts.map((t) => (/export/i.test(t) ? axis(0, 0.1) : axis(2))),
  };
  const fakeLlm: Llm = {
    structured: async (model, _system, prompt) => {
      if (llmFails) throw new Error('haiku down');
      intents.push(prompt);
      return {
        output: /^thanks/i.test(prompt)
          ? { isTask: false, intent: 'Thanks' }
          : { isTask: true, intent: `Task: ${prompt}` },
        usage: { model, inputTokens: 1, outputTokens: 1 },
      } as never;
    },
  };

  const advise = (sessionId: string, body: object = {}) =>
    request(app.getHttpServer())
      .post('/v1/advise')
      .set('Authorization', `Bearer ${token}`)
      .send({
        installationId: 'i',
        agent: 'claude',
        sessionId: `${run}-${sessionId}`,
        repo,
        prompt: 'add an export button',
        ...body,
      })
      .expect(200);

  const insert = (
    nodeId: string,
    kind: string,
    text: string,
    steps?: string[],
  ) =>
    db.insert(insights).values({
      organizationId: DEFAULT_ORGANIZATION,
      repo,
      category: 'ux',
      kind: 'repo',
      text,
      appliesWhen: '',
      evidence: [],
      savings: '',
      model: 'fake',
      promptVersion: 'v1',
      nodeId,
      source: 'friction',
      deliverKind: kind,
      steps,
      evidenceCount: 4,
    });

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

    const id = (n: string) => `${run}-${n}`;
    const node = (
      n: string,
      parent: string | null,
      depth: number,
      centroid: number[],
      members: number,
    ) => ({
      id: id(n),
      repo,
      category: 'ux',
      parentId: parent && id(parent),
      depth,
      centroid,
      members,
      name: `Export tasks ${n}`,
      version: 1,
    });
    await db.insert(groups).values([
      node('root', null, 0, axis(0), 12),
      node('leaf', 'root', 1, axis(0, 0.1), 6),
      node('small', 'leaf', 2, axis(0, 0.1), 2), // too few members
    ]);
    await insert(id('root'), 'fact', 'root fact');
    await insert(id('leaf'), 'fact', 'leaf fact');
    await insert(id('leaf'), 'done', 'run make check');
    await insert(id('leaf'), 'ask', 'which format?');
    await insert(id('leaf'), 'playbook', 'path', ['edit table', 'add test']);
    await insert(id('small'), 'fact', 'small fact');
  });

  afterAll(async () => {
    for (const r of [repo, nodeless]) {
      await db.delete(groups).where(eq(groups.repo, r));
      await db.delete(insights).where(eq(insights.repo, r));
    }
    await app.close();
  });

  it('answers the first prompt from the deepest node with evidence, and logs the block', async () => {
    const res = await advise('first', { mode: 'assume' });
    expect(res.body.reason).toBe('injected');
    const text: string = res.body.additionalContext;
    expect(text).toContain('Similar to "Export tasks leaf" (6 earlier');
    expect(text).toContain('- leaf fact');
    expect(text).toContain('1. edit table');
    expect(text).toContain('assume the most reasonable answer and state it');
    expect(text).not.toContain('root fact');
    expect(text).not.toContain('small fact');

    const [row] = await db
      .select()
      .from(adviceLog)
      .where(eq(adviceLog.sessionId, `${run}-first`));
    expect(row).toMatchObject({
      block: text,
      nodeId: `${run}-leaf`,
      fit: 'strong',
      mode: 'assume',
      reason: 'injected',
      injected: true,
      category: 'ux',
    });
    expect(row.intent).toBe('Task: add an export button');
    expect(row.kinds).toEqual(
      expect.arrayContaining(['fact', 'playbook', 'done', 'ask']),
    );
  });

  it('gives a second prompt of the session nothing, and logs nothing', async () => {
    const calls = intents.length;
    const res = await advise('first', { prompt: 'now add a filter' });
    expect(res.body).toEqual({
      additionalContext: '',
      reason: 'not first prompt',
    });
    expect(intents).toHaveLength(calls);
    const rows = await db
      .select()
      .from(adviceLog)
      .where(eq(adviceLog.sessionId, `${run}-first`));
    expect(rows).toHaveLength(1);
  });

  it('replays the original block for eval with, and nothing for eval without', async () => {
    const original = await advise('orig');
    const calls = intents.length;
    const withSide = await advise('shadow-with', {
      prompt: 'something unrelated',
      eval: { of: `${run}-orig`, side: 'with' },
    });
    expect(withSide.body).toEqual({
      additionalContext: original.body.additionalContext,
      reason: 'eval replay',
    });
    const without = await advise('shadow-without', {
      eval: { of: `${run}-orig`, side: 'without' },
    });
    expect(without.body.additionalContext).toBe('');
    expect(intents).toHaveLength(calls); // no model on an eval shadow
    const [row] = await db
      .select()
      .from(adviceLog)
      .where(eq(adviceLog.sessionId, `${run}-shadow-with`));
    expect(row.block).toBe(original.body.additionalContext);
  });

  it('falls back to the raw prompt when Haiku fails, and gives nothing to a non-task', async () => {
    llmFails = true;
    try {
      const res = await advise('haiku-down');
      expect(res.body.reason).toBe('injected');
      const [row] = await db
        .select()
        .from(adviceLog)
        .where(eq(adviceLog.sessionId, `${run}-haiku-down`));
      expect(row.intent).toBe('add an export button');
    } finally {
      llmFails = false;
    }
    const chat = await advise('chat', { prompt: 'thanks!' });
    expect(chat.body).toEqual({ additionalContext: '', reason: 'not a task' });
  });

  it('gives nothing to a prompt far from every node', async () => {
    const res = await advise('far', { prompt: 'rewrite the billing job' });
    expect(res.body).toEqual({ additionalContext: '', reason: 'no match' });
  });

  it('keeps the legacy behaviour for a repo without groups', async () => {
    const res = await advise('bare', { repo: bare });
    expect(res.body.reason).toBe('no match'); // no analysed attempts either
  });

  it('never reads a node insight on the legacy path', async () => {
    const row = (source: string, text: string) => ({
      organizationId: DEFAULT_ORGANIZATION,
      repo: bare,
      category: 'ux',
      kind: 'repo',
      text,
      appliesWhen: '',
      evidence: [],
      savings: '',
      model: 'fake',
      promptVersion: 'v1',
      source,
    });
    await db
      .insert(insights)
      .values([row('legacy', 'legacy one'), row('pattern', 'node one')]);
    const found = await app
      .get(AdviseRepository)
      .activeInsights(bare, 'ux');
    expect(found.map((i) => i.text)).toEqual(['legacy one']);
  });

  it('delivers the category legacy facts when the repo has groups but no node has pipeline insights', async () => {
    const id = `${run}-nl-root`;
    await db.insert(groups).values({
      id,
      repo: nodeless,
      category: 'ux',
      parentId: null,
      depth: 0,
      centroid: axis(0, 0.1),
      members: 8,
      name: 'Export tasks',
      version: 1,
    });
    const legacy = (kind: string, text: string, active = true) => ({
      organizationId: DEFAULT_ORGANIZATION,
      repo: nodeless,
      category: 'ux',
      kind,
      text,
      appliesWhen: '',
      evidence: [{ a: 1 }, { a: 2 }],
      savings: '',
      model: 'fake',
      promptVersion: 'v1',
      source: 'legacy',
      active,
    });
    await db.insert(insights).values([
      legacy('repo', 'Run make check before pushing'),
      legacy('intent', 'Which table is it for?'),
      legacy('repo', 'retired fact', false),
    ]);
    const res = await advise('nodeless', { repo: nodeless });
    expect(res.body.reason).toBe('injected');
    const text: string = res.body.additionalContext;
    expect(text).toContain('Similar to "Export tasks" (8 earlier');
    expect(text).toContain('- Run make check before pushing');
    expect(text).toContain('ask the developer before starting: Which table is it for?');
    expect(text).not.toContain('retired fact');
    const [row] = await db
      .select()
      .from(adviceLog)
      .where(eq(adviceLog.sessionId, `${run}-nodeless`));
    expect(row).toMatchObject({ fit: 'strong', nodeId: id, injected: true });
  });

  it('refuses a missing token and an unknown field', async () => {
    await request(app.getHttpServer()).post('/v1/advise').send({}).expect(401);
    await request(app.getHttpServer())
      .post('/v1/advise')
      .set('Authorization', `Bearer ${token}`)
      .send({
        installationId: 'i',
        agent: 'claude',
        sessionId: 's',
        prompt: 'p',
        eval: { of: 'x', side: 'both' },
      })
      .expect(400);
  });
});
