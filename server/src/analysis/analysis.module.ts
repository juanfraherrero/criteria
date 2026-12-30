import { Module } from '@nestjs/common';
import { ENV, type Env } from '../env/env.js';
import { EnvModule } from '../env/env.module.js';
import { AnalysisController } from './analysis.controller.js';
import { AnalysisRepository } from './analysis.repository.js';
import { AnalysisService, GITHUB_CLIENT } from './analysis.service.js';
import { GithubClient } from './github.js';
import { InsightsRepository } from './insights.repository.js';
import { ANALYSIS_LLM, InsightsService, LLM } from './insights.service.js';
import { LlmBroker } from './broker.js';
import { HarnessController } from './harness.controller.js';
import { AnthropicLlm, type Llm } from './llm.js';
import { ReplaysRepository } from './replays.js';
import { EMBEDDER, embedderProvider } from './voyage.js';

@Module({
  imports: [EnvModule],
  controllers: [AnalysisController, HarnessController],
  // The pipeline module shares the same LLM and embedder.
  exports: [
    LLM,
    ANALYSIS_LLM,
    LlmBroker,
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
    embedderProvider,
    ReplaysRepository,
    {
      provide: LLM,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.ANTHROPIC_API_KEY ? new AnthropicLlm(env.ANTHROPIC_API_KEY) : null,
    },
    // One broker per server: jobs wait in memory for a harness to take them.
    { provide: LlmBroker, useFactory: () => new LlmBroker() },
    {
      provide: ANALYSIS_LLM,
      inject: [LLM, LlmBroker],
      useFactory: (llm: Llm | null, broker: LlmBroker): Llm => llm ?? broker,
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
