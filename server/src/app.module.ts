import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ENV, type Env } from './env/env.js';
import { AdviseModule } from './advise/advise.module.js';
import { AnalysisModule } from './analysis/analysis.module.js';
import { AuthModule } from './auth/auth.module.js';
import { EvalModule } from './eval/eval.module.js';
import { EnvModule } from './env/env.module.js';
import { HealthController } from './health.controller.js';
import { PipelineModule } from './pipeline/pipeline.module.js';
import { IngestModule } from './ingest/ingest.module.js';
import { NotesModule } from './notes/notes.module.js';
import { ViewerModule } from './viewer/viewer.module.js';

// The app connects as criteria_writer (DATABASE_URL). Migrations aren't run here:
// they're a release step (`npm run db:migrate`, the `migrate` service in
// deploy/compose.yaml), run as the database owner.
@Module({
  imports: [
    EnvModule,
    DrizzleModule.forRootAsync({
      imports: [EnvModule],
      inject: [ENV],
      useFactory: (env: Env) => ({ drizzle, connection: env.DATABASE_URL }),
    }),
    AuthModule,
    IngestModule,
    ViewerModule,
    AnalysisModule,
    AdviseModule,
    NotesModule,
    PipelineModule,
    EvalModule,
  ],
  controllers: [HealthController],
  // Every parameter that declares a Zod schema is validated: 400 when it doesn't match.
  providers: [
    { provide: APP_PIPE, useValue: new StandardSchemaValidationPipe() },
  ],
})
export class AppModule {}
