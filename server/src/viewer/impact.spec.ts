import { impact, median, type RunRow } from './impact.js';

const run = (over: Partial<RunRow> = {}): RunRow => ({
  experiment: 'e1',
  task: '1',
  prompt: 'Add a button',
  side: 'with',
  costUsd: 1,
  patchLines: 10,
  checkPassed: true,
  evaluation: null,
  ...over,
});

describe('Impact', () => {
  it('takes the median of an odd and an even list, and null of none', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it('divides all the cost by the runs that passed the check and the hidden tests', () => {
    const { with: w, without } = impact([
      run({ costUsd: 1 }),
      run({ costUsd: 3 }), // passes the check, fails a hidden test
      run({
        costUsd: 2,
        evaluation: { hiddenPassed: 3, hiddenTotal: 4 },
      }),
      run({ costUsd: 5, patchLines: 0 }), // no code
      run({ side: 'without', costUsd: 4, checkPassed: false }),
    ]);
    expect(w).toMatchObject({
      runs: 4,
      codeRuns: 3,
      successes: 2,
      totalCostUsd: 11,
      costPerSuccessUsd: 5.5,
      medianCostUsd: 2,
      hiddenPassed: 3,
      hiddenTotal: 4,
      hiddenPassRate: 0.75,
    });
    expect(without).toMatchObject({ successes: 0, costPerSuccessUsd: null });
  });

  it('measures the share of runs whose own tests run and counts judge verdicts', () => {
    const { with: w } = impact([
      run({ evaluation: { testsRun: true, judge: 'win' } }),
      run({ evaluation: { testsRun: false, judge: 'loss' } }),
      run({ evaluation: { testsRun: true, judge: 'win' } }),
      run({ evaluation: { judge: 'tie' } }),
      run({ evaluation: 'nonsense' }),
    ]);
    expect(w.testsRunRate).toBeCloseTo(2 / 3);
    expect(w.judge).toEqual({ win: 2, loss: 1, tie: 1 });
    const none = impact([run()]).with;
    expect(none).toMatchObject({ testsRunRate: null, hiddenPassRate: null });
  });

  it('groups per experiment and task, and overall', () => {
    const out = impact([
      run(),
      run({ side: 'without', costUsd: 2 }),
      run({ task: '2', prompt: 'Other' }),
      run({ experiment: 'e2' }),
    ]);
    expect(out.with.runs).toBe(3);
    expect(out.without.runs).toBe(1);
    expect(out.experiments.map((e) => e.experiment)).toEqual(['e1', 'e2']);
    expect(out.experiments[0].tasks.map((t) => t.task)).toEqual(['1', '2']);
    expect(out.experiments[0].tasks[0]).toMatchObject({
      prompt: 'Add a button',
      with: { runs: 1 },
      without: { runs: 1, totalCostUsd: 2 },
    });
    expect(impact([])).toMatchObject({ with: { runs: 0 }, experiments: [] });
  });
});
