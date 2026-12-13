import {
  changeHelp,
  hiddenHelp,
  priceHelp,
  pricesHelp,
  runsHelp,
  successHelp,
  tasksHelp,
} from './impact-help.js';
import { impact, repositoryImpact } from '../src/viewer/impact.js';
import {
  comparable,
  costPerThousand,
  costRows,
  delta,
  deltaLabel,
  hasCostComparison,
  impactScope,
  judgeLabel,
  percent,
  thousandRuns,
  usd,
} from './impact-model.js';

describe('Impact view', () => {
  it('shows the cost change with Criteria, lower or higher, and a dash without a baseline', () => {
    expect(delta(10, 7)).toEqual({ change: -3, percent: -30 });
    expect(deltaLabel(10, 7)).toBe('30% lower');
    expect(deltaLabel(10, 12)).toBe('20% higher');
    expect(deltaLabel(10, 10)).toBe('Same cost');
    expect(deltaLabel(null, 5)).toBe('–');
    expect(deltaLabel(0, 5)).toBe('$5.00 higher');
    expect(deltaLabel(0, 0)).toBe('Same cost');
    expect(deltaLabel(5, null)).toBe('–');
    expect(deltaLabel(1, 0)).toBe('100% lower');
    expect(deltaLabel(1, 0.99999)).toBe('<0.1% lower');
    expect(deltaLabel(0.1 + 0.2, 0.3)).toBe('Same cost');
  });

  it('shows only tasks with a cost per success on both sides and equal run counts', () => {
    const pair = (task: string, without: boolean, withCriteria: boolean) =>
      ['without', 'with'].map((side) => ({
        experiment: 'test',
        task,
        prompt: '',
        side,
        costUsd: side === 'without' ? 0 : 1,
        patchLines: 1,
        checkPassed: side === 'without' ? without : withCriteria,
        evaluation: null,
      }));
    const [missing, priced] = pair('missing price', true, true);
    const { tasks } = impact([
      ...pair('no successes', false, false),
      ...pair('no baseline', false, true),
      ...pair('no success with Criteria', true, false),
      { ...missing, costUsd: null },
      priced,
      ...pair('unequal', true, true),
      pair('unequal', true, true)[0],
      ...pair('free baseline', true, true),
      ...pair('mixed', true, false),
      ...pair('mixed', false, true),
    ]).experiments[0];
    expect(tasks.filter(hasCostComparison).map((t) => t.task)).toEqual([
      'free baseline',
      'mixed',
    ]);
  });

  it('scales costs to 1,000 successful runs before rounding and preserves actual spend', () => {
    const pair = (costUsd: number, checkPassed = true) =>
      ['with', 'without'].map((side) => ({
        repo: 'team/project',
        side,
        experiment: 'test',
        task: '1',
        prompt: '',
        patchLines: 1,
        evaluation: null,
        checkPassed: side === 'without' || checkPassed,
        costUsd: side === 'with' ? costUsd : 0.0574,
      }));
    const [data] = repositoryImpact([
      ...pair(0.04),
      ...pair(0.04),
      ...pair(0.01586, false),
    ]);
    const before = costPerThousand(data.without);
    const after = costPerThousand(data.with);
    expect(usd(after)).toBe('$47.93');
    expect(changeHelp(before, after, thousandRuns).at(-1)).toBe(
      '$9.47 less · 16.5% lower',
    );
    expect(pricesHelp(data, thousandRuns)).toEqual([
      'Cost per 1,000 successful runs',
      expect.stringContaining('multiply by 1,000'),
      'With · $0.096 ÷ 2 × 1,000 ≈ $47.93',
      'Without · $0.172 ÷ 3 × 1,000 ≈ $57.40',
    ]);
    expect(data.with.totalCostUsd).toBeCloseTo(0.09586, 8);
    expect(priceHelp(data.with, 'With')[2]).toBe('$0.096 ÷ 2 ≈ $0.048');
    expect(
      costPerThousand({ ...data.with, costPerSuccessUsd: null }),
    ).toBeNull();
    expect(costPerThousand({ ...data.with, costPerSuccessUsd: 0 })).toBe(0);
  });

  it('filters by the full organization name without mixing owners', () => {
    const repos = ['team/one', 'team/two', 'team-two/one', 'other/team'];
    expect(impactScope(repos, '')).toMatchObject({ repos, byOrg: true });
    expect(impactScope(repos, 'team')).toMatchObject({
      repos: ['team/one', 'team/two'],
      byOrg: false,
    });
    expect(impactScope(repos, 'unknown').repos).toEqual([]);
    expect(impactScope(['team/one', 'team/two'], '').byOrg).toBe(false);
  });

  it('ranks organizations by savings per success and opens their repository totals', () => {
    const repos = ['sample/a', 'other/b', 'other/c', 'empty/one'];
    const pair = (repo: string, cost: number) =>
      ['with', 'without'].map((side) => ({
        repo,
        side,
        experiment: 'test',
        task: '1',
        prompt: '',
        patchLines: 1,
        evaluation: null,
        checkPassed: true,
        costUsd: side === 'with' ? cost : 4,
      }));
    const data = repositoryImpact([
      ...pair('sample/a', 3),
      ...pair('other/b', 4),
      ...pair('other/c', 1),
      ...pair('other/c', 1),
    ]);
    const rows = costRows(impactScope(repos, '').groups, data);
    expect(rows).toMatchObject([
      { name: 'other', matched: 2, with: { runs: 3, costPerSuccessUsd: 2 } },
      { name: 'sample', matched: 1, with: { costPerSuccessUsd: 3 } },
      { name: 'empty', tasks: 0, with: { costPerSuccessUsd: null } },
    ]);
    expect(
      costRows(impactScope(repos, 'other').groups, data).map((r) => r.name),
    ).toEqual(['other/c', 'other/b']);
  });

  it('explains matched runs and uses the correct denominator for each rate', () => {
    const side = {
      runs: 3,
      successes: 2,
      totalCostUsd: 6,
      costPerSuccessUsd: 3,
      hiddenPassed: 7,
      hiddenTotal: 8,
    };
    const data = {
      matched: 1,
      tasks: 3,
      with: side,
      without: {
        ...side,
        successes: 0,
        costPerSuccessUsd: null,
        hiddenPassed: 0,
        hiddenTotal: 0,
      },
    };
    expect(tasksHelp(data)[2]).toBe('1 included · 2 excluded · 3 total');
    expect(runsHelp(data)[2]).toBe('3 with + 3 without = 6');
    expect(successHelp(data).slice(2)).toEqual([
      'With · 2 ÷ 3 ≈ 67%',
      'Without · 0 ÷ 3 ≈ 0%',
    ]);
    expect(hiddenHelp(data).slice(2)).toEqual([
      'With · 7 ÷ 8 ≈ 88%',
      'Without · No data',
    ]);
    expect(pricesHelp(data).slice(2)).toEqual([
      'With · $6.00 ÷ 2 ≈ $3.00',
      'Without · No successful runs',
    ]);
    expect(
      priceHelp(
        { ...side, totalCostUsd: null, costPerSuccessUsd: null },
        'With Criteria',
      )[2],
    ).toContain('Missing price');
  });

  it('explains changes using unrounded prices and handles a zero baseline', () => {
    expect(changeHelp(0.0574, 0.04793).at(-1)).toContain('16.5% lower');
    expect(changeHelp(0, 2)[1]).toContain('cannot calculate a percentage');
    expect(changeHelp(0, 2).at(-1)).toBe('$2.00 more');
    expect(changeHelp(0, 0)[1]).toContain('same');
    expect(changeHelp(null, 2)[1]).toContain('complete prices');
  });

  it('formats money, rates and judge counts', () => {
    expect(usd(0.1234)).toBe('$0.123');
    expect(usd(0.0001)).toBe('<$0.001');
    expect(usd(0)).toBe('$0.00');
    expect(usd(12.345)).toBe('$12.35');
    expect(usd(null)).toBe('–');
    expect(percent(0.756)).toBe('76%');
    expect(percent(null)).toBe('–');
    expect(judgeLabel({ judge: { win: 3, loss: 1, tie: 2 } } as never)).toBe(
      '3 won · 1 lost · 2 tied',
    );
  });

  it('offers the side-by-side player only when both sides have a session', () => {
    const s = { id: 'x' };
    expect(
      comparable([
        { side: 'with', session: s },
        { side: 'without', session: s },
      ]),
    ).toBe(true);
    expect(
      comparable([
        { side: 'with', session: s },
        { side: 'without', session: null },
      ]),
    ).toBe(false);
  });
});
