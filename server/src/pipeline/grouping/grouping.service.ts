import {
  BadGatewayException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ANALYSIS_LLM } from '../../analysis/insights.service.js';
import {
  ATTEMPT_MODEL,
  type Llm,
  LlmError,
  NoModelError,
} from '../../analysis/llm.js';
import { EMBEDDING_DIMENSIONS } from '../../db/schema.js';
import {
  EMBEDDER,
  EMBEDDING_MODEL,
  type Embedder,
} from '../../analysis/voyage.js';
import {
  isUnsure,
  type Model,
  predict,
  type Prediction,
  train,
  unsureRate,
} from './classifier.js';
import {
  GROUPING_STORE,
  type GroupingStore,
  type NodeRow,
  type TaskInput,
} from './grouping.repository.js';
import {
  type GroupingRequest,
  type GroupingResult,
  nodeNameSchema,
} from './grouping.schemas.js';
import { normalize } from './kmeans.js';
import { buildTree, type GroupNode, inheritIds, noFitAlarms } from './tree.js';

// The classifier needs at least two labels with this many examples each.
export const MIN_EXAMPLES_PER_LABEL = 3;
// More unsure predictions than this share: a new kind of task appeared.
export const NEW_CATEGORY_RATE = 0.3;
const NAME_SAMPLE = 8;

const NAME_SYSTEM =
  'You name groups of similar software tasks. Answer with a name of 2 to 5 words that says what the tasks have in common, not how they were solved.';

// What a task is embedded as: the intent plus what the pull request says.
export function taskText(t: TaskInput): string {
  return [t.intent, t.prTitle ?? '', (t.prBody ?? '').slice(0, 2000)]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n');
}

function walk(
  node: GroupNode,
  depth = 0,
  out: { node: GroupNode; depth: number }[] = [],
) {
  out.push({ node, depth });
  for (const c of node.children) walk(c, depth + 1, out);
  return out;
}

const newNodeId = () => `g_${randomUUID().replaceAll('-', '').slice(0, 12)}`;

const sameSet = (a: readonly string[], b: readonly string[]) => {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
};

@Injectable()
export class GroupingService {
  constructor(
    @Inject(GROUPING_STORE) private readonly store: GroupingStore,
    @Inject(ANALYSIS_LLM) private readonly llm: Llm | null,
    @Inject(EMBEDDER) private readonly embedder: Embedder | null,
  ) {}

  async run(req: GroupingRequest): Promise<GroupingResult> {
    const embedder = this.embedder;
    try {
      // Without embeddings there is nothing to cluster: one group per
      // category, as the attempt analysis labelled it.
      if (!embedder) return await this.flat(req);
      return await this.runWith(embedder, req);
    } catch (err) {
      if (err instanceof NoModelError)
        throw new ServiceUnavailableException(err.message);
      if (err instanceof LlmError) throw new BadGatewayException(err.message);
      throw err;
    }
  }

