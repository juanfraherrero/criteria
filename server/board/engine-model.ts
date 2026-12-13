import { categoryLabel } from './model.js';
import type { EngineNode, EngineTree } from '../src/viewer/groups.js';

// The Engine view's state and arithmetic. Pure: engine.ts draws from it.

export type EngineAction = 'sync' | 'insights' | 'pipeline';

export const actionLabels: Record<EngineAction, string> = {
  sync: 'Sync',
  insights: 'Analysis',
  pipeline: 'Pipeline',
};

// ── Expand and collapse ─────────────────────────────────────────────────────

export function descendants(node: EngineNode): EngineNode[] {
  return node.children.flatMap((c) => [c, ...descendants(c)]);
}

// A collapsed group opens one level at a time, even if more were visible before.
export function toggle(expanded: ReadonlySet<string>, node: EngineNode) {
  const next = new Set(expanded);
  if (next.has(node.id)) {
    next.delete(node.id);
    for (const d of descendants(node)) next.delete(d.id);
  } else next.add(node.id);
  return next;
}

// Parent membership already includes every child. Insights belong to one group.
export function overview(trees: EngineTree[]) {
  const nodes = trees.flatMap(({ root }) => [root, ...descendants(root)]);
  return {
    attempts: attemptCount(trees),
    groups: nodes.length,
    insights: nodes.reduce((total, n) => total + n.insights.length, 0),
  };
}

export function matchingGroups(trees: EngineTree[], query: string) {
  const text = query.trim().toLowerCase();
  return trees.flatMap((tree) => {
    const category = categoryLabel(tree.category).toLowerCase();
    return [tree.root, ...descendants(tree.root)]
      .filter(
        (node) =>
          category.includes(text) || node.name.toLowerCase().includes(text),
      )
      .map((node) => ({ node, tree }));
  });
}

export function groupAttempts(node: EngineNode) {
  return [node, ...descendants(node)].flatMap((n) => n.attempts ?? []);
}

// Levels available below a node: 0 for a leaf.
export function levelsBelow(node: EngineNode): number {
  return node.children.reduce((n, c) => Math.max(n, 1 + levelsBelow(c)), 0);
}

// The nodes a tree shows, parents before children, each with its parent.
export function shownNodes(root: EngineNode, expanded: ReadonlySet<string>) {
  const out: { node: EngineNode; parent: EngineNode | null }[] = [];
  const walk = (node: EngineNode, parent: EngineNode | null) => {
    out.push({ node, parent });
    if (expanded.has(node.id)) node.children.forEach((c) => walk(c, node));
  };
  walk(root, null);
  return out;
}

// The deepest level on screen: 0 while only the category is shown.
export const shownDepth = (root: EngineNode, expanded: ReadonlySet<string>) =>
  shownNodes(root, expanded).reduce(
    (d, { node }) => Math.max(d, node.depth - root.depth),
    0,
  );

export function findNode(
  trees: EngineTree[],
  id: string | null,
): { node: EngineNode; tree: EngineTree } | undefined {
  for (const tree of trees) {
    const stack = [tree.root];
    for (let n = stack.pop(); n; n = stack.pop()) {
      if (n.id === id) return { node: n, tree };
      stack.push(...n.children);
    }
  }
}

export const selection = (trees: EngineTree[], id: string | null) =>
  findNode(trees, id) ??
  (trees[0] ? { node: trees[0].root, tree: trees[0] } : undefined);

// ── Level breadcrumb ────────────────────────────────────────────────────────

export interface Crumb {
  id: string;
  name: string;
  level: string; // Category, Level 1, Level 2…
}

// category → level 1 → level 2, from the root down to the selected node.
export function breadcrumb(tree: EngineTree, selectedId: string): Crumb[] {
  const path: EngineNode[] = [];
  const walk = (node: EngineNode): boolean => {
    path.push(node);
    if (node.id === selectedId || node.children.some(walk)) return true;
    path.pop();
    return false;
  };
  if (!walk(tree.root)) path.push(tree.root);
  return path.map((n, i) => ({
    id: n.id,
    name: n.name,
    level: i === 0 ? 'Category' : 'Level ' + i,
  }));
}

// ── What changed after a run ────────────────────────────────────────────────

function signature(n: EngineNode) {
  return [
    n.members,
    n.noFit.length,
    n.insights.map((i) => i.id).join(','),
  ].join('|');
}

function signatures(trees: EngineTree[]) {
  const out = new Map<string, string>();
  for (const t of trees) {
    const stack = [t.root];
    for (let n = stack.pop(); n; n = stack.pop()) {
      out.set(n.id, signature(n));
      stack.push(...n.children);
    }
  }
  return out;
}

// Nodes that are new, or whose member count, no-fit bucket or insights moved.
// Nothing counts as changed against no earlier tree.
export function changedNodes(
  before: EngineTree[] | undefined,
  after: EngineTree[],
) {
  const changed = new Set<string>();
  if (!before) return changed;
  const old = signatures(before);
  for (const [id, sig] of signatures(after))
    if (old.get(id) !== sig) changed.add(id);
  return changed;
}

