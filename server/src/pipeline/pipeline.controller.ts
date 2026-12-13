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
  type GroupingResult,
} from './grouping/grouping.schemas.js';
import { GroupingService } from './grouping/grouping.service.js';

// Pipeline jobs, run on demand. Same token as ingest for the POC.
@Controller('v1/analysis')
@UseGuards(IngestTokenGuard)
export class PipelineController {
  constructor(
    private readonly grouping: GroupingService,
    private readonly extract: ExtractService,
  ) {}

  // Builds the repo's grouping tree (categories, then a tree per category),
  // then extracts the insights of every node.
  @Post('pipeline')
  @HttpCode(200)
  async run(
    @Body({ schema: groupingRequestSchema }) req: GroupingRequest,
  ): Promise<GroupingResult & { extract: ExtractResult }> {
    const grouped = await this.grouping.run(req);
    return {
      ...grouped,
      extract: await this.extract.run({
        repo: req.repo,
        minCount: req.minCount,
        force: req.force,
      }),
    };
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
