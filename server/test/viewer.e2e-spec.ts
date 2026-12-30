import { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { randomUUID } from 'node:crypto';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/setup.js';
import { claimRepo, E2E_TOKEN, E2E_ORGANIZATION } from './organization.js';
import {
  adviceLog,
  replayRuns,
  categoryModels,
  EMBEDDING_DIMENSIONS,
  groups,
  insights,
} from './../src/db/schema.js';
import { sessionId } from './../src/ingest/ids.js';
import { hashPassword } from './../src/viewer/auth.js';

// The viewer over a real database: sign-in, the session list, polling a
// session's events, and one event's raw payload. Needs DATABASE_URL (as
// criteria_writer) and a personal API token, like app.e2e-spec.ts.
const password = 'e2e master password, long enough';

describe('Viewer (e2e)', () => {
  let app: INestApplication<App>;
  let cookie: string;
  const installation = {
    id: randomUUID(),
    host: 'viewer-e2e',
    osUser: 'ci',
    thoughtVersion: 'test',
  };
  const session = `viewer-${randomUUID()}`;
  const readAt = new Date().toISOString();

  beforeAll(async () => {
    process.env.UI_PASSWORD_HASH = await hashPassword(password);
    process.env.UI_SESSION_SECRET = 'v'.repeat(48);
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(
      module.createNestApplication<NestExpressApplication>(),
    ) as INestApplication<App>;
    await app.init();
    await request(app.getHttpServer())
      .post('/v1/events')
      .set('Authorization', `Bearer ${E2E_TOKEN}`)
      .send({
        installation,
        events: [
          {
            seq: 1,
            agent: 'claude',
            kind: 'hook',
            sessionId: session,
            readAt,
            payload: {
              session_id: session,
              hook_event_name: 'UserPromptSubmit',
              prompt: 'sum <b>these</b>',
              prompt_id: 'p1',
            },
          },
          {
            seq: 2,
            agent: 'claude',
            kind: 'transcript',
            sessionId: session,
            turnId: 'p1',
            readAt,
            payload: {
              type: 'assistant',
              message: { content: [{ type: 'text', text: 'the total is 21' }] },
            },
          },
        ],
      })
      .expect(200);
  });

  afterAll(async () => {
    delete process.env.UI_PASSWORD_HASH;
    delete process.env.UI_SESSION_SECRET;
    await app.close();
  });

  const server = () => request(app.getHttpServer());

  it('serves the page with a strict, nonce-based CSP', async () => {
    const res = await server().get('/ui').expect(200);
    expect(res.headers['content-type']).toContain('text/html');
    const csp = res.headers['content-security-policy'];
    expect(csp).toMatch(/script-src 'nonce-[^']+'/);
    expect(csp).toContain("default-src 'none'");
    const nonce = csp.match(/nonce-([^']+)/)[1];
    expect(res.text).toContain(`<script nonce="${nonce}" type="module">`);
    expect(res.text).toContain(`<style nonce="${nonce}">`);
    expect(res.text).toContain('data-page="traces"');
    expect(res.text).toContain('data-page="insights"');
    expect(res.text).toContain('data-page="impact" aria-label="Criteria home"');
    expect(res.text).toContain('<title>Criteria</title>');
    expect(res.text).toContain('name="application-name" content="Criteria"');
    expect(res.text).toContain('Sign in to Criteria');
    expect(res.text).toContain('id="impact">Criteria</a>');
    expect(res.text).toContain('aria-controls="session-sidebar"');
    expect(res.text).toContain('With Criteria');
    expect(res.text).toContain('Without Criteria');
    expect(res.text).not.toContain('data-page="engine"');
    const dock = res.text
      .split('<footer id="dock" hidden>')[1]
      .split('</footer>')[0];
    expect(dock).toContain('aria-label="Search workspace"');
    expect(dock).toContain('aria-keyshortcuts="Meta+k Control+k"');
    expect(dock).toContain('aria-label="Sign out"');
    const nav = dock
      .split('<nav aria-label="Workspace">')[1]
      .split('</nav>')[0];
    expect([...nav.matchAll(/data-page="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'impact',
      'insights',
      'traces',
    ]);
    expect(res.text).toContain('data:image/svg+xml,');
    expect(res.text).toContain('noindex, nofollow');
    for (const path of [
      'features',
      'features/launched',
      'features/org~repo~pr-1/attempts',
      'features/a/contributors/traces',
      'insights/attempts',
      'insights/replays',
      'insights/impact',
      'impact',
      'traces/' + randomUUID() + '/turns',
      'traces/' + randomUUID() + '/conversation',
      'traces/' + randomUUID() + '/events',
      'traces',
      'compare/a/b',
      'board',
    ]) {
      await server()
        .get('/ui/' + path)
        .expect('Content-Type', /html/)
        .expect(200);
    }
    await server().get('/ui/api/unknown').expect(404);
    await server().get('/ui/insights/groups').expect(404);
    await server().get('/ui/engine').expect(404);
  });

  it('keeps the API closed without a session, and refuses a wrong password', async () => {
    await server().get('/ui/api/sessions').expect(401);
    await server().get('/ui/api/avatars/acme').expect(401);
    await server().post('/ui/login').send({ password: 'wrong' }).expect(401);
    await server().post('/ui/login').send({}).expect(400);
    await server()
      .post('/ui/login')
      .send({ password, rememberMe: 'true' })
      .expect(400);
  });

  it('signs in with the master password: an HttpOnly, SameSite=Strict cookie', async () => {
    const res = await server().post('/ui/login').send({ password }).expect(204);
    const set = String(res.headers['set-cookie']);
    expect(set).toMatch(/criteria_ui=[^;]+/);
    expect(set).toContain('HttpOnly');
    expect(set).toContain('SameSite=Strict');
    expect(set).toContain('Max-Age=43200;');
    // The rest of the file reads as a member of the e2e organization.
    const member = await server()
      .post('/ui/login')
      .send({ password: E2E_TOKEN })
      .expect(204);
    cookie = String(member.headers['set-cookie']).split(';')[0];
  });

  it('remembers the viewer for 30 days when requested', async () => {
    const res = await server()
      .post('/ui/login')
      .send({ password, rememberMe: true })
      .expect(204);
    const set = String(res.headers['set-cookie']);
    expect(set).toContain('Max-Age=2592000;');
    expect(set).toContain('Path=/ui;');
    expect(set).toContain('HttpOnly');
    expect(set).toContain('SameSite=Strict');
    await server()
      .get('/ui/api/sessions')
      .set('Cookie', set.split(';')[0])
      .expect(200);
  });

  it('shows the demo view: repos, replays with their sessions and evaluation, the player, features and insights', async () => {
    const repo = `acme/viewer-${randomUUID().slice(0, 8)}`;
    await claimRepo(app.get(getDrizzleToken()), repo);
    const run = (side: 'with' | 'without', n: number, cost: number) => ({
      task: '4',
      side,
      run: n,
      prompt: 'Add an Export CSV button',
      sessionId: n === 1 && side === 'with' ? session : null,
      costUsd: cost,
      turns: 5,
      durationS: 30,
      checkPassed: true,
      patchLines: 100,
      ...(side === 'with'
        ? {
            evaluation: {
              hiddenPassed: 4,
              hiddenTotal: 4,
              testsRun: true,
              judge: 'win' as const,
            },
          }
        : {}),
    });
    const upload = {
      repo,
      experiment: 'e2e',
      model: 'claude-sonnet-5-5',
      runs: [run('without', 1, 0.3), run('with', 1, 0.2)],
    };
    const token = `Bearer ${E2E_TOKEN}`;
    await server().post('/v1/analysis/replays').send(upload).expect(401);
    await server()
      .post('/v1/analysis/replays')
      .set('Authorization', token)
      .send(upload)
      .expect(200, { saved: 2 });
    // Re-uploading replaces instead of adding.
    await server()
      .post('/v1/analysis/replays')
      .set('Authorization', token)
      .send(upload)
      .expect(200);

    await server().get(`/ui/api/replays?repo=${repo}`).expect(401);
    const repos = await server()
      .get('/ui/api/repos')
      .set('Cookie', cookie)
      .expect(200);
    expect(repos.body).toContain(repo);
    await server()
      .get('/ui/api/avatars/bad.name')
      .set('Cookie', cookie)
      .expect(400);
    await server()
      .get('/ui/api/avatars/' + randomUUID())
      .set('Cookie', cookie)
      .expect(404);
    const photo = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response('photo', { headers: { 'Content-Type': 'image/jpeg' } }),
      );
    try {
      await server()
        .get('/ui/api/avatars/acme')
        .set('Cookie', cookie)
        .expect('Content-Type', 'image/jpeg')
        .expect('Cache-Control', 'private, max-age=3600')
        .expect(200, Buffer.from('photo'));
      expect(photo).toHaveBeenCalledWith(
        'https://avatars.githubusercontent.com/acme?s=96',
        expect.objectContaining({ redirect: 'error' }),
      );
      photo.mockResolvedValue(new Response('not a photo'));
      await server()
        .get('/ui/api/avatars/acme')
        .set('Cookie', cookie)
        .expect(404);
    } finally {
      photo.mockRestore();
    }
    const replays = await server()
      .get(`/ui/api/replays?repo=${repo}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(replays.body).toHaveLength(2);
    const withRun = replays.body.find(
      (r: { side: string }) => r.side === 'with',
    );
    expect(withRun).toMatchObject({
      task: '4',
      model: 'claude-sonnet-5-5',
      costUsd: 0.2,
      session: { agent: 'claude', externalId: session },
      evaluation: {
        hiddenPassed: 4,
        hiddenTotal: 4,
        testsRun: true,
        judge: 'win',
      },
    });
    // The player: the run's session as a timeline, behind the UI session.
    const play = `/ui/api/sessions/${withRun.session.id}/playback`;
    await server().get(play).expect(401);
    const pb = await server().get(play).set('Cookie', cookie).expect(200);
    expect(pb.body.lines).toEqual([
      expect.objectContaining({ kind: 'text', text: 'the total is 21', t: 0 }),
    ]);
    await server()
      .get(`/ui/api/sessions/${randomUUID()}/playback`)
      .set('Cookie', cookie)
      .expect(404);
    for (const path of ['features', 'insights']) {
      const res = await server()
        .get(`/ui/api/${path}?repo=${repo}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(res.body).toEqual([]);
    }
    await server()
      .get('/ui/api/features?repo=nope')
      .set('Cookie', cookie)
      .expect(400);
  });

  it('serves the repo’s groups tree with its insights, and the impact of its replays', async () => {
    const repo = `acme/groups-${randomUUID().slice(0, 8)}`;
    await claimRepo(app.get(getDrizzleToken()), repo);
    const db: NodePgDatabase = app.get(getDrizzleToken());
    const id = (n: string) => `${repo}#${n}`;
    const centroid = Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    const node = (
      n: string,
      over: Partial<typeof groups.$inferInsert> = {},
    ) => ({
      id: id(n),
      repo,
      category: 'ux',
      depth: 0,
      centroid,
      members: 8,
      version: 1,
      ...over,
    });
    await db.insert(groups).values(node('root', { name: 'UI work' }));
    await db.insert(groups).values([
      node('forms', {
        parentId: id('root'),
        depth: 1,
        members: 5,
        name: 'Forms',
        noFit: ['a1', 'a2'],
      }),
      node('icons', { parentId: id('root'), depth: 1, members: 3 }),
    ]);
    await db.insert(categoryModels).values({
      repo,
      model: {},
      labels: ['ux'],
      unsureRate: 0.4,
    });
    const insight = (over: Partial<typeof insights.$inferInsert>) => ({
      organizationId: E2E_ORGANIZATION,
      repo,
      category: 'ux',
      kind: 'repo',
      text: 'Run make check',
      appliesWhen: '',
      evidence: [],
      savings: '',
      model: 'test',
      promptVersion: 'test',
      nodeId: id('forms'),
      ...over,
    });
    await db.insert(insights).values([
      // The API sorts by creation time. One insert gives both rows the same default timestamp.
      insight({
        source: 'friction',
        deliverKind: 'fact',
        evidenceCount: 3,
        createdAt: new Date(0),
      }),
      insight({
        source: 'pattern',
        deliverKind: 'playbook',
        text: 'Add a form field',
        steps: ['read the form', 'edit it', 'run the check'],
        savingUsd: 0.25,
      }),
      insight({ nodeId: null, text: 'legacy, no node' }),
      insight({ active: false, text: 'replaced' }),
    ]);

    await server().get(`/ui/api/groups?repo=${repo}`).expect(401);
    await server().get(`/ui/api/impact?repo=${repo}`).expect(401);
    await server().get('/ui/api/impact/summary').expect(401);
    await server()
      .get('/ui/api/groups?repo=nope')
      .set('Cookie', cookie)
      .expect(400);
    await server()
      .get('/ui/api/impact?repo=nope')
      .set('Cookie', cookie)
      .expect(400);

    const res = await server()
      .get(`/ui/api/groups?repo=${repo}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      category: 'ux',
      unsureRate: 0.4,
      newCategoryAlarm: true,
      root: {
        id: id('root'),
        name: 'UI work',
        depth: 0,
        members: 8,
        insights: [],
      },
    });
    const [forms, icons] = res.body[0].root.children;
    expect(icons).toMatchObject({
      name: 'ux',
      members: 3,
      noFit: [],
      children: [],
    });
    expect(forms).toMatchObject({
      name: 'Forms',
      depth: 1,
      noFit: ['a1', 'a2'],
    });
    expect(forms.insights).toEqual([
      {
        id: expect.any(String),
        kind: 'fact',
        source: 'friction',
        text: 'Run make check',
        steps: [],
        evidenceCount: 3,
        savingUsd: null,
      },
      expect.objectContaining({
        kind: 'playbook',
        steps: ['read the form', 'edit it', 'run the check'],
        savingUsd: 0.25,
      }),
    ]);
    // A repository of the organization with no groups yet: an empty list.
    // One that isn't the organization's: 404, whether it exists or not.
    const empty = `acme/none-${randomUUID().slice(0, 8)}`;
    await server()
      .get(`/ui/api/groups?repo=${empty}`)
      .set('Cookie', cookie)
      .expect(404);
    await claimRepo(db, empty);
    await server()
      .get(`/ui/api/groups?repo=${empty}`)
      .set('Cookie', cookie)
      .expect(200, []);

    const run = (side: 'with' | 'without', n: number, over = {}) => ({
      task: '9',
      side,
      run: n,
      prompt: 'Add a field',
      sessionId: null,
      costUsd: 1,
      turns: 4,
      durationS: 20,
      checkPassed: true,
      patchLines: 10,
      ...over,
    });
    await server()
      .post('/v1/analysis/replays')
      .set('Authorization', `Bearer ${E2E_TOKEN}`)
      .send({
        repo,
        experiment: 'e2e',
        model: 'claude-sonnet-5-5',
        runs: [
          run('without', 1, { costUsd: 2 }),
          run('without', 2, { costUsd: 2, checkPassed: false }),
          run('with', 1, {
            evaluation: {
              hiddenPassed: 2,
              hiddenTotal: 2,
              testsRun: true,
              judge: 'win',
            },
          }),
          run('with', 2, {
            costUsd: 3,
            evaluation: {
              hiddenPassed: 1,
              hiddenTotal: 2,
              testsRun: false,
              judge: 'loss',
            },
          }),
        ],
      })
      .expect(200);
    const summary = await server()
      .get('/ui/api/impact/summary')
      .set('Cookie', cookie)
      .expect(200);
    expect(
      summary.body.find((item: { repo: string }) => item.repo === repo),
    ).toMatchObject({
      tasks: 1,
      matched: 1,
      with: { runs: 2, successes: 1, costPerSuccessUsd: 4 },
      without: { runs: 2, successes: 1, costPerSuccessUsd: 4 },
    });
    expect(summary.text).not.toContain('Add a field');
    const impact = await server()
      .get(`/ui/api/impact?repo=${repo}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(impact.body.without).toMatchObject({
      runs: 2,
      successes: 1,
      totalCostUsd: 4,
      costPerSuccessUsd: 4,
      medianCostUsd: 2,
    });
    expect(impact.body.with).toMatchObject({
      runs: 2,
      successes: 1,
      costPerSuccessUsd: 4,
      hiddenPassRate: 0.75,
      testsRunRate: 0.5,
      judge: { win: 1, loss: 1, tie: 0 },
    });
    expect(impact.body.experiments).toHaveLength(1);
    expect(impact.body.experiments[0].tasks[0]).toMatchObject({
      task: '9',
      prompt: 'Add a field',
      with: { runs: 2 },
    });
  });

  it('lists the session with its first prompt', async () => {
    const res = await server()
      .get('/ui/api/sessions?limit=200')
      .set('Cookie', cookie)
      .expect(200);
    const s = res.body.find(
      (x: { externalId: string }) => x.externalId === session,
    );
    expect(s).toMatchObject({
      agent: 'claude',
      host: 'viewer-e2e',
      events: 2,
      firstPrompt: 'sum <b>these</b>',
      injected: false,
    });
  });

  it('opens a saved trace by ID only with a viewer session', async () => {
    const list = await server()
      .get('/ui/api/sessions?limit=200')
      .set('Cookie', cookie);
    const trace = list.body.find(
      (item: { externalId: string }) => item.externalId === session,
    );
    const path = '/ui/api/sessions/' + trace.id;
    await server().get(path).expect(401);
    await server()
      .get('/ui/api/sessions/bad')
      .set('Cookie', cookie)
      .expect(400);
    await server()
      .get('/ui/api/sessions/' + randomUUID())
      .set('Cookie', cookie)
      .expect(404);
    const result = await server().get(path).set('Cookie', cookie).expect(200);
    expect(result.body).toEqual(trace);
  });

  it('returns a session’s events after a seq, summarized, so the page polls only what is new', async () => {
    const list = await server()
      .get('/ui/api/sessions?limit=200')
      .set('Cookie', cookie);
    const id = list.body.find(
      (x: { externalId: string }) => x.externalId === session,
    ).id;
    const all = await server()
      .get(`/ui/api/sessions/${id}/events?after=0`)
      .set('Cookie', cookie)
      .expect(200);
    expect(
      all.body.map((e: { seq: number; role: string; text: string }) => [
        e.seq,
        e.role,
        e.text,
      ]),
    ).toEqual([
      [1, 'user', 'sum <b>these</b>'],
      [2, 'assistant', 'the total is 21'],
    ]);
    const none = await server()
      .get(`/ui/api/sessions/${id}/events?after=2`)
      .set('Cookie', cookie)
      .expect(200);
    expect(none.body).toEqual([]);
    await server()
      .get('/ui/api/sessions/not-a-uuid/events')
      .set('Cookie', cookie)
      .expect(400);
  });

  it('returns one event’s raw payload, and 404 for one that does not exist', async () => {
    const res = await server()
      .get(`/ui/api/events/${installation.id}/2`)
      .set('Cookie', cookie)
      .expect(200);
    expect(res.body).toMatchObject({ type: 'assistant' });
    await server()
      .get(`/ui/api/events/${installation.id}/999`)
      .set('Cookie', cookie)
      .expect(404);
  });

  it('links a real injection to one prompt and distinguishes empty eval replays', async () => {
    const db: NodePgDatabase = app.get(getDrizzleToken());
    const external = randomUUID();
    const repo = 'acme/' + external;
    await claimRepo(db, repo);
    const prompt = 'Run the checks';
    const block = '[criteria] Use make check';
    const hook = {
      sessionId: external,
      agent: 'claude',
      kind: 'hook',
      readAt,
      payload: {
        session_id: external,
        hook_event_name: 'UserPromptSubmit',
        prompt,
      },
    };
    const ingest = (id: string) =>
      server()
        .post('/v1/events')
        .set('Authorization', `Bearer ${E2E_TOKEN}`)
        .send({
          installation: { ...installation, id },
          events: [
            { ...hook, seq: 3 },
            {
              ...hook,
              seq: 4,
              kind: 'transcript',
              payload: { type: 'user', message: { content: prompt } },
            },
            { ...hook, seq: 5 },
          ],
        })
        .expect(200);
    await ingest(installation.id);
    for (const run of [1, 2]) {
      const id = run === 1 ? external : randomUUID();
      await db.insert(adviceLog).values({
        sessionId: id,
        repo,
        agent: 'claude',
        prompt,
        reason: 'eval replay',
        injected: run === 1,
        block: run === 1 ? block : '',
        latencyMs: 1,
      });
      await db.insert(replayRuns).values({
        sessionId: id,
        repo,
        experiment: 'e2e',
        task: '1',
        side: 'with',
        run,
        model: 'claude',
        prompt,
        checkPassed: true,
        patchLines: 1,
      });
    }
    const path =
      '/ui/api/sessions/' + sessionId(installation.id, 'claude', external);
    const get = async (url: string) =>
      (await server().get(url).set('Cookie', cookie).expect(200)).body;
    expect((await get(path)).injected).toBe(true);
    const events = await get(path + '/events');
    expect(events[0].advice).toEqual(block);
    expect((await get(path + '/events?after=4'))[0]).not.toHaveProperty(
      'advice',
    );
    expect((await get(path + '/playback')).lines).toMatchObject([
      { kind: 'prompt', text: prompt },
      { kind: 'advice', text: block },
    ]);
    expect(await get('/ui/api/replays?repo=' + repo)).toMatchObject([
      { injected: true },
      { injected: false },
    ]);
    // The log has no installation ID, so two identical external IDs are ambiguous.
    await ingest(randomUUID());
    expect((await get(path)).injected).toBe(false);
    expect((await get(path + '/events'))[0]).not.toHaveProperty('advice');
  });

  it('signs out', async () => {
    const res = await server()
      .post('/ui/logout')
      .set('Cookie', cookie)
      .expect(204);
    expect(String(res.headers['set-cookie'])).toMatch(/criteria_ui=;/);
  });
});
