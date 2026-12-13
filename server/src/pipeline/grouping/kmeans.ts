// Spherical k-means: vectors are unit-normalised, so cosine similarity is a
// plain dot product and a centroid is the normalised mean.

export function dot(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export function normalize(v: readonly number[]): number[] {
  const n = Math.sqrt(dot(v, v));
  // A zero vector has no direction; keep it as zeros instead of NaN.
  return n === 0 ? v.map(() => 0) : v.map((x) => x / n);
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  const na = Math.sqrt(dot(a, a));
  const nb = Math.sqrt(dot(b, b));
  return na === 0 || nb === 0 ? 0 : dot(a, b) / (na * nb);
}

/** Mean of the vectors, normalised. */
export function centroid(vectors: readonly (readonly number[])[]): number[] {
  if (vectors.length === 0) return [];
  const sum = Array.from<number>({ length: vectors[0].length }).fill(0);
  for (const v of vectors) for (let i = 0; i < sum.length; i++) sum[i] += v[i];
  return normalize(sum);
}

/** Tiny seeded PRNG (mulberry32): same seed, same sequence. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface KMeansOptions {
  seed?: number;
  maxIter?: number;
}

export interface KMeansResult {
  assignments: number[];
  centroids: number[][];
  iterations: number;
}

/** k-means++ seeding on cosine distance (1 - similarity). */
function initCentroids(
  points: number[][],
  k: number,
  rand: () => number,
): number[][] {
  const chosen: number[] = [Math.floor(rand() * points.length)];
  const dist = points.map((p) => 1 - dot(p, points[chosen[0]]));
  while (chosen.length < k) {
    const weights = dist.map((d, i) =>
      chosen.includes(i) ? 0 : Math.max(d, 0),
    );
    const total = weights.reduce((a, b) => a + b, 0);
    let pick = -1;
    if (total > 1e-12) {
      let r = rand() * total;
      for (let i = 0; i < weights.length; i++) {
        r -= weights[i];
        if (r <= 0 && weights[i] > 0) {
          pick = i;
          break;
        }
      }
    }
    if (pick < 0) {
      // Identical points (or rounding): take the first unused one.
      pick = points.findIndex((_, i) => !chosen.includes(i));
    }
    chosen.push(pick);
    for (let i = 0; i < points.length; i++) {
      dist[i] = Math.min(dist[i], 1 - dot(points[i], points[pick]));
    }
  }
  return chosen.map((i) => points[i].slice());
}

export function kmeans(
  vectors: readonly (readonly number[])[],
  k: number,
  opts: KMeansOptions = {},
): KMeansResult {
  const { seed = 1, maxIter = 50 } = opts;
  const points = vectors.map((v) => normalize(v));
  const n = points.length;
  if (n === 0 || k <= 0) {
    return { assignments: [], centroids: [], iterations: 0 };
  }
  // Fewer points than clusters: each point is its own cluster.
  if (n <= k) {
    return {
      assignments: points.map((_, i) => i),
      centroids: points.map((p) => p.slice()),
      iterations: 0,
    };
  }

  const rand = mulberry32(seed);
  let centroids = initCentroids(points, k, rand);
  let assignments = Array.from<number>({ length: n }).fill(-1);
  let iterations = 0;

  while (iterations < maxIter) {
    iterations++;
    const next = points.map((p) => {
      let best = 0;
      let bestSim = -Infinity;
      for (let c = 0; c < k; c++) {
        const s = dot(p, centroids[c]);
        if (s > bestSim) {
          bestSim = s;
          best = c;
        }
      }
      return best;
    });

    // Re-seed empty clusters with the point worst served by its centroid,
    // so the result stays deterministic and uses all k clusters.
    const counts = Array.from<number>({ length: k }).fill(0);
    for (const a of next) counts[a]++;
    for (let c = 0; c < k; c++) {
      if (counts[c] > 0) continue;
      let worst = -1;
      let worstSim = Infinity;
      for (let i = 0; i < n; i++) {
        if (counts[next[i]] <= 1) continue;
        const s = dot(points[i], centroids[next[i]]);
        if (s < worstSim) {
          worstSim = s;
          worst = i;
        }
      }
      if (worst < 0) break;
      counts[next[worst]]--;
      next[worst] = c;
      counts[c] = 1;
    }

    const changed = next.some((a, i) => a !== assignments[i]);
    assignments = next;
    centroids = centroids.map((old, c) => {
      const members = points.filter((_, i) => assignments[i] === c);
      return members.length > 0 ? centroid(members) : old;
    });
    if (!changed) break;
  }
  return { assignments, centroids, iterations };
}
