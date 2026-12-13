import { describe, expect, it } from 'vitest';
import { cosine } from './kmeans.js';
import {
  buildTree,
  deepestWithEvidence,
  inheritIds,
  insert,
  noFitAlarms,
  type GroupItem,
  type GroupNode,
} from './tree.js';

function cluster(prefix: string, base: number[], n: number): GroupItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i}`,
    vector: base.map((x, d) => x + 0.04 * Math.sin(i * 5.7 + d * 2.3)),
  }));
}

const A = [1, 0, 0, 0];
const B = [0, 1, 0, 0];

function twoClusters(): GroupItem[] {
  return [...cluster('a', A, 8), ...cluster('b', B, 8)];
}

describe('buildTree', () => {
  it('splits two separated clusters into two leaves', () => {
    const tree = buildTree(twoClusters());
    expect(tree.children).toHaveLength(2);
    const sets = tree.children.map((c) => c.members.map((m) => m[0]).join(''));
    expect(sets.map((s) => new Set(s).size)).toEqual([1, 1]);
    expect(tree.children[0].parentId).toBe(tree.id);
  });

  it('does not split a small homogeneous set', () => {
    const tree = buildTree(cluster('a', A, 8));
    expect(tree.children).toHaveLength(0);
    const big = buildTree(cluster('a', A, 30), { minGain: 0.05 });
    expect(big.children).toHaveLength(0);
  });

  it('respects minLeaf', () => {
    const items = [...cluster('a', A, 12), ...cluster('b', B, 3)];
    expect(buildTree(items, { minLeaf: 5 }).children).toHaveLength(0);
    expect(buildTree(items, { minLeaf: 3 }).children).toHaveLength(2);
  });

  it('uses the injected id generator', () => {
    let i = 0;
    const tree = buildTree(twoClusters(), { newId: () => `x${i++}` });
    expect(tree.id).toBe('x0');
    expect(tree.children.map((c) => c.id)).toEqual(['x1', 'x2']);
  });
});

describe('insert', () => {
  it('walks to the right leaf and updates counts and centroid', () => {
    const tree = buildTree(twoClusters());
    const leafA = tree.children.find((c) => c.members[0].startsWith('a'))!;
    const before = leafA.centroid.slice();
    const rootCount = tree.members.length;
    const path = insert(tree, { id: 'new', vector: [1, 0.2, 0, 0] });
    expect(path.at(-1)).toBe(leafA);
    expect(leafA.members).toContain('new');
    expect(tree.members).toHaveLength(rootCount + 1);
    expect(leafA.centroid).not.toEqual(before);
    expect(cosine(leafA.centroid, [1, 0.2, 0, 0])).toBeGreaterThan(
      cosine(before, [1, 0.2, 0, 0]),
    );
  });

  it('puts a far item in the noFit bucket', () => {
    const tree = buildTree(twoClusters());
    const count = tree.members.length;
    const path = insert(tree, { id: 'far', vector: [0, 0, 1, 0] });
    expect(path).toEqual([tree]);
    expect(tree.noFit).toEqual(['far']);
    expect(tree.members).toHaveLength(count);
  });
});

describe('deepestWithEvidence', () => {
  it('returns the deepest node with enough members', () => {
    const tree = buildTree(twoClusters());
    const path = insert(tree, { id: 'n', vector: A });
    expect(deepestWithEvidence(path, 5)).toBe(path[1]);
    expect(deepestWithEvidence(path, 12)).toBe(path[0]);
    expect(deepestWithEvidence(path, 1000)).toBeNull();
  });
});

describe('inheritIds', () => {
  it('keeps ids across a rebuild with a few more items', () => {
    const old = buildTree(twoClusters(), {
      newId: (() => {
        let i = 0;
        return () => `old${i++}`;
      })(),
    });
    const grown = buildTree(
      [...twoClusters(), ...cluster('a2', A, 1), ...cluster('b2', B, 1)],
      {
        newId: (() => {
          let i = 0;
          return () => `new${i++}`;
        })(),
      },
    );
    const merged = inheritIds(old, grown);
    const ids = (t: GroupNode): string[] => [t.id, ...t.children.flatMap(ids)];
    expect(ids(merged).sort()).toEqual(ids(old).sort());
    expect(merged.children[0].parentId).toBe(merged.id);
  });

  it('gives unrelated nodes their own id', () => {
    const old = buildTree(cluster('x', A, 6), { newId: () => 'old' });
    const next = buildTree(cluster('y', B, 6), { newId: () => 'fresh' });
    expect(inheritIds(old, next).id).toBe('fresh');
  });
});

describe('noFitAlarms', () => {
  it('fires only for a coherent noFit bucket', () => {
    const tree = buildTree(twoClusters());
    const coherent = cluster('c', [0, 0, 1, 0], 4);
    for (const it of coherent) insert(tree, it);
    const vectors = new Map(coherent.map((c) => [c.id, c.vector]));
    const alarms = noFitAlarms(tree, vectors);
    expect(alarms).toEqual([
      { nodeId: tree.id, items: coherent.map((c) => c.id) },
    ]);

    const scattered = buildTree(twoClusters());
    const odd = [
      { id: 'p', vector: [0, 0, 1, 0] },
      { id: 'q', vector: [0, 0, 0, 1] },
      { id: 'r', vector: [0, 0, -1, 0] },
    ];
    for (const it of odd) insert(scattered, it);
    expect(
      noFitAlarms(scattered, new Map(odd.map((o) => [o.id, o.vector]))),
    ).toEqual([]);
  });

  it('needs at least minItems items', () => {
    const tree = buildTree(twoClusters());
    const two = cluster('c', [0, 0, 1, 0], 2);
    for (const it of two) insert(tree, it);
    expect(
      noFitAlarms(tree, new Map(two.map((c) => [c.id, c.vector]))),
    ).toEqual([]);
  });
});
