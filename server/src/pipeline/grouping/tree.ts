import { centroid, cosine, dot, kmeans, normalize } from './kmeans.js';

export interface GroupItem {
  id: string;
  vector: number[];
}

export interface GroupNode {
  id: string;
  parentId: string | null;
  centroid: number[];
  /** Every item in this node's subtree (a leaf's members are its own). */
  members: string[];
  children: GroupNode[];
  /** Items that did not fit any child; candidates for a new subgroup. */
  noFit: string[];
}

export interface BuildOptions {
  minSplit?: number;
  minLeaf?: number;
  minGain?: number;
  seed?: number;
  newId?: () => string;
}

export interface InsertOptions {
  noFitThreshold?: number;
}

export function counterId(prefix = 'n'): () => string {
  let i = 0;
  return () => `${prefix}${i++}`;
}

function meanSim(vectors: readonly number[][], c: readonly number[]): number {
  if (vectors.length === 0) return 0;
  let s = 0;
  for (const v of vectors) s += dot(normalize(v), c);
  return s / vectors.length;
}

/** Bisecting k-means: split a node in two while the split pays off. */
export function buildTree(
  items: readonly GroupItem[],
  opts: BuildOptions = {},
): GroupNode {
  const {
    minSplit = 10,
    minLeaf = 5,
    minGain = 0.02,
    seed = 1,
    newId = counterId(),
  } = opts;

  const build = (
    group: readonly GroupItem[],
    parentId: string | null,
  ): GroupNode => {
    const vectors = group.map((g) => g.vector);
    const node: GroupNode = {
      id: newId(),
      parentId,
      centroid: centroid(vectors),
      members: group.map((g) => g.id),
      children: [],
      noFit: [],
    };
    if (group.length < minSplit) return node;

    const { assignments, centroids } = kmeans(vectors, 2, { seed });
    const left = group.filter((_, i) => assignments[i] === 0);
    const right = group.filter((_, i) => assignments[i] === 1);
    if (left.length < minLeaf || right.length < minLeaf) return node;

    // Gain: how much closer members sit to their child than to the parent.
    const before = meanSim(vectors, node.centroid);
    const after =
      (meanSim(
        left.map((g) => g.vector),
        centroids[0],
      ) *
        left.length +
        meanSim(
          right.map((g) => g.vector),
          centroids[1],
        ) *
          right.length) /
      group.length;
    if (after - before < minGain) return node;

    node.children = [build(left, node.id), build(right, node.id)];
    return node;
  };
  return build(items, null);
}

/**
 * Walk down by the closer child centroid and add the item at a leaf. Mutates
 * the tree. Centroids update as a running mean (old centroid weighted by the
 * old member count), never recomputed from the members.
 */
export function insert(
  tree: GroupNode,
  item: GroupItem,
  opts: InsertOptions = {},
): GroupNode[] {
  const { noFitThreshold = 0.5 } = opts;
  const v = normalize(item.vector);
  const path: GroupNode[] = [];
  let node = tree;
  for (;;) {
    path.push(node);
    if (node.children.length === 0) {
      addMember(node, item.id, v);
      return path;
    }
    let best = node.children[0];
    let bestSim = -Infinity;
    for (const child of node.children) {
      const s = dot(v, child.centroid);
      if (s > bestSim) {
        bestSim = s;
        best = child;
      }
    }
    if (bestSim < noFitThreshold) {
      node.noFit.push(item.id);
      return path;
    }
    // Only a placed item counts toward the nodes it passes through.
    addMember(node, item.id, v);
    node = best;
  }
}

function addMember(node: GroupNode, id: string, v: readonly number[]): void {
  const n = node.members.length;
  node.centroid = normalize(node.centroid.map((c, i) => c * n + v[i]));
  node.members.push(id);
}

/** The deepest node on the path with at least `minMembers` members. */
export function deepestWithEvidence(
  path: readonly GroupNode[],
  minMembers: number,
): GroupNode | null {
  for (let i = path.length - 1; i >= 0; i--) {
    if (path[i].members.length >= minMembers) return path[i];
  }
  return null;
}

function flatten(node: GroupNode, out: GroupNode[] = []): GroupNode[] {
  out.push(node);
  for (const c of node.children) flatten(c, out);
  return out;
}

/**
 * Give each node of `newTree` the id of the old node it overlaps most
 * (Jaccard >= 0.5), each old id used once, greedy by overlap. Returns a copy.
 */
export function inheritIds(oldTree: GroupNode, newTree: GroupNode): GroupNode {
  const olds = flatten(oldTree);
  const news = flatten(newTree);
  const oldSets = olds.map((o) => new Set(o.members));
  const pairs: { o: number; n: number; j: number }[] = [];
  news.forEach((nn, n) => {
    olds.forEach((_, o) => {
      let inter = 0;
      for (const m of nn.members) if (oldSets[o].has(m)) inter++;
      const union = oldSets[o].size + nn.members.length - inter;
      const j = union === 0 ? 0 : inter / union;
      if (j >= 0.5) pairs.push({ o, n, j });
    });
  });
  pairs.sort((a, b) => b.j - a.j || a.o - b.o || a.n - b.n);

  const newToId = new Map<GroupNode, string>();
  const usedOld = new Set<number>();
  for (const { o, n } of pairs) {
    if (usedOld.has(o) || newToId.has(news[n])) continue;
    usedOld.add(o);
    newToId.set(news[n], olds[o].id);
  }

  // Ids that were not inherited must not collide with inherited ones.
  const taken = new Set(newToId.values());
  const remap = (node: GroupNode, parentId: string | null): GroupNode => {
    let id = newToId.get(node) ?? node.id;
    if (!newToId.has(node) && taken.has(id)) {
      let i = 1;
      while (taken.has(`${id}~${i}`)) i++;
      id = `${id}~${i}`;
    }
    taken.add(id);
    return {
      id,
      parentId,
      centroid: node.centroid.slice(),
      members: node.members.slice(),
      noFit: node.noFit.slice(),
      children: node.children.map((c) => remap(c, id)),
    };
  };
  return remap(newTree, null);
}

export interface NoFitAlarm {
  nodeId: string;
  items: string[];
}

export function noFitAlarms(
  tree: GroupNode,
  vectorsById: ReadonlyMap<string, readonly number[]>,
  opts: { minItems?: number; minSimilarity?: number } = {},
): NoFitAlarm[] {
  const { minItems = 3, minSimilarity = 0.7 } = opts;
  const alarms: NoFitAlarm[] = [];
  for (const node of flatten(tree)) {
    const ids = node.noFit.filter((id) => vectorsById.has(id));
    if (ids.length < minItems) continue;
    let sum = 0;
    let pairs = 0;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        sum += cosine(vectorsById.get(ids[i])!, vectorsById.get(ids[j])!);
        pairs++;
      }
    }
    // Mutually similar leftovers are a new subgroup; scattered ones are noise.
    if (sum / pairs >= minSimilarity) {
      alarms.push({ nodeId: node.id, items: ids });
    }
  }
  return alarms;
}
