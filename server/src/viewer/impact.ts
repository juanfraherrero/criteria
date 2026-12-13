// Does thought help? Aggregates a repo's replay runs (the same task run with
// and without thought's advice) into the numbers the Impact view shows. Pure.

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

export interface SideImpact {
  runs: number;
  codeRuns: number; // runs that wrote code
  medianCostUsd: number | null; // of the runs that wrote code
  totalCostUsd: number;
  successes: number; // wrote code, passed the check and the hidden tests when there are any
  costPerSuccessUsd: number | null; // total cost / successes
  hiddenPassed: number;
  hiddenTotal: number;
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
  const totalCostUsd = runs.reduce((n, r) => n + (r.costUsd ?? 0), 0);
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
    costPerSuccessUsd: successes ? totalCostUsd / successes : null,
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

const groupBy = <T>(items: T[], key: (t: T) => string) => {
  const m = new Map<string, T[]>();
  for (const i of items) {
    const k = key(i);
    m.set(k, [...(m.get(k) ?? []), i]);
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
