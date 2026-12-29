import { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AuthService } from './../src/auth/auth.service.js';
import { configureApp } from './../src/setup.js';

// Organizations end to end (docs/organizations.md): two organizations on one
// server never see each other's sessions or repositories; tokens, `criteria
// login`'s device codes, settings and GitHub sign-in. Needs DATABASE_URL (a
// migrated database, as criteria_writer). A fake GitHub answers OAuth.
const tag = randomUUID().slice(0, 8);
const ownerA = `orga-${tag}`;
const ownerB = `orgb-${tag}`;
const githubId = Math.floor(Math.random() * 1e9);

describe('Organizations (e2e)', () => {
  let app: INestApplication<App>;
  let auth: AuthService;
  let github: Server;
  let alice: string; // owner of A
  let bob: string; // member of B
  let orgA: string;
  let orgB: string;
  const saved = { ...process.env };

  beforeAll(async () => {
    github = createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url?.startsWith('/login/oauth/access_token'))
        return res.end(JSON.stringify({ access_token: 'gho_fake' }));
      if (req.url === '/user')
        return res.end(
          JSON.stringify({ id: githubId, login: `dave-${tag}`, name: 'Dave' }),
        );
      if (req.url?.startsWith('/user/memberships/orgs'))
        return res.end(JSON.stringify([{ organization: { login: ownerA } }]));
      res.statusCode = 404;
      res.end('{}');
    });
    await new Promise<void>((r) => github.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      UI_SESSION_SECRET: 'o'.repeat(48),
      GITHUB_CLIENT_ID: 'Iv1.fake',
      GITHUB_CLIENT_SECRET: 'fake-client-secret-0123456789',
      GITHUB_WEB_URL: base,
      GITHUB_API_URL: base,
    });
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(
      module.createNestApplication<NestExpressApplication>(),
    ) as INestApplication<App>;
    await app.init();
    auth = app.get(AuthService);

    const a = await auth.createOrganization({
      name: `A ${tag}`,
      githubOwners: [ownerA],
    });
    const b = await auth.createOrganization({
      name: `B ${tag}`,
      githubOwners: [ownerB],
    });
    orgA = a.id;
    orgB = b.id;
    const ua = await auth.addMember(orgA, `alice-${tag}`, 'owner');
    const ub = await auth.addMember(orgB, `bob-${tag}`, 'member');
    alice = (await auth.issueToken(ua.id, orgA, 'laptop')).token;
    bob = (await auth.issueToken(ub.id, orgB, 'laptop')).token;
  });

  afterAll(async () => {
    await app.close();
    await new Promise((r) => github.close(r));
    process.env = saved;
  });

  const server = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const batch = (installation: string, repo: string, session: string) => ({
    installation: {
      id: installation,
      host: 'e2e',
      osUser: 'ci',
      thoughtVersion: 'test',
    },
    events: [
      {
        seq: 1,
        agent: 'claude',
        kind: 'hook',
        sessionId: session,
        readAt: new Date().toISOString(),
        git: { repo, branch: 'feat/x', commit: 'abc' },
        payload: {
          session_id: session,
          hook_event_name: 'SessionStart',
          source: 'startup',
        },
      },
    ],
  });
  const uiLogin = async (token: string) => {
    const res = await server()
      .post('/ui/login')
      .send({ password: token })
      .expect(204);
    return String(res.headers['set-cookie']).split(';')[0];
  };

  const instA = randomUUID();
  const instB = randomUUID();
  const sessionA = `sa-${tag}`;
  const sessionB = `sb-${tag}`;

  it('says who a token is, and refuses unknown tokens', async () => {
    const me = await server().get('/v1/me').set(bearer(alice)).expect(200);
    expect(me.body).toMatchObject({
      organization: { id: orgA },
      user: { login: `alice-${tag}` },
      role: 'owner',
      legacyToken: false,
    });
    await server()
      .get('/v1/me')
      .set(bearer(`crt_${'x'.repeat(40)}`))
      .expect(401);
    await server().get('/v1/me').expect(401);
  });

  it('records into the token’s organization and claims its repositories only', async () => {
    await server()
      .post('/v1/events')
      .set(bearer(alice))
      .send(batch(instA, `${ownerA}/shop`, sessionA))
      .expect(200);
    await server()
      .post('/v1/events')
      .set(bearer(bob))
      .send(batch(instB, `${ownerB}/api`, sessionB))
      .expect(200);
    // B records in A's repository: the events are B's, the repository stays A's.
    await server()
      .post('/v1/events')
      .set(bearer(bob))
      .send({
        ...batch(instB, `${ownerA}/other`, sessionB),
        events: [
          { ...batch(instB, `${ownerA}/other`, sessionB).events[0], seq: 2 },
        ],
      })
      .expect(200);
    const repo = auth.repository;
    expect(await repo.repositoryOwner(`${ownerA}/shop`)).toBe(orgA);
    expect(await repo.repositoryOwner(`${ownerB}/api`)).toBe(orgB);
    expect(await repo.repositoryOwner(`${ownerA}/other`)).toBeNull();
    expect(await repo.installationOrganization(instA)).toBe(orgA);
  });

  it('refuses a token of another organization on a registered installation (409)', async () => {
    const res = await server()
      .post('/v1/events')
      .set(bearer(bob))
      .send(batch(instA, `${ownerB}/api`, sessionB))
      .expect(409);
    expect(res.body.message).toMatch(/criteria login/);
  });

  it('answers 404 for another organization’s repository on every repo endpoint', async () => {
    await server()
      .post('/v1/analysis/sync')
      .set(bearer(bob))
      .send({ repo: `${ownerA}/shop` })
      .expect(404);
    await server()
      .get(`/v1/analysis/insights?repo=${ownerA}/shop`)
      .set(bearer(bob))
      .expect(404);
    await server()
      .post('/v1/analysis/pipeline')
      .set(bearer(bob))
      .send({ repo: `${ownerA}/shop` })
      .expect(404);
    await server()
      .get(`/v1/analysis/insights?repo=${ownerA}/shop`)
      .set(bearer(alice))
      .expect(200);
    const advice = await server()
      .post('/v1/advise')
      .set(bearer(bob))
      .send({
        installationId: instB,
        agent: 'claude',
        sessionId: `adv-${tag}`,
        prompt: 'add a button',
        repo: `${ownerA}/shop`,
      })
      .expect(200);
    expect(advice.body).toEqual({
      additionalContext: '',
      reason: 'repo not in organization',
    });
    await server()
      .get(`/v1/eval/seed/${sessionA}`)
      .set(bearer(bob))
      .expect(404);
  });

  it('shows each organization only its own sessions and events in the UI', async () => {
    const cookieA = await uiLogin(alice);
    const cookieB = await uiLogin(bob);
    const me = await server()
      .get('/ui/api/me')
      .set('Cookie', cookieA)
      .expect(200);
    expect(me.body).toMatchObject({
      user: { login: `alice-${tag}` },
      organization: { id: orgA },
      role: 'owner',
    });
    const listA = await server()
      .get('/ui/api/sessions?limit=200')
      .set('Cookie', cookieA)
      .expect(200);
    const listB = await server()
      .get('/ui/api/sessions?limit=200')
      .set('Cookie', cookieB)
      .expect(200);
    const ids = (l: { externalId: string; id: string }[]) =>
      l.map((s) => s.externalId);
    expect(ids(listA.body)).toContain(sessionA);
    expect(ids(listA.body)).not.toContain(sessionB);
    expect(ids(listB.body)).toContain(sessionB);
    expect(ids(listB.body)).not.toContain(sessionA);
    const a = listA.body.find(
      (s: { externalId: string }) => s.externalId === sessionA,
    );
    await server()
      .get(`/ui/api/sessions/${a.id}`)
      .set('Cookie', cookieB)
      .expect(404);
    await server()
      .get(`/ui/api/sessions/${a.id}/events`)
      .set('Cookie', cookieB)
      .expect(404);
    await server()
      .get(`/ui/api/events/${instA}/1`)
      .set('Cookie', cookieB)
      .expect(404);
    await server()
      .get(`/ui/api/events/${instA}/1`)
      .set('Cookie', cookieA)
      .expect(200);
    await server()
      .get(`/ui/api/features?repo=${ownerA}/shop`)
      .set('Cookie', cookieB)
      .expect(404);
    await server()
      .get(`/ui/api/features?repo=${ownerA}/shop`)
      .set('Cookie', cookieA)
      .expect(200);
  });

  it('logs in a device: code, approval in the browser, one token', async () => {
    const start = await server()
      .post('/v1/auth/device')
      .send({ clientName: 'alice-mbp' })
      .expect(200);
    const { deviceCode, userCode, verificationUriComplete } = start.body;
    expect(userCode).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);
    expect(verificationUriComplete).toContain(`/ui/device?code=${userCode}`);
    const poll = () =>
      server().post('/v1/auth/device/token').send({ deviceCode }).expect(200);
    expect((await poll()).body).toEqual({ status: 'pending' });

    const cookie = await uiLogin(alice);
    const seen = await server()
      .get(`/ui/api/device/${userCode.toLowerCase()}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(seen.body).toEqual({ userCode, clientName: 'alice-mbp' });
    await server()
      .post('/ui/api/device/decide')
      .set('Cookie', cookie)
      .send({ code: userCode, approve: true })
      .expect(200);

    const done = (await poll()).body;
    expect(done).toMatchObject({
      status: 'approved',
      organization: { slug: expect.any(String) },
      user: { login: `alice-${tag}` },
    });
    const me = await server().get('/v1/me').set(bearer(done.token)).expect(200);
    expect(me.body.organization.id).toBe(orgA);
    expect((await poll()).body).toEqual({ status: 'expired' }); // only once
    await server()
      .post('/ui/api/device/decide')
      .set('Cookie', cookie)
      .send({ code: userCode, approve: true })
      .expect(404);
  });

  it('lets owners manage members and tokens, and members only their own', async () => {
    const cookieA = await uiLogin(alice);
    const added = await server()
      .post('/ui/api/org/members')
      .set('Cookie', cookieA)
      .send({ login: `carol-${tag}`, role: 'member' })
      .expect(200);
    const carol = await server()
      .post('/ui/api/org/tokens')
      .set('Cookie', cookieA)
      .send({ name: 'ci', login: `carol-${tag}` })
      .expect(200);
    await server().get('/v1/me').set(bearer(carol.body.token)).expect(200);

    const cookieC = await uiLogin(carol.body.token);
    await server()
      .post('/ui/api/org/members')
      .set('Cookie', cookieC)
      .send({ login: 'x' })
      .expect(403);
    const own = await server()
      .get('/ui/api/org/tokens')
      .set('Cookie', cookieC)
      .expect(200);
    expect(own.body.map((t: { login: string }) => t.login)).toEqual([
      `carol-${tag}`,
    ]);
    const all = await server()
      .get('/ui/api/org/tokens')
      .set('Cookie', cookieA)
      .expect(200);
    expect(all.body.length).toBeGreaterThan(1);

    // Removing a member revokes their tokens at once.
    await server()
      .delete(`/ui/api/org/members/${added.body.userId}`)
      .set('Cookie', cookieA)
      .expect(204);
    await server().get('/v1/me').set(bearer(carol.body.token)).expect(401);
    await server().get('/ui/api/me').set('Cookie', cookieC).expect(401);
    // The last owner stays.
    const owners = await server()
      .get('/ui/api/org')
      .set('Cookie', cookieA)
      .expect(200);
    const self = owners.body.members.find(
      (m: { login: string }) => m.login === `alice-${tag}`,
    );
    await server()
      .delete(`/ui/api/org/members/${self.userId}`)
      .set('Cookie', cookieA)
      .expect(409);
  });

  it('revokes a token', async () => {
    const ua = await auth.repository.userByLogin(`alice-${tag}`);
    const { id, token } = await auth.issueToken(ua!.id, orgA, 'temp');
    await server().get('/v1/me').set(bearer(token)).expect(200);
    const cookie = await uiLogin(alice);
    await server()
      .delete(`/ui/api/org/tokens/${id}`)
      .set('Cookie', cookie)
      .expect(204);
    await server().get('/v1/me').set(bearer(token)).expect(401);
  });

  it('switches between the organizations a person belongs to', async () => {
    const ua = await auth.repository.userByLogin(`alice-${tag}`);
    await auth.repository.joinIfAbsent(orgB, ua!.id);
    const cookie = await uiLogin(alice);
    const res = await server()
      .post('/ui/api/session/organization')
      .set('Cookie', cookie)
      .send({ organizationId: orgB })
      .expect(204);
    const next = String(res.headers['set-cookie']).split(';')[0];
    const me = await server().get('/ui/api/me').set('Cookie', next).expect(200);
    expect(me.body).toMatchObject({
      organization: { id: orgB },
      role: 'member',
    });
    await server()
      .post('/ui/api/session/organization')
      .set('Cookie', cookie)
      .send({ organizationId: randomUUID() })
      .expect(404);
  });

  it('signs in with GitHub and joins the organization that lists its GitHub organization', async () => {
    const start = await server().get('/ui/auth/github').expect(302);
    const location = new URL(start.headers.location);
    expect(location.pathname).toBe('/login/oauth/authorize');
    expect(location.searchParams.get('scope')).toContain('read:org');
    const state = location.searchParams.get('state')!;
    const stateCookie = String(start.headers['set-cookie']).split(';')[0];

    await server()
      .get(`/ui/auth/github/callback?code=c&state=wrong`)
      .set('Cookie', stateCookie)
      .expect(400);
    const done = await server()
      .get(`/ui/auth/github/callback?code=c&state=${state}`)
      .set('Cookie', stateCookie)
      .expect(200);
    expect(done.text).toContain('http-equiv="refresh"');
    const session = String(done.headers['set-cookie'])
      .split(/,(?=\s*criteria_)/)
      .map((c) => c.trim().split(';')[0])
      .find((c) => c.startsWith('criteria_ui='))!;
    const me = await server()
      .get('/ui/api/me')
      .set('Cookie', session)
      .expect(200);
    expect(me.body).toMatchObject({
      user: { login: `dave-${tag}` },
      organization: { id: orgA },
      role: 'member',
    });
  });

  it('serves the device and settings pages with a nonce CSP', async () => {
    for (const path of ['/ui/device?code=BCDF-GHJK', '/ui/settings']) {
      const res = await server().get(path).expect(200);
      expect(res.headers['content-security-policy']).toMatch(
        /script-src 'nonce-/,
      );
    }
    const providers = await server().get('/ui/auth/providers').expect(200);
    expect(providers.body).toMatchObject({ github: true, token: true });
  });
});
