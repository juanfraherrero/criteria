import { Module } from '@nestjs/common';
import { ENV, type Env } from '../env/env.js';
import { EnvModule } from '../env/env.module.js';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import { AnalysisController } from './analysis.controller.js';
import { AnalysisRepository } from './analysis.repository.js';
import { AnalysisService, GITHUB_CLIENT } from './analysis.service.js';
import { GithubClient } from './github.js';

@Module({
  imports: [EnvModule],
  controllers: [AnalysisController],
  providers: [
    AnalysisService,
    AnalysisRepository,
    IngestTokenGuard,
    {
      provide: GITHUB_CLIENT,
      inject: [ENV],
      useFactory: (env: Env) =>
        new GithubClient(env.GITHUB_TOKEN, env.GITHUB_API_URL),
    },
  ],
})
export class AnalysisModule {}
