import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import { type AdviseRequest, adviseRequestSchema } from './advise.schemas.js';
import { type AdviseResult, AdviseService } from './advise.service.js';

// POST /v1/advise: Criteria's prompt hook asks what the agent should know.
// Always 200: an empty additionalContext means nothing to add.
@Controller('v1/advise')
@UseGuards(IngestTokenGuard)
export class AdviseController {
  constructor(private readonly advise: AdviseService) {}

  @Post()
  @HttpCode(200)
  answer(
    @Body({ schema: adviseRequestSchema }) req: AdviseRequest,
  ): Promise<AdviseResult> {
    return this.advise.advise(req);
  }
}
