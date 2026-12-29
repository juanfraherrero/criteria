import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiTokenGuard } from '../auth/api-token.guard.js';
import { CurrentPrincipal, type Principal } from '../auth/principal.js';
import {
  type IngestBatch,
  ingestBatchSchema,
  type IngestResult,
} from './ingest.schemas.js';
import { IngestService } from './ingest.service.js';

@Controller('v1/events')
@UseGuards(ApiTokenGuard)
export class IngestController {
  constructor(private readonly ingest: IngestService) {}

  // 200, not 201: a retry creates nothing, and the body says what happened to each event.
  @Post()
  @HttpCode(200)
  append(
    @Body({ schema: ingestBatchSchema }) batch: IngestBatch,
    @CurrentPrincipal() principal: Principal,
  ): Promise<IngestResult> {
    return this.ingest.ingest(batch, principal);
  }
}
