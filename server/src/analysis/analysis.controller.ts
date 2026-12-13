import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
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
  constructor(private readonly analysis: AnalysisService) {}

  @Post('sync')
  @HttpCode(200)
  sync(
    @Body({ schema: syncRequestSchema }) req: SyncRequest,
  ): Promise<SyncResult> {
    return this.analysis.sync(req);
  }
}
