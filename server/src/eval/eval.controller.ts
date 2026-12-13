import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import { type Seed, sessionIdSchema } from './eval.schemas.js';
import { EvalService } from './eval.service.js';

// What `criteria eval` replays: a session's repo, base commit and first prompt.
@Controller('v1/eval')
@UseGuards(IngestTokenGuard)
export class EvalController {
  constructor(private readonly service: EvalService) {}

  @Get('seed/:sessionId')
  seed(
    @Param('sessionId', { schema: sessionIdSchema }) sessionId: string,
  ): Promise<Seed> {
    return this.service.seed(sessionId);
  }
}
