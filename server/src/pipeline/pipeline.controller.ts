import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import {
  type GroupingRequest,
  groupingRequestSchema,
  type GroupingResult,
} from './grouping/grouping.schemas.js';
import { GroupingService } from './grouping/grouping.service.js';

// Pipeline jobs, run on demand. Same token as ingest for the POC.
@Controller('v1/analysis')
@UseGuards(IngestTokenGuard)
export class PipelineController {
  constructor(private readonly grouping: GroupingService) {}

  // Builds the repo's grouping tree: categories, then a tree per category.
  @Post('pipeline')
  @HttpCode(200)
  run(
    @Body({ schema: groupingRequestSchema }) req: GroupingRequest,
  ): Promise<GroupingResult> {
    return this.grouping.run(req);
  }
}
