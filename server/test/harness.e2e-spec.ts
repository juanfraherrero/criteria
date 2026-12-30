import { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { z } from 'zod';
import { AppModule } from './../src/app.module.js';
import { AuthService } from './../src/auth/auth.service.js';
import { asOrganization, LlmBroker } from './../src/analysis/broker.js';
import { configureApp } from './../src/setup.js';
import { E2E_ORGANIZATION, E2E_TOKEN } from './organization.js';

// Analysis without an API key (docs/insight-pipeline.md → Without API keys):
// `criteria analyze` polls for the model calls the stages are waiting on and
// answers them. Jobs never cross organizations. Needs DATABASE_URL; runs
// without ANTHROPIC_API_KEY (the e2e default).
const tag = randomUUID().slice(0, 8);

describe('Harness jobs (e2e)', () => {
  let app: INestApplication<App>;
  let outsider: string;
  const server = () => request(app.getHttpServer());
  const bearer = (t = E2E_TOKEN) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.VOYAGE_API_KEY;
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(
      module.createNestApplication<NestExpressApplication>(),
    ) as INestApplication<App>;
    await app.init();
    const auth = app.get(AuthService);
    const org = await auth.createOrganization({
      name: `Harness outsiders ${tag}`,
      githubOwners: [`harness-${tag}`],
    });
    const user = await auth.addMember(org.id, `mallory-${tag}`, 'owner');
    outsider = (await auth.issueToken(user.id, org.id, 'e2e')).token;
  });

  afterAll(async () => {
    await app.close();
  });

  it('says the model is the harness and there are no embeddings, to members only', async () => {
    await server().get('/v1/analysis/harness').expect(401);
    const res = await server().get('/v1/analysis/harness').set(bearer()).expect(200);
    expect(res.body).toEqual({ model: 'harness', embeddings: false });
  });

  it('serves a waiting model call to its organization, checks the answer and returns it', async () => {
    await server()
      .post('/v1/analysis/harness/next')
      .set(bearer())
      .send({ waitSeconds: 0 })
      .expect(204);
    const broker = app.get(LlmBroker);
    const call = asOrganization(E2E_ORGANIZATION, () =>
      broker.structured('claude-haiku-5-5', 'sys', `prompt ${tag}`, z.object({ name: z.string().min(1) })),
    );

    await server()
      .post('/v1/analysis/harness/next')
      .set(bearer(outsider))
      .send({ waitSeconds: 0 })
      .expect(204);
    const next = await server()
      .post('/v1/analysis/harness/next')
      .set(bearer())
      .send({ waitSeconds: 1 })
      .expect(200);
    const job = next.body.job;
    expect(job).toMatchObject({ model: 'claude-haiku-5-5', system: 'sys', prompt: `prompt ${tag}` });
    expect(job.schema).toMatchObject({ type: 'object', required: ['name'] });

    await server()
      .post(`/v1/analysis/harness/jobs/${job.id}`)
      .set(bearer(outsider))
      .send({ output: { name: 'stolen' } })
      .expect(404);
    const bad = await server()
      .post(`/v1/analysis/harness/jobs/${job.id}`)
      .set(bearer())
      .send({ output: { name: '' } })
      .expect(422);
    expect(bad.body.issues).toContain('name');
    await server()
      .post(`/v1/analysis/harness/jobs/${job.id}`)
      .set(bearer())
      .send({ output: { name: 'Exports' }, usage: { inputTokens: 3, outputTokens: 2 } })
      .expect(200, { status: 'done' });
    await expect(call).resolves.toMatchObject({ output: { name: 'Exports' } });
  });
});
