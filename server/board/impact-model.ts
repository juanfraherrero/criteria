import type { SideImpact } from '../src/viewer/impact.js';

export const usd = (v: number | null) =>
  v == null ? '–' : '$' + v.toFixed(v < 1 ? 3 : 2);
export const percent = (v: number | null) =>
  v == null ? '–' : Math.round(v * 100) + '%';

// What thought changes in a number where less is better.
export function delta(without: number | null, withThought: number | null) {
  if (without == null || withThought == null || !without) return null;
  const change = withThought - without;
  return { change, percent: Math.round((change / without) * 100) };
}

export function deltaLabel(without: number | null, withThought: number | null) {
  const d = delta(without, withThought);
  if (!d) return '–';
  if (d.percent === 0) return 'Same cost';
  return Math.abs(d.percent) + '% ' + (d.percent < 0 ? 'lower' : 'higher');
}

export const judgeLabel = (s: SideImpact) =>
  s.judge.win + ' won · ' + s.judge.loss + ' lost · ' + s.judge.tie + ' tied';

// A task can be played side by side when both sides recorded a session.
export const comparable = <T extends { side: string; session: unknown }>(
  runs: T[],
) =>
  ['with', 'without'].every((side) =>
    runs.some((r) => r.side === side && r.session),
  );