  private async runWith(
    embedder: Embedder,
    req: GroupingRequest,
  ): Promise<GroupingResult> {
    const { repo, minSplit, minLeaf } = req;
    const inputs = await this.store.taskInputs(repo);

    // 1. Task vectors; only changed texts are embedded again.
    const texts = new Map(inputs.map((i) => [i.attemptId, taskText(i)]));
    const have = await this.store.taskEmbeddings(
      inputs.map((i) => i.attemptId),
      EMBEDDING_MODEL,
    );
    const todo = inputs
      .map((i) => ({ attemptId: i.attemptId, text: texts.get(i.attemptId)! }))
      .filter((t) => have.get(t.attemptId)?.text !== t.text);
    if (todo.length) {
      const vectors = await embedder.embed(
        todo.map((t) => t.text),
        'document',
      );
      const rows = todo.map((t, i) => ({ ...t, vector: vectors[i] }));
      await this.store.saveTaskEmbeddings(EMBEDDING_MODEL, rows);
      for (const r of rows) have.set(r.attemptId, r);
    }
    const vectorOf = new Map(
      inputs.map((i) => [i.attemptId, normalize(have.get(i.attemptId)!.vector)]),
    );

    // 2. Category: a classifier trained on Haiku's labels, Haiku when unsure.
    const counts = new Map<string, number>();
    for (const i of inputs) {
      counts.set(i.category, (counts.get(i.category) ?? 0) + 1);
    }
    const trainable = new Set(
      [...counts].filter(([, n]) => n >= MIN_EXAMPLES_PER_LABEL).map(([l]) => l),
    );
    const finalCategory = new Map(inputs.map((i) => [i.attemptId, i.category]));
    let rate = 0;
    let stored: { model: Model; labels: string[]; unsureRate: number } | null =
      null;
    if (trainable.size >= 2) {
      const model = train(
        inputs
          .filter((i) => trainable.has(i.category))
          .map((i) => ({
            vector: vectorOf.get(i.attemptId)!,
            label: i.category,
          })),
      );
      const predictions: Prediction[] = [];
      for (const i of inputs) {
        const p = predict(model, vectorOf.get(i.attemptId)!);
        predictions.push(p);
        // A label the model never learned stays as Haiku wrote it.
        if (!isUnsure(p) && trainable.has(i.category)) {
          finalCategory.set(i.attemptId, p.label);
        }
      }
      rate = unsureRate(predictions);
      stored = { model, labels: model.labels, unsureRate: rate };
    }

    // 3. A tree per category, ids inherited from the stored one.
    const old = await this.store.loadTrees(repo);
    const oldNodes = new Map<string, GroupNode>();
    for (const t of old.trees.values()) {
      for (const { node } of walk(t)) oldNodes.set(node.id, node);
    }
    const byCategory = new Map<string, TaskInput[]>();
    for (const i of inputs) {
      const c = finalCategory.get(i.attemptId)!;
      byCategory.set(c, [...(byCategory.get(c) ?? []), i]);
    }
    const intentOf = new Map(inputs.map((i) => [i.attemptId, i.intent]));
    const known = new Set(inputs.map((i) => i.attemptId));
    const nodes: NodeRow[] = [];
    const summary: GroupingResult['categories'] = [];
    const noFit: GroupingResult['alarms']['noFit'] = [];
    const toName: NodeRow[] = [];

    for (const category of [...byCategory.keys()].sort()) {
      const members = byCategory.get(category)!;
      let tree = buildTree(
        members.map((m) => ({
          id: m.attemptId,
          vector: vectorOf.get(m.attemptId)!,
        })),
        { minSplit, minLeaf, newId: newNodeId },
      );
      const previous = old.trees.get(category);
      if (previous) tree = inheritIds(previous, tree);

      const flat = walk(tree);
      for (const { node, depth } of flat) {
        const before = oldNodes.get(node.id);
        const row: NodeRow = {
          id: node.id,
          category,
          parentId: node.parentId,
          depth,
          centroid: node.centroid,
          members: node.members,
          // A node keeps its name while its members are the same.
          name:
            before && sameSet(before.members, node.members)
              ? (old.names.get(node.id) ?? null)
              : null,
          // The no-fit bucket survives a rebuild.
          noFit: (before?.noFit ?? []).filter((id) => known.has(id)),
        };
        node.noFit = row.noFit;
        nodes.push(row);
        if (row.name === null) toName.push(row);
      }
      noFit.push(...noFitAlarms(tree, vectorOf));
      summary.push({
        category,
        attempts: members.length,
        nodes: flat.length,
        depth: Math.max(...flat.map((f) => f.depth)),
      });
    }

    // 4. Names for the new or changed nodes.
    await this.name(toName, intentOf);

    // 5. Store (one transaction), then answer.
    await this.store.saveTrees(repo, {
      version: old.version + 1,
      nodes,
      model: stored,
    });
    return {
      repo,
      categories: summary,
      unsureRate: rate,
      alarms: { newCategory: rate > NEW_CATEGORY_RATE, noFit },
    };
  }

  // Grouping without an embedder (no VOYAGE_API_KEY): each category is one
  // node with all its attempts, keeping its id and name while its members
  // stay the same. The centroid is zeros: nothing walks it without an
  // embedder, and the next run with one rebuilds the tree.
  private async flat(req: GroupingRequest): Promise<GroupingResult> {
    const { repo } = req;
    const inputs = await this.store.taskInputs(repo);
    const old = await this.store.loadTrees(repo);
    const byCategory = new Map<string, TaskInput[]>();
    for (const i of inputs) {
      byCategory.set(i.category, [...(byCategory.get(i.category) ?? []), i]);
    }
    const intentOf = new Map(inputs.map((i) => [i.attemptId, i.intent]));
    const nodes: NodeRow[] = [];
    const toName: NodeRow[] = [];
    const summary: GroupingResult['categories'] = [];
    for (const category of [...byCategory.keys()].sort()) {
      const members = byCategory
        .get(category)!
        .map((m) => m.attemptId)
        .sort();
      const before = old.trees.get(category);
      const id = before?.id ?? newNodeId();
      const row: NodeRow = {
        id,
        category,
        parentId: null,
        depth: 0,
        centroid: Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0),
        members,
        name:
          before && sameSet(before.members, members)
            ? (old.names.get(id) ?? null)
            : null,
        noFit: [],
      };
      nodes.push(row);
      if (row.name === null) toName.push(row);
      summary.push({ category, attempts: members.length, nodes: 1, depth: 0 });
    }
    await this.name(toName, intentOf);
    await this.store.saveTrees(repo, {
      version: old.version + 1,
      nodes,
      model: null,
    });
    return {
      repo,
      categories: summary,
      unsureRate: 0,
      alarms: { newCategory: false, noFit: [] },
    };
  }

  private async name(
    rows: NodeRow[],
    intentOf: ReadonlyMap<string, string>,
  ): Promise<void> {
    const llm = this.llm;
    if (!llm) return; // names stay null without an LLM
    const queue = [...rows];
    await Promise.all(
      Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let row = queue.shift(); row; row = queue.shift()) {
          const sample = [...row.members]
            .sort()
            .slice(0, NAME_SAMPLE)
            .map((id) => `- ${intentOf.get(id) ?? ''}`)
            .join('\n');
          try {
            const { output } = await llm.structured(
              ATTEMPT_MODEL,
              NAME_SYSTEM,
              `Category: ${row.category}\nA sample of the tasks in this group:\n${sample}`,
              nodeNameSchema,
            );
            row.name = output.name.trim() || null;
          } catch (err) {
            // No model to ask: the node keeps no name (the category shows).
            if (!(err instanceof NoModelError)) throw err;
          }
        }
      }),
    );
  }
}
