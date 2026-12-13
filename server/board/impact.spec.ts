import { repositoryImpact } from '../src/viewer/impact.js';
import {
  comparable,
  costRows,
  delta,
  deltaLabel,
  impactScope,
  judgeLabel,
  percent,
  usd,
} from './impact-model.js';

describe('Impact view', () => {
  it('shows the cost change with Thought, lower or higher, and a dash without a baseline', () => {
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
