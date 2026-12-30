import { Inject, Injectable, Logger } from '@nestjs/common';
import { PROMPT_VERSION } from '../analysis/insights.schemas.js';
import { LLM } from '../analysis/insights.service.js';
import type { Llm } from '../analysis/llm.js';
import {
  EMBEDDER,
  EMBEDDING_MODEL,
  type Embedder,
} from '../analysis/voyage.js';
import { ENV, type Env } from '../env/env.js';
import {
  buildBlock,
  type DeliverableInsight,
  type Fit,
  fitFor,
  type InsightKind,
} from '../pipeline/deliver/block.js';
import { cosine } from '../pipeline/grouping/kmeans.js';
import { adviceText, pickCategory } from './advise.logic.js';
import { liveIntent } from './advise.intent.js';
import { pickByWords } from './advise.lexical.js';
import {
  AdviseRepository,
  type NodeInsight,
  type RepoTree,
} from './advise.repository.js';
import type { AdviseRequest } from './advise.schemas.js';
import {
  deepestWithEvidence,
  indexTree,
  type TreeIndex,
  walkPath,
} from './advise.walk.js';

export interface AdviseResult {
  additionalContext: string; // '' = nothing to add
  reason: string; // why (docs/advise-api.md); Criteria's client ignores it
}

// One decision, before it is logged.
interface Answer {
  text: string;
  reason: string;
  category: string | null;
  similarity: number | null;
  ids: string[];
  nodeId: string | null;
  fit: Fit | null;
  kinds: string[];
  intent: string | null;
}

const answer = (reason: string, rest: Partial<Answer> = {}): Answer => ({
  text: '',
  reason,
  category: null,
  similarity: null,
  ids: [],
  nodeId: null,
  fit: null,
  kinds: [],
  intent: null,
  ...rest,
});

export const TREE_TTL_MS = 60_000;

const KINDS = new Set<string>(['fact', 'ask', 'playbook', 'done']);

export function deliverable(i: NodeInsight): DeliverableInsight | null {
  if (!i.deliverKind || !KINDS.has(i.deliverKind)) return null;
  return {
    id: i.id,
    kind: i.deliverKind as InsightKind,
    text: i.text,
    evidence: i.evidenceCount,
    savingUsd: i.savingUsd,
    fresh: true, // freshness is a later step
    steps: i.steps ?? undefined,
  };
}

// The live path of stage D (docs/advise-api.md): first prompt only, one Haiku
// call for the intent, one embedding, a walk down the repo's group tree, the
// block built by the pure core in pipeline/deliver. Every answer is logged.
@Injectable()
export class AdviseService {
  private readonly logger = new Logger(AdviseService.name);
  private readonly trees = new Map<
    string,
    { at: number; tree: RepoTree; index: TreeIndex }
  >();

