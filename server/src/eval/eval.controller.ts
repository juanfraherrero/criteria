import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiTokenGuard } from '../auth/api-token.guard.js';
import { CurrentPrincipal, type Principal } from '../auth/principal.js';
import { type Seed, sessionIdSchema } from './eval.schemas.js';
import { EvalService } from './eval.service.js';

// What `criteria eval` replays: a session's repo, base commit and first prompt.
@Controller('v1/eval')
@UseGuards(ApiTokenGuard)
export class EvalController {
  constructor(private readonly service: EvalService) {}

  @Get('seed/:sessionId')
  seed(
    @Param('sessionId', { schema: sessionIdSchema }) sessionId: string,
    @CurrentPrincipal() p: Principal,
  ): Promise<Seed> {
    return this.service.seed(sessionId, p.organizationId);
  }
}
