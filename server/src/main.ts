import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { loadEnv } from './env/env.js';
import { configureApp } from './setup.js';

async function bootstrap() {
  const env = loadEnv(); // fails fast, before Nest starts, on a bad environment
  const app = configureApp(
    await NestFactory.create<NestExpressApplication>(AppModule),
  );
  await app.listen(env.PORT);
}
await bootstrap();
