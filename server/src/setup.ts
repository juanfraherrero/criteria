import type { NestExpressApplication } from '@nestjs/platform-express';

// What main.ts and the e2e test both apply, so tests run the app as deployed.
export function configureApp(
  app: NestExpressApplication,
): NestExpressApplication {
  // A batch is at most 500 events; transcript lines can be large. Bigger: 413.
  app.useBodyParser('json', { limit: '10mb' });
  app.enableShutdownHooks(); // closes the database pool on SIGTERM
  return app;
}