  constructor(
    private readonly repository: AdviseRepository,
    @Inject(EMBEDDER) private readonly embedder: Embedder | null,
    @Inject(LLM) private readonly llm: Llm | null,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async advise(req: AdviseRequest): Promise<AdviseResult> {
    const started = performance.now();
    try {
      if (await this.repository.hasAnswered(req.sessionId)) {
        return { additionalContext: '', reason: 'not first prompt' };
      }
    } catch (err) {
      this.logger.warn(`advise: ${(err as Error).message}`);
      return { additionalContext: '', reason: 'error' };
    }
    const result = await this.decide(req).catch((err: unknown) => {
      this.logger.warn(`advise failed: ${(err as Error).message}`);
      return answer('error');
    });
    await this.repository
      .log({
        repo: req.repo ?? null,
        branch: req.branch ?? null,
        agent: req.agent,
        sessionId: req.sessionId,
        prompt: req.prompt,
        category: result.category,
        similarity: result.similarity,
        insightIds: result.ids,
        injected: result.text !== '',
        reason: result.reason,
        latencyMs: performance.now() - started,
        block: result.text,
        nodeId: result.nodeId,
        fit: result.fit,
        kinds: result.kinds,
        mode: req.mode,
        intent: result.intent,
      })
      .catch((err: unknown) =>
        this.logger.warn(`advice log: ${(err as Error).message}`),
      );
    return { additionalContext: result.text, reason: result.reason };
  }

  private async decide(req: AdviseRequest): Promise<Answer> {
    if (req.eval?.side === 'without') return answer('eval without');
    if (req.eval?.side === 'with') {
      // Exactly what the original session was given: no model, no walk.
      const was = await this.repository.firstAnswer(req.eval.of);
      if (!was) return answer('eval no original');
      return answer('eval replay', {
        text: was.block ?? '',
        category: was.category,
        similarity: was.similarity,
        ids: was.insightIds,
        nodeId: was.nodeId,
        fit: was.fit as Fit | null,
        kinds: was.kinds,
      });
    }
    if (!req.repo) return answer('no repo');
    if (!this.embedder) return this.byWords(req.repo, req.prompt, req.mode);

    const { tree, index } = await this.treeOf(req.repo);
    if (tree.nodes.length === 0) return this.legacy(req.repo, req.prompt);

    const intent = await liveIntent(this.llm, req.prompt);
    if (!intent.isTask) return answer('not a task', { intent: intent.text });
    const [vector] = await this.embedder.embed([intent.text], 'query');

    const path = walkPath(index, vector);
    const root = path[0];
    const reached = path[path.length - 1];
    // The category's legacy insights go with the node's (a UX prompt must
    // not lose its category facts because the tree exists).
    const legacy = (root && tree.legacy.get(root.category)) || [];
    const node = deepestWithEvidence(
      path,
      (id) => tree.insights.get(id)?.length ?? 0,
    );
    // Without a node of its own, the category root speaks for the legacy ones.
    const at = node ?? (legacy.length ? reached : null);
    if (!at) {
      return answer('no insights', {
        category: root?.category ?? null,
        similarity: root ? cosine(vector, root.centroid) : null,
        intent: intent.text,
      });
    }
    const similarity = cosine(vector, at.centroid);
    const fit = fitFor(
      { similarity, nodeDepth: at.depth, nodeMembers: at.members },
      { strong: this.env.ADVISE_FIT_STRONG, weak: this.env.ADVISE_FIT_WEAK },
    );
    const base = {
      category: at.category,
      similarity,
      nodeId: at.id,
      fit,
      intent: intent.text,
    };
    if (fit === 'none') return answer('no match', base);
    const shown = node ?? root;
    const block = buildBlock({
      nodeName: shown.name ?? shown.category,
      attempts: shown.members,
      fit,
      mode: req.mode,
      insights: [...(node ? (tree.insights.get(node.id) ?? []) : []), ...legacy]
        .map(deliverable)
        .filter((i): i is DeliverableInsight => i !== null),
    });
    if (!block) return answer('no insights', base);
    return answer('injected', {
      ...base,
      text: block.text,
      ids: block.insightIds,
      kinds: block.kinds,
    });
  }

  // Without an embedder: the group whose words fit the prompt best
  // (advise.lexical.ts), as a weak fit, with its insights.
  private async byWords(
    repo: string,
    prompt: string,
    mode: AdviseRequest['mode'],
  ): Promise<Answer> {
    const { tree } = await this.treeOf(repo);
    if (tree.nodes.length === 0) return answer('no embedder');
    // A node speaks with its own insights and its category's legacy ones
    // (on a small repo those are often all there is).
    const said = (n: (typeof tree.nodes)[number]) => [
      ...(tree.insights.get(n.id) ?? []),
      ...(n.parentId === null ? (tree.legacy.get(n.category) ?? []) : []),
    ];
    const pick = pickByWords(
      prompt,
      tree.nodes.map((n) => ({
        id: n.id,
        category: n.category,
        name: n.name,
        texts: said(n).map((i) => i.text),
      })),
    );
    if (!pick) return answer('no match');
    const node = tree.nodes.find((n) => n.id === pick.id)!;
    const base = {
      category: node.category,
      similarity: pick.score,
      nodeId: node.id,
      fit: 'weak' as const,
    };
    const block = buildBlock({
      nodeName: node.name ?? node.category,
      attempts: node.members,
      fit: 'weak',
      mode,
      insights: said(node)
        .map(deliverable)
        .filter((i): i is DeliverableInsight => i !== null),
    });
    if (!block) return answer('no insights', base);
    return answer('injected', {
      ...base,
      text: block.text,
      ids: block.insightIds,
      kinds: block.kinds,
    });
  }

  // The repo's nodes and insights, kept for a minute: the hot path must not
  // read every centroid on every prompt.
  private async treeOf(repo: string) {
    const hit = this.trees.get(repo);
    if (hit && Date.now() - hit.at < TREE_TTL_MS) return hit;
    const tree = await this.repository.tree(repo);
    const entry = { at: Date.now(), tree, index: indexTree(tree.nodes) };
    this.trees.set(repo, entry);
    return entry;
  }

  // A repo without groups yet: the earlier behaviour (nearest analysed
  // attempts, category vote, the category's legacy insights; no LLM).
  private async legacy(repo: string, prompt: string): Promise<Answer> {
    const [vector] = await this.embedder!.embed([prompt], 'query');
    const near = await this.repository.nearest(
      repo,
      vector,
      EMBEDDING_MODEL,
      PROMPT_VERSION,
    );
    const pick = pickCategory(near, this.env.ADVISE_MIN_SIMILARITY);
    if (!pick)
      return answer('no match', { similarity: near[0]?.similarity ?? null });
    const found = await this.repository.activeInsights(repo, pick.category);
    if (!found.length) {
      return answer('no insights', {
        category: pick.category,
        similarity: pick.similarity,
      });
    }
    return answer('injected', {
      text: adviceText(pick.category, found),
      category: pick.category,
      similarity: pick.similarity,
      ids: found.map((i) => i.id),
    });
  }
}
