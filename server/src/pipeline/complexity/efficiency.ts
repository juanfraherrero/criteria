// Cost relative to what similar tasks usually cost. Pure.

export interface Attempt {
  id: string;
  complexity: number;
  costUsd: number | null;
  outcome: string;
}

export interface Level {
  name: string;
  attempts: Attempt[];
}

export interface Expected {
  expected: number;
  level: string;
  n: number;
}

export type Label = 'good' | 'costly' | 'failed';

export function median(xs: number[]): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Median cost of same-complexity attempts at the first level (most specific
 * first) with at least `minCount` of them. Fewer samples than that make a
 * median too noisy, so we widen the level instead. The last level alone may
 * qualify with `fallbackMinCount` (when set), so a small repo still gets one.
 */
export function expectedCost(
  complexity: number,
  levels: Level[],
  {
    minCount = 10,
    fallbackMinCount,
  }: { minCount?: number; fallbackMinCount?: number } = {},
): Expected | null {
  for (const [i, level] of levels.entries()) {
    const need =
      i === levels.length - 1 && fallbackMinCount != null
        ? Math.min(minCount, fallbackMinCount)
        : minCount;
    const costs = level.attempts
      .filter((a) => a.complexity === complexity && a.costUsd != null)
      .map((a) => a.costUsd as number);
    if (costs.length >= need) {
      return { expected: median(costs), level: level.name, n: costs.length };
    }
  }
  return null;
}

export function efficiencyIndex(cost: number, expected: number): number {
  return cost / expected;
}

export function labelAttempt(
  { outcome, index }: { outcome: string; index: number | null },
  { goodMax = 1.0 }: { goodMax?: number } = {},
): Label {
  if (outcome !== 'merged') return 'failed';
  return index != null && index <= goodMax ? 'good' : 'costly';
}

export interface RatedAttempt {
  attempt: Attempt;
  expected: number | null;
  index: number | null;
  level: string | null;
  label: Label;
}

export function rateAttempts(
  attempts: Attempt[],
  levelsFor: (attempt: Attempt) => Level[],
  opts: { minCount?: number; fallbackMinCount?: number; goodMax?: number } = {},
): RatedAttempt[] {
  return attempts.map((attempt) => {
    const exp = expectedCost(attempt.complexity, levelsFor(attempt), opts);
    const index =
      exp && attempt.costUsd != null
        ? efficiencyIndex(attempt.costUsd, exp.expected)
        : null;
    return {
      attempt,
      expected: exp?.expected ?? null,
      index,
      level: exp?.level ?? null,
      label: labelAttempt({ outcome: attempt.outcome, index }, opts),
    };
  });
}
