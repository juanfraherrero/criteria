import { cosine } from '../pipeline/grouping/kmeans.js';

// The pure part of the live path's tree walk (docs/insight-pipeline.md,
// stage D): from a vector to the deepest node that has something to say.

export interface TreeNode {
  id: string;
  category: string;
  parentId: string | null;
  depth: number;
  centroid: number[];
  members: number;
  name: string | null;
}

export interface TreeIndex {
  roots: TreeNode[]; // one per category
  children: Map<string, TreeNode[]>;
}

export function indexTree(nodes: TreeNode[]): TreeIndex {
  const children = new Map<string, TreeNode[]>();
  const roots: TreeNode[] = [];
  for (const n of nodes) {
    if (n.parentId === null) roots.push(n);
    else children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
  }
  return { roots, children };
}

const closest = (nodes: TreeNode[], vector: number[]): TreeNode | null => {
  let best: TreeNode | null = null;
  let top = -Infinity;
  for (const n of nodes) {
    const s = cosine(vector, n.centroid);
    if (s > top) {
      top = s;
      best = n;
    }
  }
  return best;
};

// The category root closest to the vector, then the closer child at each
// level: the root and its descendants down to a leaf.
export function walkPath(index: TreeIndex, vector: number[]): TreeNode[] {
  const path: TreeNode[] = [];
  let at = closest(index.roots, vector);
  while (at) {
    path.push(at);
    at = closest(index.children.get(at.id) ?? [], vector);
  }
  return path;
}

// The deepest node of the path with enough members and at least one insight.
export function deepestWithEvidence(
  path: TreeNode[],
  insightCount: (nodeId: string) => number,
  minMembers = 3,
): TreeNode | null {
  for (let i = path.length - 1; i >= 0; i--) {
    if (path[i].members >= minMembers && insightCount(path[i].id) > 0)
      return path[i];
  }
  return null;
}
