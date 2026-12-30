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
import {
  type ReplayUpload,
  replayUploadSchema,
  ReplaysRepository,
} from './replays.js';
import { ApiTokenGuard } from '../auth/api-token.guard.js';
import { CurrentPrincipal, type Principal } from '../auth/principal.js';
import { AuthService } from '../auth/auth.service.js';
import {
  type SyncRequest,
  syncRequestSchema,
  type SyncResult,
} from './analysis.schemas.js';
import { AnalysisService } from './analysis.service.js';
import { asOrganization } from './broker.js';

// Analysis jobs, run on demand by any member, on their organization's
// repositories only (404 for any other).
@Controller('v1/analysis')
@UseGuards(ApiTokenGuard)
export class AnalysisController {
  constructor(
    private readonly analysis: AnalysisService,
    private readonly insights: InsightsService,
    private readonly replays: ReplaysRepository,
    private readonly auth: AuthService,
  ) {}

  // Uploads a with/without comparison's results (re-uploading replaces them).
  @Post('replays')
  @HttpCode(200)
  async uploadReplays(
    @Body({ schema: replayUploadSchema }) u: ReplayUpload,
    @CurrentPrincipal() p: Principal,
  ): Promise<{ saved: number }> {
    await this.auth.assertRepo(p, u.repo);
    return { saved: await this.replays.save(u) };
  }

  // Runs the LLM analysis of a repo's attempts and writes its insights.
  @Post('insights')
  @HttpCode(200)
  async runInsights(
    @Body({ schema: insightsRequestSchema }) req: InsightsRequest,
    @CurrentPrincipal() p: Principal,
  ): Promise<InsightsResult> {
    await this.auth.assertRepo(p, req.repo);
    return asOrganization(p.organizationId, () => this.insights.run(req));
  }

  @Get('insights')
  async listInsights(
    @Query('repo', { schema: z.string().regex(/^[\w.-]+\/[\w.-]+$/) })
    repo: string,
    @CurrentPrincipal() p: Principal,
  ): Promise<InsightRow[]> {
    await this.auth.assertRepo(p, repo);
    return this.insights.list(repo);
  }

  @Post('sync')
  @HttpCode(200)
  async sync(
    @Body({ schema: syncRequestSchema }) req: SyncRequest,
    @CurrentPrincipal() p: Principal,
  ): Promise<SyncResult> {
    // A repository nobody has recorded yet can be synced by an organization
    // the claim rules give it to (docs/organizations.md).
    await this.auth.claimSeen(p.organizationId, [req.repo]);
    await this.auth.assertRepo(p, req.repo);
    return this.analysis.sync(req);
  }

  @Get('attempts/:id/digest')
  async digest(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPrincipal() p: Principal,
  ): Promise<{ digest: Digest; text: string }> {
    const repo = await this.analysis.repoOfAttempt(id);
    if (repo) await this.auth.assertRepo(p, repo);
    return this.analysis.digestOf(id);
  }
}
