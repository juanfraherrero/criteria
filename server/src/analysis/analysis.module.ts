import { Module } from '@nestjs/common';
import { ENV, type Env } from '../env/env.js';
import { EnvModule } from '../env/env.module.js';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import { AnalysisController } from './analysis.controller.js';
import { AnalysisRepository } from './analysis.repository.js';
import { AnalysisService, GITHUB_CLIENT } from './analysis.service.js';
import { GithubClient } from './github.js';
import { InsightsRepository } from './insights.repository.js';
import { InsightsService, LLM } from './insights.service.js';
import { AnthropicLlm } from './llm.js';
import { ReplaysRepository } from './replays.js';
import { EMBEDDER, embedderProvider } from './voyage.js';

@Module({
  imports: [EnvModule],
  controllers: [AnalysisController],
  // The pipeline module shares the same LLM and embedder.
  exports: [
    LLM,
    EMBEDDER,
    AnalysisRepository,
    AnalysisService,
    InsightsService,
  ],
  providers: [
    AnalysisService,
    AnalysisRepository,
    InsightsService,
    InsightsRepository,
    IngestTokenGuard,
    embedderProvider,
    ReplaysRepository,
    {
      provide: LLM,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.ANTHROPIC_API_KEY ? new AnthropicLlm(env.ANTHROPIC_API_KEY) : null,
    },
    {
      provide: GITHUB_CLIENT,
      inject: [ENV],
      useFactory: (env: Env) =>
        new GithubClient(
          env.GITHUB_TOKEN,
          env.GITHUB_API_URL,
          fetch,
          env.GITHUB_OWNER_TOKENS,
        ),
    },
  ],
})
export class AnalysisModule {}
