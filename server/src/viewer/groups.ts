// The repo's groups as one tree per category, with the insights each node
// owns (docs/insight-pipeline.md, stages B and C). Pure: the service reads the
// rows, this shapes them.

export interface GroupRow {
  id: string;
  category: string;
  parentId: string | null;
  depth: number;
  members: number;
  name: string | null;
  noFit: unknown;
}

export interface InsightRow {
  id: string;
  nodeId: string;
  kind: string;
  source: string;
  text: string;
  steps: unknown;
  evidenceCount: number;
  savingUsd: number | null;
}

export interface InsightView {
  id: string;
  kind: string;
  source: string;
  text: string;
  steps: string[];
  evidenceCount: number;
  savingUsd: number | null;
}

export interface GroupNode {
  id: string;
  name: string;
  depth: number;
  members: number;
  noFit: string[];
  insights: InsightView[];
  children: GroupNode[];
}

export interface CategoryTree {
  category: string;
  unsureRate: number;
  newCategoryAlarm: boolean;
  root: GroupNode;
}

// The classifier is unsure about more than this share of attempts: a new kind
// of task is probably showing up.
export const ALARM_UNSURE_RATE = 0.3;

// A playbook's steps are stored as JSON: plain strings, or objects with text
// or an action and a target. Anything else is dropped.
export function stepTexts(steps: unknown): string[] {
  if (!Array.isArray(steps)) return [];
  const out: string[] = [];
  for (const s of steps) {
    if (typeof s === 'string') out.push(s);
    else if (s && typeof s === 'object') {
      const o = s as Record<string, unknown>;
      if (typeof o.text === 'string') out.push(o.text);
      else if (typeof o.action === 'string')
        out.push(
          typeof o.target === 'string' ? o.action + ' ' + o.target : o.action,
        );
    }
  }
  return out;
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

export function categoryTrees(
  groups: GroupRow[],
  insights: InsightRow[],
  unsureRate: number,
): CategoryTree[] {
  const owned = new Map<string, InsightView[]>();
  for (const i of insights) {
    const list = owned.get(i.nodeId) ?? [];
    list.push({
      id: i.id,
      kind: i.kind,
      source: i.source,
      text: i.text,
      steps: stepTexts(i.steps),
      evidenceCount: i.evidenceCount,
      savingUsd: i.savingUsd,
    });
    owned.set(i.nodeId, list);
  }
  const nodes = new Map<string, GroupNode>(
    groups.map((g) => [
      g.id,
      {
        id: g.id,
        name: g.name ?? g.category,
        depth: g.depth,
        members: g.members,
        noFit: strings(g.noFit),
        insights: owned.get(g.id) ?? [],
        children: [],
      },
    ]),
  );
  const roots = new Map<string, GroupNode>();
  // Parents before children, biggest first: a stable, readable order.
  const ordered = [...groups].sort(
    (a, b) =>
      a.depth - b.depth || b.members - a.members || (a.id < b.id ? -1 : 1),
  );
  for (const g of ordered) {
    const node = nodes.get(g.id)!;
    const parent = g.parentId ? nodes.get(g.parentId) : undefined;
    if (parent) parent.children.push(node);
    else if (!g.parentId && !roots.has(g.category)) roots.set(g.category, node);
  }
  return [...roots.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([category, root]) => ({
      category,
      unsureRate,
      newCategoryAlarm: unsureRate > ALARM_UNSURE_RATE,
      root,
    }));
}
