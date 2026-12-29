import type { NestExpressApplication } from '@nestjs/platform-express';
import { ENV, type Env } from './env/env.js';

// What main.ts and the e2e test both apply, so tests run the app as deployed.
export function configureApp(
  app: NestExpressApplication,
): NestExpressApplication {
  // A batch is at most 500 events; transcript lines can be large. Bigger: 413.
  app.useBodyParser('json', { limit: '10mb' });
  app.enableShutdownHooks(); // closes the database pool on SIGTERM
  // Behind one reverse proxy (deploy/compose.yaml's Caddy): the client's IP
  // (rate limits) and https (secure cookies) come from X-Forwarded-*.
  if (app.get<Env>(ENV).TRUST_PROXY) app.set('trust proxy', 1);
  return app;
}
