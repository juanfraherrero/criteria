import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module.js';
import { EnvModule } from '../env/env.module.js';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import {
  GROUPING_STORE,
  GroupingRepository,
} from './grouping/grouping.repository.js';
import { GroupingService } from './grouping/grouping.service.js';
import { PipelineController } from './pipeline.controller.js';

// The insight pipeline's stages that run on the server
// (docs/insight-pipeline.md). Stage B, grouping, is wired so far.
@Module({
  imports: [EnvModule, AnalysisModule],
  controllers: [PipelineController],
  providers: [
    GroupingService,
    GroupingRepository,
    { provide: GROUPING_STORE, useExisting: GroupingRepository },
    IngestTokenGuard,
  ],
})
export class PipelineModule {}
