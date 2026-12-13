import {
  combine,
  groupBy,
  matchedTask,
  type ImpactSummary,
  type RepositoryImpact,
  type SideImpact,
  type TaskImpact,
} from '../src/viewer/impact.js';

export const usd = (v: number | null) => {
  if (v == null) return '–';
  if (v > 0 && v < 0.001) return '<$0.001';
  return (
    '$' +
    v.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: v < 1 ? 3 : 2,
    })
  );
};
export const percent = (v: number | null) =>
  v == null ? '–' : Math.round(v * 100) + '%';

export const thousandRuns = '1,000 successful runs';

// Scale the pooled, unrounded rate. The recorded spend and run counts stay unchanged.
export function costPerThousand({ costPerSuccessUsd }: ImpactSummary['with']) {
  return costPerSuccessUsd == null ? null : costPerSuccessUsd * 1_000;
}

// A recorded zero is a known price. It supports a dollar comparison only.
export function delta(without: number | null, withCriteria: number | null) {
  if (without == null || withCriteria == null) return null;
  const change = Number((withCriteria - without).toFixed(10));
  return { change, percent: without ? (change / without) * 100 : null };
}

export function changeValue(delta: { change: number; percent: number | null }) {
  if (delta.percent == null) return usd(Math.abs(delta.change));
  const pct = Math.abs(delta.percent);
  if (pct && pct < 0.1) return '<0.1%';
  return pct.toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%';
}

export function deltaLabel(
  without: number | null,
  withCriteria: number | null,
) {
  const d = delta(without, withCriteria);
  if (!d) return '–';
  if (!d.change) return 'Same cost';
  return changeValue(d) + (d.change < 0 ? ' lower' : ' higher');
}

export function hasCostComparison(task: TaskImpact) {
  return (
    matchedTask(task) &&
    task.without.costPerSuccessUsd != null &&
    task.with.costPerSuccessUsd != null
  );
}

export function impactScope(repositories: string[], org: string) {
  const owners = groupBy(repositories, (repo) => repo.split('/')[0]);
  const repos = org ? (owners.get(org) ?? []) : repositories;
  const byOrg = !org && owners.size > 1;
  const groups = byOrg ? owners : new Map(repos.map((repo) => [repo, [repo]]));
  return { owners: [...owners.keys()], repos, byOrg, groups };
}

function saving(summary: ImpactSummary) {
  const before = summary.without.costPerSuccessUsd;
  const after = summary.with.costPerSuccessUsd;
  return before != null && after != null ? before - after : -Infinity;
}

export function costRows(
  groups: Map<string, string[]>,
  results: RepositoryImpact[],
): (ImpactSummary & { name: string; repos: string[] })[] {
  const lookup = new Map(results.map((r) => [r.repo, r]));
  return [...groups]
    .map(([name, repos]) => ({
      name,
      repos,
      ...combine(repos.flatMap((repo) => lookup.get(repo) ?? [])),
    }))
    .sort((a, b) => saving(b) - saving(a) || b.tasks - a.tasks);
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
