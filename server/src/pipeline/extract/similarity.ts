// Grouping by meaning. Pure: vectors in, clusters out; the service embeds.
// The LLM invents a different `key` for the same fact in every call, so keys
// alone almost never recur. A key match is the first pass; what is left is
// merged when the texts' vectors point the same way.

export const SIMILARITY_THRESHOLD = 0.7;

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

// Same fact, different wording: lowercase, no punctuation, one space.
export function normalizeKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Clusterable {
  key: string;
  vector?: number[] | undefined;
}

export interface Cluster {
  indices: number[]; // positions in the input, ascending
  central: number; // the member closest to the cluster's mean
}

const addTo = (sum: number[], v: number[]) => {
  for (let i = 0; i < v.length; i++) sum[i] = (sum[i] ?? 0) + v[i];
};

/**
 * Groups items: same normalised key first, then groups whose mean vector
 * has cosine >= `threshold` with a cluster's mean (greedy, biggest group
 * first, so the result does not depend on input order). An item with no
 * key and no vector is dropped; one with no vector stays in its key group.
 */
export function clusterBySimilarity(
  items: Clusterable[],
  threshold = SIMILARITY_THRESHOLD,
): Cluster[] {
  const byKey = new Map<string, number[]>();
  const groups: number[][] = [];
  items.forEach((it, i) => {
    const key = normalizeKey(it.key);
    if (!key) {
      if (it.vector) groups.push([i]);
      return;
    }
    const g = byKey.get(key);
    if (g) g.push(i);
    else {
      const fresh = [i];
      byKey.set(key, fresh);
      groups.push(fresh);
    }
  });
  groups.sort((a, b) => b.length - a.length || a[0] - b[0]);

  const clusters: { indices: number[]; sum: number[] | null }[] = [];
  for (const g of groups) {
    const sum: number[] = [];
    let any = false;
    for (const i of g) {
      const v = items[i].vector;
      if (v) {
        addTo(sum, v);
        any = true;
      }
    }
    let home = -1;
    if (any) {
      let best = threshold;
      clusters.forEach((c, ci) => {
        if (!c.sum) return;
        const s = cosine(sum, c.sum);
        if (s >= best) {
          best = s;
          home = ci;
        }
      });
    }
    if (home < 0) clusters.push({ indices: [...g], sum: any ? sum : null });
    else {
      clusters[home].indices.push(...g);
      addTo(clusters[home].sum!, sum);
    }
  }

  return clusters
    .map((c) => {
      const indices = [...c.indices].sort((a, b) => a - b);
      let central = indices[0];
      if (c.sum) {
        let best = -Infinity;
        for (const i of indices) {
          const v = items[i].vector;
          const s = v ? cosine(v, c.sum) : -Infinity;
          if (s > best) {
            best = s;
            central = i;
          }
        }
      }
      return { indices, central };
    })
    .sort(
      (a, b) => b.indices.length - a.indices.length || a.central - b.central,
    );
}

/**
 * Merges clusters by an LLM's groups: each group lists positions in
 * `clusters` that say the same. Pure and forgiving: out-of-range or repeated
 * positions are ignored (a cluster joins only the first group naming it) and
 * a group left with fewer than two clusters changes nothing. A merged
 * cluster keeps the central member of its biggest part.
 */
export function mergeClusters(
  clusters: Cluster[],
  groups: number[][],
): Cluster[] {
  const used = new Set<number>();
  const mergedInto = new Map<number, number[]>(); // first position -> all
  const absorbed = new Set<number>();
  for (const g of groups) {
    const ids = [...new Set(g)].filter(
      (i) =>
        Number.isInteger(i) && i >= 0 && i < clusters.length && !used.has(i),
    );
    if (ids.length < 2) continue;
    ids.sort((a, b) => a - b);
    for (const i of ids) used.add(i);
    mergedInto.set(ids[0], ids);
    for (const i of ids.slice(1)) absorbed.add(i);
  }
  const out: Cluster[] = [];
  clusters.forEach((c, i) => {
    if (absorbed.has(i)) return;
    const ids = mergedInto.get(i);
    if (!ids) {
      out.push(c);
      return;
    }
    const parts = ids.map((j) => clusters[j]);
    const biggest = parts.reduce((a, b) =>
      b.indices.length > a.indices.length ? b : a,
    );
    out.push({
      indices: parts.flatMap((p) => p.indices).sort((a, b) => a - b),
      central: biggest.central,
    });
  });
  return out.sort(
    (a, b) => b.indices.length - a.indices.length || a.central - b.central,
  );
}