// A changed node under a collapsed parent is shown on the nearest group that
// is on screen.
export function highlightTargets(
  trees: EngineTree[],
  changed: ReadonlySet<string>,
  expanded: ReadonlySet<string>,
) {
  const out = new Set<string>();
  const walk = (node: EngineNode, shown: boolean, anchor: string) => {
    const id = shown ? node.id : anchor;
    if (changed.has(node.id)) out.add(id);
    const open = shown && expanded.has(node.id);
    node.children.forEach((c) => walk(c, open, id));
  };
  for (const t of trees) walk(t.root, true, t.root.id);
  return out;
}

// ── Actions ─────────────────────────────────────────────────────────────────

export interface PipelineOptions {
  minSplit?: number;
  minLeaf?: number;
  minCount?: number;
}

export const SMALL_REPO_ATTEMPTS = 50;

// A small repo (the demo) lowers the split thresholds so it still gets a tree.
export function pipelineOptions(attempts: number): PipelineOptions {
  return attempts < SMALL_REPO_ATTEMPTS
    ? { minSplit: 3, minLeaf: 2, minCount: 3 }
    : {};
}

export const attemptCount = (trees: EngineTree[]) =>
  trees.reduce((n, t) => n + t.root.members, 0);

export interface Usage {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface RunSummary {
  metrics: { label: string; value: string }[];
  usage: Usage[];
}

const n = (v: unknown) => (typeof v === 'number' ? v : 0);
const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: number) => v.toLocaleString('en-US');

// Usage per model, merged (the pipeline reports grouping names and extraction).
export function usageOf(result: unknown): Usage[] {
  const by = new Map<string, Usage>();
  const add = (v: unknown) => {
    for (const u of list(v)) {
      const o = rec(u);
      if (typeof o.model !== 'string') continue;
      const cur = by.get(o.model) ?? {
        model: o.model,
        inputTokens: 0,
        outputTokens: 0,
      };
      cur.inputTokens += n(o.inputTokens);
      cur.outputTokens += n(o.outputTokens);
      by.set(o.model, cur);
    }
  };
  const r = rec(result);
  add(r.usage);
  add(rec(r.extract).usage);
  return [...by.values()].sort((a, b) => (a.model < b.model ? -1 : 1));
}

// The counts a finished action reports, as label and value.
export function summarize(action: EngineAction, result: unknown): RunSummary {
  const r = rec(result);
  const metrics: RunSummary['metrics'] = [];
  const add = (label: string, value: unknown) =>
    metrics.push({ label, value: String(value) });
  if (action === 'sync') {
    const features = rec(r.features);
    const attempts = rec(r.attempts);
    add('Features', num(n(features.total)));
    add('Merged', num(n(features.merged)));
    add(
      'Attempts',
      num(Object.values(attempts).reduce<number>((s, v) => s + n(v), 0)),
    );
    add('Abandoned', num(n(attempts.abandoned)));
  } else if (action === 'insights') {
    add('Analyzed', num(n(r.analyzed)));
    add('Skipped', num(n(r.skipped)));
    add('Embedded', num(n(r.embedded)));
    add(
      'Insights',
      num(
        Object.values(rec(r.categories)).reduce<number>(
          (s, c) => s + n(rec(c).insights),
          0,
        ),
      ),
    );
  } else {
    const categories = list(r.categories).map(rec);
    const nodes = list(rec(r.extract).nodes).map(rec);
    add('Categories', num(categories.length));
    add('Groups', num(categories.reduce((s, c) => s + n(c.nodes), 0)));
    add(
      'Insights written',
      num(
        nodes.reduce(
          (s, x) =>
            s +
            Object.values(rec(x.counts)).reduce<number>((a, v) => a + n(v), 0),
          0,
        ),
      ),
    );
    add('Groups skipped', num(list(rec(r.extract).skipped).length));
  }
  return { metrics, usage: usageOf(result) };
}

export function duration(ms: number) {
  const s = ms / 1000;
  if (s < 60) return s.toFixed(s < 10 ? 1 : 0) + ' s';
  return Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s';
}

// What an error response says, as one line.
export function errorText(status: number, body: unknown): string {
  const b = rec(body);
  const running = rec(b.running);
  if (status === 409 && typeof running.startedAt === 'string')
    return (
      (typeof b.message === 'string' ? b.message : 'A run is in progress') +
      ' (started ' +
      running.startedAt.slice(11, 19) +
      ' UTC). Wait for it to finish.'
    );
  if (typeof b.message === 'string') return b.message;
  if (Array.isArray(b.message)) return b.message.map(String).join('; ');
  return 'The server answered ' + status + '.';
}

// ── Motion arithmetic ───────────────────────────────────────────────────────

// Children come out of the parent one after another: progress of the i-th of
// count, given the overall progress of the expansion.
export function staggered(
  progress: number,
  index: number,
  count: number,
  spread = 0.5,
) {
  const delay = count > 1 ? (index / (count - 1)) * spread : 0;
  return Math.min(1, Math.max(0, (progress - delay) / (1 - spread)));
}

export const outcomeLabel = (outcome: string) =>
  outcome === 'merged' || outcome === 'closed' || outcome === 'abandoned'
    ? outcome[0].toUpperCase() + outcome.slice(1)
    : outcome.charAt(0).toUpperCase() + outcome.slice(1).replaceAll('_', ' ');
