// Does Criteria help? Aggregates a repo's replay runs (the same task run with
// and without Criteria's advice) into the numbers the Impact view shows. Pure.

export interface RunRow {
  experiment: string;
  task: string;
  prompt: string;
  side: string;
  costUsd: number | null;
  patchLines: number;
  checkPassed: boolean;
  evaluation: unknown;
}

export interface Judge {
  win: number;
  loss: number;
  tie: number;
}

interface Totals {
  runs: number;
  totalCostUsd: number | null;
  successes: number; // wrote code, passed the check and the hidden tests when there are any
  costPerSuccessUsd: number | null; // total cost / successes
  hiddenPassed: number;
  hiddenTotal: number;
}

export interface SideImpact extends Totals {
  codeRuns: number; // runs that wrote code
  medianCostUsd: number | null; // of the runs that wrote code
  hiddenPassRate: number | null; // hidden tests passed / hidden tests run
  testsRunRate: number | null; // share of runs whose own tests run
  judge: Judge;
}

export interface Bucket {
  with: SideImpact;
  without: SideImpact;
}

export interface TaskImpact extends Bucket {
  task: string;
  prompt: string;
}

export interface ExperimentImpact extends Bucket {
  experiment: string;
  tasks: TaskImpact[];
}

export interface Impact extends Bucket {
  experiments: ExperimentImpact[];
}

export interface ImpactSummary {
  tasks: number;
  matched: number;
  with: Totals;
  without: Totals;
}

export interface RepositoryImpact extends ImpactSummary {
  repo: string;
}

interface Evaluation {
  hiddenPassed?: number;
  hiddenTotal?: number;
  testsRun?: boolean;
  judge?: string;
}

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

function evaluation(v: unknown): Evaluation {
  if (!v || typeof v !== 'object') return {};
  const o = v as Record<string, unknown>;
  return {
    hiddenPassed: num(o.hiddenPassed),
    hiddenTotal: num(o.hiddenTotal),
    testsRun: typeof o.testsRun === 'boolean' ? o.testsRun : undefined,
    judge: typeof o.judge === 'string' ? o.judge : undefined,
  };
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}

// A run succeeded when it wrote code, passed the check and, if hidden tests
// were run, passed all of them.
export function succeeded(r: RunRow): boolean {
  if (r.patchLines <= 0 || !r.checkPassed) return false;
  const e = evaluation(r.evaluation);
  return !e.hiddenTotal || e.hiddenPassed === e.hiddenTotal;
}

export function sideImpact(runs: RunRow[]): SideImpact {
  const code = runs.filter((r) => r.patchLines > 0);
  const evals = runs.map((r) => evaluation(r.evaluation));
  const totalCostUsd = runs.reduce<number | null>(
    (sum, { costUsd }) =>
      sum != null && costUsd != null && costUsd >= 0 && Number.isFinite(costUsd)
        ? sum + costUsd
        : null,
    0,
  );
  const successes = runs.filter(succeeded).length;
  const hidden = evals.filter((e) => e.hiddenTotal);
  const hiddenPassed = hidden.reduce((n, e) => n + (e.hiddenPassed ?? 0), 0);
  const hiddenTotal = hidden.reduce((n, e) => n + (e.hiddenTotal ?? 0), 0);
  const known = evals.filter((e) => e.testsRun !== undefined);
  const judge = { win: 0, loss: 0, tie: 0 };
  for (const e of evals)
    if (e.judge === 'win' || e.judge === 'loss' || e.judge === 'tie')
      judge[e.judge]++;
  return {
    runs: runs.length,
    codeRuns: code.length,
    medianCostUsd: median(
      code.map((r) => r.costUsd).filter((c): c is number => c != null),
    ),
    totalCostUsd,
    successes,
    costPerSuccessUsd:
      successes && totalCostUsd != null ? totalCostUsd / successes : null,
    hiddenPassed,
    hiddenTotal,
    hiddenPassRate: hiddenTotal ? hiddenPassed / hiddenTotal : null,
    testsRunRate: known.length
      ? known.filter((e) => e.testsRun).length / known.length
      : null,
    judge,
  };
}

const bucket = (runs: RunRow[]): Bucket => ({
  with: sideImpact(runs.filter((r) => r.side === 'with')),
  without: sideImpact(runs.filter((r) => r.side === 'without')),
});

export const groupBy = <T>(items: T[], key: (t: T) => string) => {
  const m = new Map<string, T[]>();
  for (const i of items) {
    const k = key(i);
    const group = m.get(k);
    if (group) group.push(i);
    else m.set(k, [i]);
  }
  return m;
};

export function impact(runs: RunRow[]): Impact {
  const experiments = [...groupBy(runs, (r) => r.experiment)].map(
    ([experiment, rs]) => ({
      experiment,
      ...bucket(rs),
      tasks: [...groupBy(rs, (r) => r.task)].map(([task, ts]) => ({
        task,
        prompt: ts[0].prompt,
        ...bucket(ts),
      })),
    }),
  );
  return { ...bucket(runs), experiments };
}

// The two sides must represent the same work. Keep failed runs in the cost,
// even when a whole task has no successes on one side.
export function matchedTask(task: Bucket) {
  return (
    task.with.runs > 0 &&
    task.with.runs === task.without.runs &&
    task.with.totalCostUsd != null &&
    task.without.totalCostUsd != null
  );
}

// Pool charges and successes before dividing. Averaging the percentages of
// repositories would give a single replay the same weight as hundreds.
function pool(items: Pick<ImpactSummary, 'with' | 'without'>[]) {
  function side(key: 'with' | 'without'): Totals {
    let runs = 0,
      successes = 0,
      totalCostUsd = 0,
      hiddenPassed = 0,
      hiddenTotal = 0;
    for (const item of items) {
      const s = item[key];
      runs += s.runs;
      successes += s.successes;
      totalCostUsd += s.totalCostUsd!;
      hiddenPassed += s.hiddenPassed;
      hiddenTotal += s.hiddenTotal;
    }
    return {
      runs,
      successes,
      totalCostUsd,
      hiddenPassed,
      hiddenTotal,
      costPerSuccessUsd: successes ? totalCostUsd / successes : null,
    };
  }
  return { with: side('with'), without: side('without') };
}

export function summarizeImpact(data: Impact): ImpactSummary {
  const tasks = data.experiments.flatMap((e) => e.tasks);
  const matched = tasks.filter(matchedTask);
  return { tasks: tasks.length, matched: matched.length, ...pool(matched) };
}

export function repositoryImpact(
  runs: (RunRow & { repo: string })[],
): RepositoryImpact[] {
  return [...groupBy(runs, (r) => r.repo)].map(([repo, rows]) => ({
    repo,
    ...summarizeImpact(impact(rows)),
  }));
}

export function combine(items: ImpactSummary[]): ImpactSummary {
  return {
    tasks: items.reduce((n, item) => n + item.tasks, 0),
    matched: items.reduce((n, item) => n + item.matched, 0),
    ...pool(items),
  };
}
