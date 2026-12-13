import type {
  CategoryTree,
  GroupNode,
  InsightView,
} from '../src/viewer/groups.js';

// What a node's insights are called in the panel, in reading order.
export const kinds = [
  { kind: 'fact', label: 'Facts' },
  { kind: 'playbook', label: 'Playbook' },
  { kind: 'done', label: 'Before finishing' },
  { kind: 'ask', label: 'Asks' },
];

export function insightSections(insights: InsightView[]) {
  const known = new Set(kinds.map((k) => k.kind));
  const unknown = [
    ...new Set(insights.map((i) => i.kind).filter((k) => !known.has(k))),
  ].map((kind) => ({ kind, label: kind }));
  return [...kinds, ...unknown]
    .map(({ kind, label }) => ({
      kind,
      label,
      items: insights.filter((i) => i.kind === kind),
    }))
    .filter((s) => s.items.length);
}

export interface TreeRow {
  node: GroupNode;
  expanded: boolean;
  hasChildren: boolean;
}

// The nodes a tree shows, depth first, skipping what a collapsed node hides.
export function visibleRows(root: GroupNode, collapsed: Set<string>) {
  const rows: TreeRow[] = [];
  const walk = (node: GroupNode) => {
    const expanded = !collapsed.has(node.id);
    rows.push({ node, expanded, hasChildren: node.children.length > 0 });
    if (expanded) node.children.forEach(walk);
  };
  walk(root);
  return rows;
}

export function findNode(
  trees: CategoryTree[],
  id: string | null,
): { node: GroupNode; tree: CategoryTree } | undefined {
  for (const tree of trees) {
    const stack = [tree.root];
    for (let node = stack.pop(); node; node = stack.pop()) {
      if (node.id === id) return { node, tree };
      stack.push(...node.children);
    }
  }
}

// A node selected in the URL, else the first category's root.
export const selection = (trees: CategoryTree[], id: string | null) =>
  findNode(trees, id) ??
  (trees[0] ? { node: trees[0].root, tree: trees[0] } : undefined);

export const sourceLabel = (source: string) =>
  ({
    friction: 'Friction',
    pattern: 'Pattern',
    contrast: 'Contrast',
    legacy: 'Legacy',
  })[source] ?? source;

export const unsureLabel = (rate: number) => Math.round(rate * 100) + '%';
