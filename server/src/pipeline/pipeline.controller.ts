import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import {
  type ExtractRequest,
  extractRequestSchema,
  type ExtractResult,
} from './extract/extract.schemas.js';
import { ExtractService } from './extract/extract.service.js';
import {
  type GroupingRequest,
  groupingRequestSchema,
} from './grouping/grouping.schemas.js';
import { type PipelineResult, PipelineService } from './pipeline.service.js';

// Pipeline jobs, run on demand. Same token as ingest for the POC.
@Controller('v1/analysis')
@UseGuards(IngestTokenGuard)
export class PipelineController {
  constructor(
    private readonly pipeline: PipelineService,
    private readonly extract: ExtractService,
  ) {}

  // Builds the repo's grouping tree (categories, then a tree per category),
  // then extracts the insights of every node.
  @Post('pipeline')
  @HttpCode(200)
  run(
    @Body({ schema: groupingRequestSchema }) req: GroupingRequest,
  ): Promise<PipelineResult> {
    return this.pipeline.run(req);
  }

  // Extraction alone, over the tree already stored.
  @Post('pipeline/extract')
  @HttpCode(200)
  runExtract(
    @Body({ schema: extractRequestSchema }) req: ExtractRequest,
  ): Promise<ExtractResult> {
    return this.extract.run(req);
  }
}
