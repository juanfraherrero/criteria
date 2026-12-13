import { type Cluster, mergeClusters } from './similarity.js';
import { extractRequestSchema } from './extract.schemas.js';
import { extractHash } from './extract.service.js';

const c = (indices: number[], central = indices[0]): Cluster => ({
  indices,
  central,
});

describe('mergeClusters', () => {
  it('merges the clusters of a group and keeps the biggest one central', () => {
    const out = mergeClusters([c([0, 1, 2], 1), c([3]), c([4, 5], 5)], [[0, 2]]);
    expect(out).toEqual([c([0, 1, 2, 4, 5], 1), c([3])]);
  });

  it('ignores out-of-range, repeated and single-cluster groups', () => {
    const clusters = [c([0]), c([1]), c([2])];
    expect(mergeClusters(clusters, [[0], [9, 1], [-1, 2]])).toEqual(clusters);
    // a cluster joins only the first group that names it
    expect(
      mergeClusters(clusters, [
        [0, 1],
        [1, 2],
      ]).map((x) => x.indices),
    ).toEqual([[0, 1], [2]]);
  });

  it('changes nothing without groups', () => {
    const clusters = [c([0, 1]), c([2])];
    expect(mergeClusters(clusters, [])).toEqual(clusters);
  });
});

describe('similarityThreshold', () => {
  it('is optional and bounded to 0.5-0.95', () => {
    const ok = (v: unknown) =>
      extractRequestSchema.safeParse({ repo: 'a/b', similarityThreshold: v })
        .success;
    expect(extractRequestSchema.safeParse({ repo: 'a/b' }).success).toBe(true);
    expect(ok(0.5)).toBe(true);
    expect(ok(0.95)).toBe(true);
    expect(ok(0.49)).toBe(false);
    expect(ok(0.96)).toBe(false);
    expect(ok('0.7')).toBe(false);
  });

  it('only a non-default value changes the extract hash', () => {
    const at = new Map([['a', 't']]);
    const base = extractHash(['a'], at, 10);
    expect(extractHash(['a'], at, 10, 0.7)).toBe(base);
    expect(extractHash(['a'], at, 10, 0.8)).not.toBe(base);
  });
});
