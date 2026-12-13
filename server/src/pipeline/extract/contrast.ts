import { normalizeKey } from './friction.js';

// What made the difference between a good attempt and a worse one at the
// same task: pair them, then keep the differences that repeat across pairs.

export interface RatedAttempt {
  id: string;
  featureId: string | null;
  label: 'good' | 'costly' | 'failed';
  index: number | null;
  complexity: number;
  vector?: number[];
}

export interface Pair {
  good: RatedAttempt;
  bad: RatedAttempt;
  reason: 'same_feature' | 'twin';
}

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

export function pairs(
  attempts: RatedAttempt[],
  opts: { similarity?: (a: RatedAttempt, b: RatedAttempt) => number } = {},
): Pair[] {
  // Without vectors there is no basis for calling two attempts twins.
  const similarity =
    opts.similarity ??
    ((a, b) => (a.vector && b.vector ? cosine(a.vector, b.vector) : -Infinity));
  const goods = attempts.filter((a) => a.label === 'good');
  const bads = attempts.filter((a) => a.label !== 'good');
  const out: Pair[] = [];
  const paired = new Set<string>();

  for (const good of goods)
    for (const bad of bads)
      if (good.featureId !== null && good.featureId === bad.featureId) {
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
}

export function aggregate(
  results: PairResult[],
  opts: { minPairs?: number } = {},
): ContrastInsight[] {
  const minPairs = opts.minPairs ?? 3;
  const groups = new Map<
    string,
    {
      text: string;
      kind: Exclude<DifferenceKind, 'chance'>;
      gaps: number[];
      sides: Set<'good' | 'bad'>;
    }
  >();
  for (const r of results) {
    const seen = new Set<string>(); // a pair counts once per key
    for (const d of r.differences) {
      if (d.kind === 'chance') continue;
      const key = normalizeKey(d.key);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const g = groups.get(key) ?? {
        text: d.text,
        kind: d.kind,
        gaps: [],
        sides: new Set<'good' | 'bad'>(),
      };
      g.gaps.push(r.gap);
      g.sides.add(d.presentIn);
      groups.set(key, g);
    }
  }
  return [...groups]
    .filter(([, g]) => g.gaps.length >= minPairs && g.sides.size === 1)
    .map(([key, g]) => ({
      key,
      text: g.text,
      kind: g.kind,
      pairs: g.gaps.length,
      direction: [...g.sides][0],
      meanGap: g.gaps.reduce((a, b) => a + b, 0) / g.gaps.length,
    }))
    .sort((a, b) => b.pairs * b.meanGap - a.pairs * a.meanGap);
}
