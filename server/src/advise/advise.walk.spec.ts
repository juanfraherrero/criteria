import { describe, expect, it } from 'vitest';
import {
  deepestWithEvidence,
  indexTree,
  type TreeNode,
  walkPath,
} from './advise.walk.js';

const n = (
  id: string,
  category: string,
  parentId: string | null,
  depth: number,
  centroid: number[],
  members = 5,
): TreeNode => ({ id, category, parentId, depth, centroid, members, name: id });

const nodes = [
  n('ux', 'ux', null, 0, [1, 0, 0]),
  n('tests', 'tests', null, 0, [0, 1, 0]),
  n('ux-a', 'ux', 'ux', 1, [1, 0.2, 0]),
  n('ux-b', 'ux', 'ux', 1, [1, -0.2, 0]),
  n('ux-a1', 'ux', 'ux-a', 2, [1, 0.3, 0], 2),
];

describe('walkPath', () => {
  const index = indexTree(nodes);

  it('picks the closest category root, then the closer child down to a leaf', () => {
    expect(walkPath(index, [1, 0.25, 0]).map((x) => x.id)).toEqual([
      'ux',
      'ux-a',
      'ux-a1',
    ]);
    expect(walkPath(index, [1, -0.5, 0]).map((x) => x.id)).toEqual([
      'ux',
      'ux-b',
    ]);
    expect(walkPath(index, [0.1, 1, 0]).map((x) => x.id)).toEqual(['tests']);
  });

  it('is empty without nodes', () => {
    expect(walkPath(indexTree([]), [1, 0, 0])).toEqual([]);
  });
});

describe('deepestWithEvidence', () => {
  const path = nodes.filter((x) => ['ux', 'ux-a', 'ux-a1'].includes(x.id));

  it('takes the deepest node with 3+ members and insights', () => {
    const count = (id: string) => (id === 'ux' || id === 'ux-a1' ? 2 : 0);
    // ux-a1 has insights but only 2 members; ux-a has members but none.
    expect(deepestWithEvidence(path, count)?.id).toBe('ux');
    expect(deepestWithEvidence(path, () => 1)?.id).toBe('ux-a');
    expect(deepestWithEvidence(path, () => 0)).toBeNull();
  });
});
