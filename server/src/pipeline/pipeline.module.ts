import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module.js';
import { EnvModule } from '../env/env.module.js';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import {
  GROUPING_STORE,
  GroupingRepository,
} from './grouping/grouping.repository.js';
import { GroupingService } from './grouping/grouping.service.js';
import {
  EXTRACT_STORE,
  ExtractRepository,
} from './extract/extract.repository.js';
import { ExtractService } from './extract/extract.service.js';
import { PipelineController } from './pipeline.controller.js';
import { PipelineService } from './pipeline.service.js';

// The insight pipeline's stages that run on the server
// (docs/insight-pipeline.md). Stages B (grouping) and C (extract) are wired.
@Module({
  imports: [EnvModule, AnalysisModule],
  controllers: [PipelineController],
  exports: [PipelineService],
  providers: [
    PipelineService,
    GroupingService,
    ExtractService,
    ExtractRepository,
    { provide: EXTRACT_STORE, useExisting: ExtractRepository },
    GroupingRepository,
    { provide: GROUPING_STORE, useExisting: GroupingRepository },
    IngestTokenGuard,
  ],
})
export class PipelineModule {}
