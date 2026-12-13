import {
  BadGatewayException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { type Digest, digest, renderDigest } from '../../analysis/digest.js';
import { inPool, LLM } from '../../analysis/insights.service.js';
import {
  ATTEMPT_MODEL,
  type Llm,
  LlmError,
  SYNTHESIS_MODEL,
  type Usage,
} from '../../analysis/llm.js';
import { EMBEDDING_MODEL } from '../../analysis/voyage.js';
import { complexity, shapeFromFiles } from '../complexity/complexity.js';
import {
  type Attempt as CostAttempt,
  median,
  rateAttempts,
} from '../complexity/efficiency.js';
import {
  aggregate,
  type Difference,
  pairs,
  type PairResult,
  type RatedAttempt,
} from './contrast.js';
import {
  type ExtractRequest,
  type ExtractResult,
  type InsightSource,
} from './extract.schemas.js';
import {
  EXTRACT_STORE,
  type AttemptInfo,
  type ExtractStore,
  type InsightDraft,
  type NodeInfo,
} from './extract.repository.js';
import {
  type Fact,
  normalizeKey,
  recurring,
  type Signal,
  signals,
} from './friction.js';
import {
  consensus,
  discriminative,
  doneSteps,
  type NormStep,
  normalizeSteps,
  stepKey,
} from './pattern.js';
import {
  FRICTION_SYSTEM,
  frictionCheckSchema,
  frictionPrompt,
  PAIR_SYSTEM,
  pairAnalysisSchema,
  pairPrompt,
} from './prompts.js';

// A task without a pull request has no shape: the middle score.
export const DEFAULT_COMPLEXITY = 3;
export const MIN_FRICTION_MEMBERS = 2;
export const MIN_PATTERN_GOOD = 3;
export const MAX_PAIRS = 20;
export const MIN_CONTRAST_PAIRS = 3;
const MAX_SIGNALS_PER_ATTEMPT = 12;
const POOL = 4;
const PIPELINE_MODEL = 'pipeline';

const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? one.slice(0, n - 1) + '…' : one;
};

// A context difference that is about what the developer said or asked.
const ABOUT_DEVELOPER =
  /\b(developer|user|prompt|asked|told|said|specified|mentioned|requirement|instruction)/i;

// What changed since the last extraction: the members and each one's
// analysis. Equal hashes mean nothing to extract again.
export function extractHash(
  members: readonly string[],
  analyzedAt: ReadonlyMap<string, string>,
  minCount = 10,
): string {
  const parts = [...members].sort().map((id) => `${id}@${analyzedAt.get(id)}`);
  // The rating threshold changes who is "good": a new one is a new run.
  if (minCount !== 10) parts.push(`minCount=${minCount}`);
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}

// The digest around a signal, for the friction check.
export function contextAround(d: Digest, s: Signal): string {
  const turn = d.turns[s.turn];
  if (!turn) return '';
  const lines = turn.steps
    .slice(Math.max(0, s.step - 2), s.step + 4)
    .map((x) => `- ${x.ok ? '' : 'FAILED '}${x.tool} ${clip(x.input, 120)}`);
  return [`Prompt: ${clip(turn.prompt, 300)}`, ...lines].join('\n');
}

interface Rec extends CostAttempt {
  info: AttemptInfo;
}

@Injectable()
export class ExtractService {
  constructor(
    @Inject(EXTRACT_STORE) private readonly store: ExtractStore,
    @Inject(LLM) private readonly llm: Llm | null,
  ) {}

  async run(req: ExtractRequest): Promise<ExtractResult> {
    const llm = this.llm;
    if (!llm) {
      throw new ServiceUnavailableException(
        'ANTHROPIC_API_KEY is not set: the server cannot run the extraction',
      );
    }
    try {
      return await this.runWith(llm, req.repo, req.minCount ?? 10);
    } catch (err) {
      if (err instanceof LlmError) throw new BadGatewayException(err.message);
      throw err;
    }
  }

