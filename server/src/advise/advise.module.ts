import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module.js';
import { EnvModule } from '../env/env.module.js';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import { AdviseController } from './advise.controller.js';
import { AdviseRepository } from './advise.repository.js';
import { AdviseService } from './advise.service.js';

// The LLM and the embedder are the analysis module's (exported).
@Module({
  imports: [EnvModule, AnalysisModule],
  controllers: [AdviseController],
  providers: [AdviseService, AdviseRepository, IngestTokenGuard],
})
export class AdviseModule {}
