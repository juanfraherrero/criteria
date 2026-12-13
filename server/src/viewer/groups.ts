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

// The Engine view's tree: the same nodes, plus the attempts on each leaf and
// the category's older (legacy) insights.
export interface AttemptRow extends Omit<AttemptChip, 'sessions'> {
  nodeId: string;
  sessions: unknown;
}

export interface AttemptChip {
  id: string;
  branch: string;
  intent: string | null;
  outcome: string;
  costUsd: number | null;
  costSource: 'reported' | 'estimated' | null;
  sessions: {
    id: string;
    externalId: string;
    agent: string;
    startedAt: string;
  }[];
}

export interface LegacyRow {
  id: string;
  category: string;
  kind: string;
  text: string;
  evidenceCount: number;
}

export interface EngineNode extends Omit<GroupNode, 'children'> {
  attempts?: AttemptChip[]; // only on leaves
  children: EngineNode[];
}

export interface EngineTree extends Omit<CategoryTree, 'root'> {
  legacyInsights: InsightView[];
  root: EngineNode;
}

const asText = (v: unknown): string => (typeof v === 'string' ? v : '');

function sessionViews(v: unknown): AttemptChip['sessions'] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((s): AttemptChip['sessions'] => {
    const o = (s ?? {}) as Record<string, unknown>;
    return typeof o.id === 'string'
      ? [
          {
            id: o.id,
            externalId: asText(o.externalId),
            agent: asText(o.agent),
            startedAt: asText(o.startedAt),
          },
        ]
      : [];
  });
}

export function engineTrees(
  groups: GroupRow[],
  insights: InsightRow[],
  legacy: LegacyRow[],
  attempts: AttemptRow[],
  unsureRate: number,
): EngineTree[] {
  const chips = new Map<string, AttemptChip[]>();
  for (const a of attempts) {
    const list = chips.get(a.nodeId) ?? [];
    list.push({
      id: a.id,
      branch: a.branch,
      intent: a.intent,
      outcome: a.outcome,
      costUsd: a.costUsd,
      costSource: a.costSource,
      sessions: sessionViews(a.sessions),
    });
    chips.set(a.nodeId, list);
  }
  const decorate = (node: EngineNode): void => {
    if (node.children.length) node.children.forEach(decorate);
    else node.attempts = chips.get(node.id) ?? [];
  };
  return categoryTrees(groups, insights, unsureRate).map((tree) => {
    const root = tree.root as EngineNode;
    decorate(root);
    return {
      ...tree,
      root,
      legacyInsights: legacy
        .filter((l) => l.category === tree.category)
        .map((l) => ({
          id: l.id,
          kind: l.kind,
          source: 'legacy',
          text: l.text,
          steps: [],
          evidenceCount: l.evidenceCount,
          savingUsd: null,
        })),
    };
  });
}