  private async runWith(llm: Llm, repo: string, minCount: number): Promise<ExtractResult> {
    const usage: Usage[] = [];
    const infos = new Map(
      (await this.store.attempts(repo)).map((a) => [a.id, a]),
    );
    const nodes = await this.store.nodes(repo);
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const analyzedAt = new Map([...infos].map(([id, a]) => [id, a.analyzedAt]));

    // Digests and costs are read once per attempt, and only when needed.
    const digests = new Map<string, Promise<Digest>>();
    const digestOf = (id: string) => {
      let p = digests.get(id);
      if (!p) {
        p = this.store
          .eventsOf(infos.get(id)!.sessionIds)
          .then((events) => digest(events));
        digests.set(id, p);
      }
      return p;
    };
    const recs = new Map<string, Promise<Rec>>();
    const recOf = (id: string) => {
      let p = recs.get(id);
      if (!p) {
        const info = infos.get(id)!;
        p = (async () => ({
          id,
          info,
          outcome: info.outcome,
          complexity: info.files
            ? complexity(shapeFromFiles(info.files)).score
            : DEFAULT_COMPLEXITY,
          costUsd: info.costUsd ?? (await digestOf(id)).metrics.costUsd,
        }))();
        recs.set(id, p);
      }
      return p;
    };

    const result: ExtractResult = { repo, nodes: [], skipped: [], usage: [] };
    const empty = (): Record<InsightSource, number> => ({
      friction: 0,
      pattern: 0,
      contrast: 0,
    });
    // Deepest first; a node's members are only attempts that were analysed.
    const order = [...nodes].sort(
      (a, b) => b.depth - a.depth || a.id.localeCompare(b.id),
    );
    let allRecs: Rec[] | null = null;

    for (const node of order) {
      const members = node.members.filter((id) => infos.has(id)).sort();
      const hash = extractHash(members, analyzedAt, minCount);
      const base = {
        nodeId: node.id,
        category: node.category,
        depth: node.depth,
        members: members.length,
      };
      if (node.extractHash === hash) {
        result.skipped.push(node.id);
        result.nodes.push({ ...base, skipped: true, counts: empty() });
        continue;
      }

      allRecs ??= await Promise.all([...infos.keys()].map(recOf));
      const rated = await this.rate(
        node,
        members,
        nodeById,
        recOf,
        allRecs,
        minCount,
      );
      const drafts: InsightDraft[] = [];
      const counts = empty();
      const add = (more: InsightDraft[]) => {
        for (const d of more) counts[d.source]++;
        drafts.push(...more);
      };
      const costs = (
        await Promise.all(members.map(async (id) => (await recOf(id)).costUsd))
      ).filter((c): c is number => c !== null);
      const medianCost = costs.length ? median(costs) : null;

      add(
        await this.friction(llm, usage, members, infos, digestOf, medianCost),
      );
      add(await this.pattern(rated.good, rated.bad, digestOf));
      add(
        await this.contrast(
          llm,
          usage,
          members,
          rated.all,
          infos,
          digestOf,
          recOf,
          medianCost,
        ),
      );

      await this.store.replaceNodeInsights(repo, node, drafts, hash);
      result.nodes.push({ ...base, skipped: false, counts });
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
    result.usage = [...totals].map(([model, t]) => ({ model, ...t }));
    return result;
  }

  // Each member rated against the node, then each ancestor, then the repo.
  private async rate(
    node: NodeInfo,
    members: string[],
    nodeById: Map<string, NodeInfo>,
    recOf: (id: string) => Promise<Rec>,
    allRecs: Rec[],
    minCount: number,
  ) {
    const chain: NodeInfo[] = [];
    for (let n: NodeInfo | undefined = node; n; ) {
      chain.push(n);
      n = n.parentId ? nodeById.get(n.parentId) : undefined;
    }
    const levels = await Promise.all(
      chain.map(async (n) => ({
        name: n.id,
        attempts: await Promise.all(
          n.members.filter((id) => allRecs.some((r) => r.id === id)).map(recOf),
        ),
      })),
    );
    levels.push({ name: 'repo', attempts: allRecs });
    const recs = await Promise.all(members.map(recOf));
    const all = rateAttempts(recs, () => levels, {
      minCount,
      // A small repo: the repo level may qualify with a few attempts.
      fallbackMinCount: Math.min(3, minCount),
    });
    return {
      all,
      good: all.filter((r) => r.label === 'good').map((r) => r.attempt.id),
      bad: all.filter((r) => r.label !== 'good').map((r) => r.attempt.id),
    };
  }

  // What cost the sessions, if someone could have said it at the start.
  private async friction(
    llm: Llm,
    usage: Usage[],
    members: string[],
    infos: Map<string, AttemptInfo>,
    digestOf: (id: string) => Promise<Digest>,
    medianCost: number | null,
  ): Promise<InsightDraft[]> {
    if (members.length < MIN_FRICTION_MEMBERS) return [];
    const facts: Fact[] = [];
    const meta = new Map<
      string,
      { source: 'developer' | 'tool'; shares: number[]; details: Map<string, string> }
    >();
    await inPool(members, POOL, async (id) => {
      const d = await digestOf(id);
      const files = infos.get(id)!.files?.map((f) => f.path);
      const found = signals(d, { finalFiles: files }).slice(
        0,
        MAX_SIGNALS_PER_ATTEMPT,
      );
      if (!found.length) return;
      const { output, usage: u } = await llm.structured(
        ATTEMPT_MODEL,
        FRICTION_SYSTEM,
        frictionPrompt(
          found.map((signal) => ({ signal, context: contextAround(d, signal) })),
        ),
        frictionCheckSchema,
      );
      usage.push(u);
      for (const f of output.facts) {
        const signal = found[f.signal];
        if (!signal || !f.knowableAtStart) continue;
        facts.push({ sessionId: id, key: f.key, text: f.fact });
        const key = normalizeKey(f.key);
        const m = meta.get(key) ?? {
          source: f.source,
          shares: [],
          details: new Map<string, string>(),
        };
        m.shares.push(signal.costShare);
        if (!m.details.has(id)) m.details.set(id, signal.detail);
        meta.set(key, m);
      }
    });
    return recurring(facts, 2).map((r) => {
      const m = meta.get(r.key)!;
      const share = m.shares.reduce((a, b) => a + b, 0) / m.shares.length;
      return {
        source: 'friction',
        kind: m.source === 'developer' ? 'ask' : 'fact',
        text: r.text,
        steps: null,
        evidence: [...r.sessionIds].sort().map((attempt) => ({
          attempt,
          detail: clip(m.details.get(attempt) ?? '', 160),
        })),
        evidenceCount: r.count,
        savingUsd: medianCost === null ? null : share * medianCost,
        model: ATTEMPT_MODEL,
      };
    });
  }

  // The steps the good attempts share, and how they finish.
  private async pattern(
    good: string[],
    bad: string[],
    digestOf: (id: string) => Promise<Digest>,
  ): Promise<InsightDraft[]> {
    if (good.length < MIN_PATTERN_GOOD) return [];
    const seq = async (id: string): Promise<NormStep[]> =>
      normalizeSteps((await digestOf(id)).turns.flatMap((t) => t.steps));
    const goodSeqs = await Promise.all(good.map(seq));
    const badSeqs = await Promise.all(bad.map(seq));
    let steps = consensus(goodSeqs).map((c) => c.step);
    if (badSeqs.length) {
      const keep = new Set(
        discriminative(goodSeqs, badSeqs, steps).map((d) => stepKey(d.step)),
      );
      steps = steps.filter((s) => keep.has(stepKey(s)));
    }
    const evidence = [...good].sort().map((attempt) => ({
      attempt,
      detail: 'good attempt',
    }));
    const out: InsightDraft[] = [];
    const list = (xs: string[]) => xs.map((k, i) => `${i + 1}. ${k}`).join('\n');
    if (steps.length) {
      const keys = steps.map(stepKey);
      out.push({
        source: 'pattern',
        kind: 'playbook',
        text: `What the ${good.length} good attempts did, in order:\n${list(keys)}`,
        steps: keys,
        evidence,
        evidenceCount: good.length,
        savingUsd: null,
        model: PIPELINE_MODEL,
      });
    }
    const done = doneSteps(goodSeqs).map((d) => stepKey(d.step));
    if (done.length) {
      out.push({
        source: 'pattern',
        kind: 'done',
        text: `How the good attempts finished (check before stopping):\n${list(done)}`,
        steps: done,
        evidence,
        evidenceCount: good.length,
        savingUsd: null,
        model: PIPELINE_MODEL,
      });
    }
    return out;
  }

  // What set a good attempt apart from a worse one at the same task.
  private async contrast(
    llm: Llm,
    usage: Usage[],
    members: string[],
    rated: ReturnType<typeof rateAttempts>,
    infos: Map<string, AttemptInfo>,
    digestOf: (id: string) => Promise<Digest>,
    recOf: (id: string) => Promise<Rec>,
    medianCost: number | null,
  ): Promise<InsightDraft[]> {
    if (
      !rated.some((r) => r.label === 'good') ||
      !rated.some((r) => r.label !== 'good')
    ) {
      return [];
    }
    const vectors = await this.store.taskVectors(members, EMBEDDING_MODEL);
    const forPairs: RatedAttempt[] = rated.map((r) => ({
      id: r.attempt.id,
      featureId: infos.get(r.attempt.id)!.featureId,
      label: r.label,
      index: r.index,
      complexity: r.attempt.complexity,
      vector: vectors.get(r.attempt.id),
    }));
    const found = pairs(forPairs).slice(0, MAX_PAIRS);
    if (!found.length) return [];

    const results: PairResult[] = [];
    await inPool(found, POOL, async (pair) => {
      const [g, b, gr, br] = await Promise.all([
        digestOf(pair.good.id),
        digestOf(pair.bad.id),
        recOf(pair.good.id),
        recOf(pair.bad.id),
      ]);
      const line = (d: Digest, r: Rec, index: number | null) => ({
        costUsd: r.costUsd,
        toolCalls: d.metrics.toolCalls,
        prompts: d.metrics.prompts,
        efficiencyIndex: index === null ? null : Number(index.toFixed(2)),
      });
      const { output, usage: u } = await llm.structured(
        SYNTHESIS_MODEL,
        PAIR_SYSTEM,
        pairPrompt(renderDigest(g), renderDigest(b), {
          good: line(g, gr, pair.good.index),
          bad: line(b, br, pair.bad.index),
        }),
        pairAnalysisSchema,
      );
      usage.push(u);
      // The extra cost of the worse attempt, as a share of the median cost.
      const gap =
        gr.costUsd !== null && br.costUsd !== null && medianCost
          ? Math.max(0, (br.costUsd - gr.costUsd) / medianCost)
          : 0;
      results.push({ pair, gap, differences: output.differences });
    });
    // Results arrive in any order; the aggregate must not depend on it.
    results.sort((a, b) =>
      `${a.pair.good.id}${a.pair.bad.id}`.localeCompare(
        `${b.pair.good.id}${b.pair.bad.id}`,
      ),
    );

    const out: InsightDraft[] = [];
    for (const c of aggregate(results, { minPairs: MIN_CONTRAST_PAIRS })) {
      // Advice is what the good side had; a decision is not a fact or a
      // question for the developer, so only context and verification count.
      if (c.direction !== 'good' || c.kind === 'decision') continue;
      const evidence: InsightDraft['evidence'] = [];
      for (const r of results) {
        const d = r.differences.find(
          (x: Difference) => normalizeKey(x.key) === c.key,
        );
        if (d) {
          evidence.push({
            attempt: r.pair.good.id,
            detail: clip(`better than ${r.pair.bad.id}: ${d.text}`, 200),
          });
        }
      }
      out.push({
        source: 'contrast',
        kind:
          c.kind === 'verification'
            ? 'done'
            : ABOUT_DEVELOPER.test(c.text)
              ? 'ask'
              : 'fact',
        text: c.text,
        steps: null,
        evidence,
        evidenceCount: c.pairs,
        savingUsd: medianCost === null ? null : c.meanGap * medianCost,
        model: SYNTHESIS_MODEL,
      });
    }
    return out;
  }
}
