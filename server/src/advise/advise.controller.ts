import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiTokenGuard } from '../auth/api-token.guard.js';
import { CurrentPrincipal, type Principal } from '../auth/principal.js';
import { AuthService } from '../auth/auth.service.js';
import { type AdviseRequest, adviseRequestSchema } from './advise.schemas.js';
import { type AdviseResult, AdviseService } from './advise.service.js';

// POST /v1/advise: Criteria's prompt hook asks what the agent should know.
// Always 200: an empty additionalContext means nothing to add.
@Controller('v1/advise')
@UseGuards(ApiTokenGuard)
export class AdviseController {
  constructor(
    private readonly advise: AdviseService,
    private readonly auth: AuthService,
  ) {}

  @Post()
  @HttpCode(200)
  async answer(
    @Body({ schema: adviseRequestSchema }) req: AdviseRequest,
    @CurrentPrincipal() p: Principal,
  ): Promise<AdviseResult> {
    // Advice comes only from the caller's organization's repositories. The
    // prompt may arrive before the session's first batch: claim it here too.
    if (req.repo) {
      await this.auth.claimSeen(p.organizationId, [req.repo]);
      if (!(await this.auth.canUseRepo(p, req.repo)))
        return { additionalContext: '', reason: 'repo not in organization' };
    }
    return this.advise.advise(req);
  }
}
