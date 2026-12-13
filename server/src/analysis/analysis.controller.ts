import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import type { InsightRow } from './insights.repository.js';
import {
  type InsightsRequest,
  insightsRequestSchema,
} from './insights.schemas.js';
import { type InsightsResult, InsightsService } from './insights.service.js';
import type { Digest } from './digest.js';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import {
  type SyncRequest,
  syncRequestSchema,
  type SyncResult,
} from './analysis.schemas.js';
import { AnalysisService } from './analysis.service.js';

// Analysis jobs, run on demand. Same token as ingest for the POC.
@Controller('v1/analysis')
@UseGuards(IngestTokenGuard)
export class AnalysisController {
  constructor(
    private readonly analysis: AnalysisService,
    private readonly insights: InsightsService,
  ) {}

  // Runs the LLM analysis of a repo's attempts and writes its insights.
  @Post('insights')
  @HttpCode(200)
  runInsights(
    @Body({ schema: insightsRequestSchema }) req: InsightsRequest,
  ): Promise<InsightsResult> {
    return this.insights.run(req);
  }

  @Get('insights')
  listInsights(
    @Query('repo', { schema: z.string().regex(/^[\w.-]+\/[\w.-]+$/) })
    repo: string,
  ): Promise<InsightRow[]> {
    return this.insights.list(repo);
  }

  @Post('sync')
  @HttpCode(200)
  sync(
    @Body({ schema: syncRequestSchema }) req: SyncRequest,
  ): Promise<SyncResult> {
    return this.analysis.sync(req);
  }

  @Get('attempts/:id/digest')
  digest(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ digest: Digest; text: string }> {
    return this.analysis.digestOf(id);
  }
}
