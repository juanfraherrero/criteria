import { describe, expect, it } from 'vitest';
import { centroid, cosine, kmeans, normalize } from './kmeans.js';

// Deterministic jitter around a direction, so clusters are tight but not equal.
export function around(base: number[], n: number, spread = 0.05): number[][] {
  return Array.from({ length: n }, (_, i) =>
    base.map((x, d) => x + spread * Math.sin(i * 7.3 + d * 3.1)),
  );
}

describe('kmeans', () => {
  it('normalize and cosine behave on basic vectors', () => {
    expect(normalize([3, 4])).toEqual([0.6, 0.8]);
    expect(normalize([0, 0])).toEqual([0, 0]);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([2, 0], [5, 0])).toBeCloseTo(1);
    expect(
      centroid([
        [1, 0],
        [0, 1],
      ])[0],
    ).toBeCloseTo(Math.SQRT1_2);
  });

  it('separates two well-separated clusters', () => {
    const vectors = [...around([1, 0, 0], 10), ...around([0, 1, 0], 10)];
    const { assignments } = kmeans(vectors, 2, { seed: 3 });
    expect(new Set(assignments.slice(0, 10)).size).toBe(1);
    expect(new Set(assignments.slice(10)).size).toBe(1);
    expect(assignments[0]).not.toBe(assignments[10]);
  });

  it('is deterministic for the same seed', () => {
    const vectors = [...around([1, 0, 0], 8), ...around([0, 0, 1], 8)];
    expect(kmeans(vectors, 2, { seed: 9 })).toEqual(
      kmeans(vectors, 2, { seed: 9 }),
    );
  });

  it('handles fewer points than k', () => {
    const r = kmeans(
      [
        [1, 0],
        [0, 1],
      ],
      5,
    );
    expect(r.assignments).toEqual([0, 1]);
    expect(r.centroids).toHaveLength(2);
    expect(kmeans([], 2).assignments).toEqual([]);
  });

  it('handles identical points without empty clusters or NaN', () => {
    const vectors = Array.from({ length: 6 }, () => [1, 1]);
    const r = kmeans(vectors, 2);
    expect(new Set(r.assignments).size).toBe(2);
    expect(r.centroids.flat().every(Number.isFinite)).toBe(true);
  });
});
