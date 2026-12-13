import { Inject, Injectable, Logger } from '@nestjs/common';
import { PROMPT_VERSION } from '../analysis/insights.schemas.js';
import {
  EMBEDDER,
  EMBEDDING_MODEL,
  type Embedder,
} from '../analysis/voyage.js';
import { ENV, type Env } from '../env/env.js';
import { adviceText, pickCategory } from './advise.logic.js';
import { AdviseRepository } from './advise.repository.js';
import type { AdviseRequest } from './advise.schemas.js';

export interface AdviseResult {
  additionalContext: string; // '' = nothing to add
}

// Answers a prompt hook from what the analysis already computed: one
// embedding of the prompt, a nearest-neighbour search, the picked category's
// insights. No LLM on this path (docs/advise-api.md).
@Injectable()
export class AdviseService {
  private readonly logger = new Logger(AdviseService.name);

  constructor(
    private readonly repository: AdviseRepository,
    @Inject(EMBEDDER) private readonly embedder: Embedder | null,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // req.mode ("ask" | "assume") is carried to where the block is built:
  // stage D's block builder uses it (docs/insight-pipeline.md); not yet used,
  // and not stored in advice_log (that would need a migration).
  async advise(req: AdviseRequest): Promise<AdviseResult> {
    const started = performance.now();
    const answer = await this.decide(req).catch((err: unknown) => {
      this.logger.warn(`advise failed: ${(err as Error).message}`);
      return {
        text: '',
        reason: 'error',
        category: null,
        similarity: null,
        ids: [],
      };
    });
    await this.repository
      .log({
        repo: req.repo ?? null,
        branch: req.branch ?? null,
        agent: req.agent,
        sessionId: req.sessionId,
        prompt: req.prompt,
        category: answer.category,
        similarity: answer.similarity,
        insightIds: answer.ids,
        injected: answer.text !== '',
        reason: answer.reason,
        latencyMs: performance.now() - started,
      })
      .catch((err: unknown) =>
        this.logger.warn(`advice log: ${(err as Error).message}`),
      );
    return { additionalContext: answer.text };
  }

  private async decide(req: AdviseRequest) {
    const none = (
      reason: string,
      category: string | null = null,
      similarity: number | null = null,
    ) => ({
      text: '',
      reason,
      category,
      similarity,
      ids: [] as string[],
    });
    if (!req.repo) return none('no repo');
    if (!this.embedder) return none('no embedder');
    const [vector] = await this.embedder.embed([req.prompt], 'query');
    const near = await this.repository.nearest(
      req.repo,
      vector,
      EMBEDDING_MODEL,
      PROMPT_VERSION,
    );
    const pick = pickCategory(near, this.env.ADVISE_MIN_SIMILARITY);
    if (!pick) return none('no match', null, near[0]?.similarity ?? null);
    const found = await this.repository.activeInsights(req.repo, pick.category);
    if (!found.length)
      return none('no insights', pick.category, pick.similarity);
    return {
      text: adviceText(pick.category, found),
      reason: 'injected',
      category: pick.category,
      similarity: pick.similarity,
      ids: found.map((i) => i.id),
    };
  }
}
