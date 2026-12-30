import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiTokenGuard } from '../auth/api-token.guard.js';
import { CurrentPrincipal, type Principal } from '../auth/principal.js';
import { type HarnessJob, LlmBroker } from './broker.js';
import { LLM } from './insights.service.js';
import type { Llm } from './llm.js';
import { EMBEDDER, type Embedder } from './voyage.js';

const nextSchema = z.strictObject({
  // How long to hold the request open waiting for a job.
  waitSeconds: z.number().int().min(0).max(25).default(20),
});

const answerSchema = z.strictObject({
  output: z.unknown().optional(),
  error: z.string().max(4000).optional(),
  usage: z
    .strictObject({
      model: z.string().max(200).optional(),
      inputTokens: z.number().int().nonnegative().optional(),
      outputTokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

// The harness side of analysis without an API key (broker.ts): what the
// server can do itself, the next model call waiting for this organization,
// and its answer. Every member's token works; jobs never cross organizations.
@Controller('v1/analysis/harness')
@UseGuards(ApiTokenGuard)
export class HarnessController {
  constructor(
    private readonly broker: LlmBroker,
    @Inject(LLM) private readonly llm: Llm | null,
    @Inject(EMBEDDER) private readonly embedder: Embedder | null,
  ) {}

  // `model: "server"`: the server calls Anthropic itself. `"harness"`: run
  // `criteria analyze`'s harness. `embeddings: false`: grouping is one group
  // per category and advice matches words.
  // Also the harness's heartbeat while its workers are busy.
  @Get()
  capabilities(@CurrentPrincipal() p: Principal): {
    model: 'server' | 'harness';
    embeddings: boolean;
  } {
    if (!this.llm) this.broker.touch(p.organizationId);
    return {
      model: this.llm ? 'server' : 'harness',
      embeddings: this.embedder !== null,
    };
  }

  @Post('next')
  async next(
    @Body({ schema: nextSchema }) body: z.infer<typeof nextSchema>,
    @CurrentPrincipal() p: Principal,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ job: HarnessJob } | undefined> {
    const job = await this.broker.next(
      p.organizationId,
      body.waitSeconds * 1000,
    );
    if (!job) {
      res.status(204);
      return undefined;
    }
    res.status(200);
    return { job };
  }

  @Post('jobs/:id')
  @HttpCode(200)
  answer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: answerSchema }) body: z.infer<typeof answerSchema>,
    @CurrentPrincipal() p: Principal,
  ): { status: 'done' } {
    const r = this.broker.complete(p.organizationId, id, body);
    if (r.status === 'unknown') throw new NotFoundException('no such job');
    if (r.status === 'invalid') {
      throw new UnprocessableEntityException({
        message: 'the answer does not match the schema',
        issues: r.issues,
      });
    }
    return { status: 'done' };
  }
}
