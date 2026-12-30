import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiTokenGuard } from '../auth/api-token.guard.js';
import { CurrentPrincipal, type Principal } from '../auth/principal.js';
import { AuthService } from '../auth/auth.service.js';
import { asOrganization } from '../analysis/broker.js';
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

// Pipeline jobs, run on demand, on the caller's organization's repositories.
@Controller('v1/analysis')
@UseGuards(ApiTokenGuard)
export class PipelineController {
  constructor(
    private readonly pipeline: PipelineService,
    private readonly extract: ExtractService,
    private readonly auth: AuthService,
  ) {}

  // Builds the repo's grouping tree (categories, then a tree per category),
  // then extracts the insights of every node.
  @Post('pipeline')
  @HttpCode(200)
  async run(
    @Body({ schema: groupingRequestSchema }) req: GroupingRequest,
    @CurrentPrincipal() p: Principal,
  ): Promise<PipelineResult> {
    await this.auth.assertRepo(p, req.repo);
    return asOrganization(p.organizationId, () => this.pipeline.run(req));
  }

  // Extraction alone, over the tree already stored.
  @Post('pipeline/extract')
  @HttpCode(200)
  async runExtract(
    @Body({ schema: extractRequestSchema }) req: ExtractRequest,
    @CurrentPrincipal() p: Principal,
  ): Promise<ExtractResult> {
    await this.auth.assertRepo(p, req.repo);
    return asOrganization(p.organizationId, () => this.extract.run(req));
  }
}
