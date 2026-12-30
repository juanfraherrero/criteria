import {
  BadGatewayException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AnalysisRepository } from './analysis.repository.js';
import { EMBEDDER, EMBEDDING_MODEL, type Embedder } from './voyage.js';
import { digest, type Metrics, renderDigest } from './digest.js';
import {
  ATTEMPT_SYSTEM,
  attemptPrompt,
  SYNTHESIS_SYSTEM,
  type SynthesisAttempt,
  synthesisPrompt,
} from './insights.prompts.js';
import { InsightsRepository, type InsightRow } from './insights.repository.js';
import {
  type AttemptAnalysis,
  attemptAnalysisSchema,
  type InsightsRequest,
  PROMPT_VERSION,
  synthesisSchema,
} from './insights.schemas.js';
import {
  ATTEMPT_MODEL,
  type Llm,
  LlmError,
  NoModelError,
  SYNTHESIS_MODEL,
  type Usage,
} from './llm.js';

export const LLM = Symbol('LLM');
// The analysis's model: Anthropic with a key, else the harness broker.
export const ANALYSIS_LLM = Symbol('ANALYSIS_LLM');

// What an attempt analysis stores: the LLM's answer plus the first prompt,
// which the synthesis quotes.
type StoredAnalysis = AttemptAnalysis & { firstPrompt: string };

export interface InsightsResult {
  repo: string;
  analyzed: number;
  skipped: number; // attempts without a developer prompt
  categories: Record<string, { attempts: number; insights: number }>;
  usage: { model: string; inputTokens: number; outputTokens: number }[];
  embedded: number; // attempts newly embedded (none without an embedder)
}

// What an attempt is embedded as: what advise compares a new prompt with.
export const attemptText = (a: { intent: string; firstPrompt: string }) =>
  `${a.intent}\n${a.firstPrompt}`;

export async function inPool<T>(
  items: T[],
  size: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(size, queue.length) }, async () => {
      for (let item = queue.shift(); item; item = queue.shift()) await fn(item);
    }),
  );
}

@Injectable()
export class InsightsService {
  constructor(
    private readonly events: AnalysisRepository,
    private readonly store: InsightsRepository,
    @Inject(ANALYSIS_LLM) private readonly llm: Llm | null,
    @Inject(EMBEDDER) private readonly embedder: Embedder | null,
  ) {}

  // Analyse the repo's attempts (each once per prompt version, unless
  // forced), then write each category's insights from its attempts.
  async run(req: InsightsRequest): Promise<InsightsResult> {
    const llm = this.llm;
    if (!llm) {
      throw new ServiceUnavailableException(
        'ANTHROPIC_API_KEY is not set: the server cannot run the analysis',
      );
    }
    try {
      return await this.runWith(llm, req);
    } catch (err) {
      if (err instanceof NoModelError)
        throw new ServiceUnavailableException(err.message);
      if (err instanceof LlmError) throw new BadGatewayException(err.message);
      throw err;
    }
  }

