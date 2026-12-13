import {
  type Cluster,
  clusterBySimilarity,
  cosine,
  normalizeKey,
} from './similarity.js';

// What made the difference between a good attempt and a worse one at the
// same task: pair them, then keep the differences that repeat across pairs.

export interface RatedAttempt {
  id: string;
  featureId: string | null;
  // The task it tried: attempts with the same key are the same task, even
  // from different pull requests (the issue they close). Default: the feature.
  taskKey?: string | null;
  label: 'good' | 'costly' | 'failed';
  index: number | null;
  complexity: number;
  // Merged without a cost to rate: still beats a closed attempt at the same feature.
  merged?: boolean;
  vector?: number[];
}

export interface Pair {
  good: RatedAttempt;
  bad: RatedAttempt;
  reason: 'same_feature' | 'twin';
}

export { cosine };

const taskOf = (a: RatedAttempt) => a.taskKey ?? a.featureId;

// `issue:<n>` for the first issue the pull request closes, else `pr:<n>`.
export function taskKeyOf(info: {
  closes: number[];
  prNumber: number | null;
}): string | null {
  if (info.closes.length) return `issue:${info.closes[0]}`;
  return info.prNumber === null ? null : `pr:${info.prNumber}`;
}

export function pairs(
  attempts: RatedAttempt[],
  opts: { similarity?: (a: RatedAttempt, b: RatedAttempt) => number } = {},
): Pair[] {
  // Without vectors there is no basis for calling two attempts twins.
  const similarity =
    opts.similarity ??
    ((a, b) => (a.vector && b.vector ? cosine(a.vector, b.vector) : -Infinity));
  // Without a cost there is no index, but a merged attempt still beat the
  // closed ones of its feature: good for same-feature pairs, unrated for twins.
  const unrated = (a: RatedAttempt) =>
    a.merged === true && a.index === null && a.label !== 'good';
  const goods = attempts.filter((a) => a.label === 'good');
  const bads = attempts.filter((a) => a.label !== 'good' && !unrated(a));
  const featureGoods = attempts.filter((a) => a.label === 'good' || unrated(a));
  const out: Pair[] = [];
  const paired = new Set<string>();

  for (const good of featureGoods)
    for (const bad of bads)
      if (taskOf(good) !== null && taskOf(good) === taskOf(bad)) {
        out.push({ good, bad, reason: 'same_feature' });
        paired.add(good.id);
        paired.add(bad.id);
      }

  for (const good of goods) {
    if (paired.has(good.id)) continue;
    let best: RatedAttempt | null = null;
    let bestScore = -Infinity;
    for (const bad of bads) {
      if (paired.has(bad.id) || bad.complexity !== good.complexity) continue;
      const score = similarity(good, bad);
      if (score > bestScore) {
        best = bad;
        bestScore = score;
      }
    }
    if (best) {
      out.push({ good, bad: best, reason: 'twin' });
      paired.add(good.id);
      paired.add(best.id);
    }
  }
  return out;
}

/**
 * At most `max` pairs, spread round-robin across features so a feature with
 * many losers does not starve the others: same-feature pairs first (one per
 * feature per round), twins after, in their order.
 */
export function selectPairs(all: Pair[], max: number): Pair[] {
  const byFeature = new Map<string, Pair[]>();
  for (const p of all)
    if (p.reason === 'same_feature') {
      const k = taskOf(p.good) ?? p.good.id;
      byFeature.set(k, [...(byFeature.get(k) ?? []), p]);
    }
  const out: Pair[] = [];
  const queues = [...byFeature.values()];
  for (let round = 0; out.length < max; round++) {
    let any = false;
    for (const q of queues) {
      if (round < q.length && out.length < max) {
        out.push(q[round]);
        any = true;
      }
    }
    if (!any) break;
  }
  for (const p of all)
    if (p.reason === 'twin' && out.length < max) out.push(p);
  return out;
}

export type DifferenceKind = 'context' | 'decision' | 'verification' | 'chance';

export interface Difference {
  key: string;
  text: string;
  kind: DifferenceKind;
  presentIn: 'good' | 'bad';
}

export interface PairResult {
  pair: Pair;
  gap: number; // how much worse the bad attempt was (e.g. cost ratio)
  differences: Difference[];
}

export interface ContrastInsight {
  key: string;
  text: string;
  kind: Exclude<DifferenceKind, 'chance'>;
  pairs: number;
  direction: 'good' | 'bad'; // the side that has it
  meanGap: number;
  // The differences of the cluster, with the result each came from.
  members: { result: number; difference: Difference }[];
}

// The differences that count (not chance), each with its pair's position.
export function differenceItems(
  results: PairResult[],
): { result: number; d: Difference }[] {
  const items: { result: number; d: Difference }[] = [];
  results.forEach((r, result) => {
    for (const d of r.differences)
      if (d.kind !== 'chance') items.push({ result, d });
  });
  return items;
}

/**
 * Differences that recur across pairs. `vectorOf` gives a difference's
 * meaning (its text embedded): differences with the same key, or with
 * vectors at cosine >= threshold, are one. Without vectors only keys match.
 * A pair counts once per cluster; the cluster must sit on one side. The text,
 * kind and key are the most central member's.
 */
export function aggregateBySimilarity(
  results: PairResult[],
  vectorOf: (d: Difference) => number[] | undefined,
  opts: {
    minPairs?: number;
    threshold?: number;
    // Rewrites the embedding clusters (the LLM's merge), before filtering.
    refine?: (clusters: Cluster[]) => Cluster[];
  } = {},
): { insights: ContrastInsight[]; clusters: number } {
  const minPairs = opts.minPairs ?? 3;
  const items = differenceItems(results);
  const clusters = (opts.refine ?? ((c) => c))(
    clusterBySimilarity(
      items.map((it) => ({ key: it.d.key, vector: vectorOf(it.d) })),
      opts.threshold,
    ),
  );
  const insights: ContrastInsight[] = [];
  for (const c of clusters) {
    const members = c.indices.map((i) => ({
      result: items[i].result,
      difference: items[i].d,
    }));
    const pairIds = new Set(members.map((m) => m.result));
    const sides = new Set(members.map((m) => m.difference.presentIn));
    if (pairIds.size < minPairs || sides.size !== 1) continue;
    const central = items[c.central].d;
    if (central.kind === 'chance') continue;
    const gaps = [...pairIds].map((r) => results[r].gap);
    insights.push({
      key: normalizeKey(central.key) || normalizeKey(central.text),
      text: central.text,
      kind: central.kind,
      pairs: pairIds.size,
      direction: [...sides][0],
      meanGap: gaps.reduce((x, y) => x + y, 0) / gaps.length,
      members,
    });
  }
  return {
    insights: insights.sort(
      (a, b) => b.pairs * b.meanGap - a.pairs * a.meanGap,
    ),
    clusters: clusters.length,
  };
}

// Exact keys only (the first pass of `aggregateBySimilarity`).
export function aggregate(
  results: PairResult[],
  opts: { minPairs?: number } = {},
): ContrastInsight[] {
  return aggregateBySimilarity(results, () => undefined, opts).insights;
}