  private async runWith(
    llm: Llm,
    req: InsightsRequest,
  ): Promise<InsightsResult> {
    const { repo } = req;
    const usage: Usage[] = [];
    const attempts = await this.store.attemptsOf(repo);
    const done = new Set(
      (
        await this.store.analyses(
          attempts.map((a) => a.id),
          PROMPT_VERSION,
        )
      ).map((r) => r.attemptId),
    );
    const metricsOf = new Map<string, Metrics>();
    let analyzed = 0;
    const changed = new Set<string>(); // categories with a new analysis
    let skipped = 0;

    await inPool(
      attempts.filter((a) => req.force || !done.has(a.id)),
      4,
      async (a) => {
        const d = digest(await this.events.eventsOf(a.sessionIds));
        metricsOf.set(a.id, d.metrics);
        if (!d.metrics.prompts) {
          skipped++;
          return;
        }
        const { output, usage: u } = await llm.structured(
          ATTEMPT_MODEL,
          ATTEMPT_SYSTEM,
          attemptPrompt({
            branch: a.branch,
            outcome: a.outcome,
            pr: a.pr,
            digest: renderDigest(d),
          }),
          attemptAnalysisSchema,
        );
        usage.push(u);
        const stored: StoredAnalysis = {
          ...output,
          firstPrompt: d.turns.find((t) => t.at)?.prompt ?? '',
        };
        await this.store.saveAnalysis(
          a.id,
          PROMPT_VERSION,
          output.category,
          stored,
          u,
        );
        analyzed++;
        changed.add(output.category);
      },
    );

    // Synthesis: every category with at least two analysed attempts.
    const byId = new Map(attempts.map((a) => [a.id, a]));
    const rows = await this.store.analyses(
      attempts.map((a) => a.id),
      PROMPT_VERSION,
    );
    const byCategory = new Map<string, SynthesisAttempt[]>();
    for (const r of rows) {
      const a = byId.get(r.attemptId)!;
      const analysis = r.output as StoredAnalysis;
      const m = metricsOf.get(a.id) ?? (a.data.metrics as Metrics | undefined);
      const item: SynthesisAttempt = {
        branch: a.branch,
        outcome: a.outcome,
        metrics: {
          toolCalls: m?.toolCalls ?? 0,
          failedToolCalls: m?.failedToolCalls ?? 0,
          prompts: m?.prompts ?? 0,
          tokens: m?.tokens.total ?? null,
          costUsd: m?.costUsd ?? null,
        },
        firstPrompt: analysis.firstPrompt,
        analysis,
      };
      byCategory.set(r.category, [...(byCategory.get(r.category) ?? []), item]);
    }

    // Embeddings of the analysed attempts, for advise to find similar ones.
    let embedded = 0;
    if (this.embedder) {
      const missing = new Set(
        await this.store.withoutEmbedding(
          rows.map((r) => r.attemptId),
          EMBEDDING_MODEL,
        ),
      );
      const todo = rows
        .filter((r) => req.force || missing.has(r.attemptId))
        .map((r) => ({
          attemptId: r.attemptId,
          text: attemptText(r.output as StoredAnalysis),
        }));
      if (todo.length) {
        const vectors = await this.embedder.embed(
          todo.map((t) => t.text),
          'document',
        );
        await this.store.saveEmbeddings(
          EMBEDDING_MODEL,
          todo.map((t, i) => ({ ...t, vector: vectors[i] })),
        );
        embedded = todo.length;
      }
    }

    // A category is synthesised again only when it has new analyses, has no
    // insights yet, or the run is forced: insights stay stable otherwise.
    const existing = new Map<string, number>();
    for (const i of await this.store.active(repo)) {
      existing.set(i.category, (existing.get(i.category) ?? 0) + 1);
    }
    const categories: InsightsResult['categories'] = {};
    for (const [category, items] of byCategory) {
      if (items.length < 2) {
        categories[category] = { attempts: items.length, insights: 0 };
        continue;
      }
      if (!req.force && !changed.has(category) && existing.has(category)) {
        categories[category] = {
          attempts: items.length,
          insights: existing.get(category)!,
        };
        continue;
      }
      items.sort((x, y) => x.branch.localeCompare(y.branch));
      const { output, usage: u } = await llm.structured(
        SYNTHESIS_MODEL,
        SYNTHESIS_SYSTEM,
        synthesisPrompt(repo, category, items),
        synthesisSchema,
      );
      usage.push(u);
      await this.store.replaceInsights(
        repo,
        category,
        output.insights,
        u.model,
        PROMPT_VERSION,
      );
      categories[category] = {
        attempts: items.length,
        insights: output.insights.length,
      };
    }

    const totals = new Map<
      string,
      { inputTokens: number; outputTokens: number }
    >();
    for (const u of usage) {
      const t = totals.get(u.model) ?? { inputTokens: 0, outputTokens: 0 };
      t.inputTokens += u.inputTokens;
      t.outputTokens += u.outputTokens;
      totals.set(u.model, t);
    }
    return {
      repo,
      analyzed,
      skipped,
      categories,
      usage: [...totals].map(([model, t]) => ({ model, ...t })),
      embedded,
    };
  }

  list(repo: string): Promise<InsightRow[]> {
    return this.store.active(repo);
  }
}
