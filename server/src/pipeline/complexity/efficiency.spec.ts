import {
  type Attempt,
  efficiencyIndex,
  expectedCost,
  labelAttempt,
  median,
  rateAttempts,
} from './efficiency.js';

const att = (
  id: string,
  costUsd: number | null,
  complexity = 3,
  outcome = 'merged',
): Attempt => ({ id, complexity, costUsd, outcome });
const many = (n: number, cost: number, complexity = 3): Attempt[] =>
  Array.from({ length: n }, (_, i) => att(`a${i}-${cost}`, cost, complexity));

describe('median', () => {
  it('takes the middle of an odd count', () => {
    expect(median([5, 1, 3])).toBe(3);
  });
  it('averages the middle two of an even count', () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('expectedCost', () => {
  it('uses the most specific level with enough attempts', () => {
    const r = expectedCost(3, [
      { name: 'node', attempts: many(10, 2) },
      { name: 'repo', attempts: many(10, 9) },
    ]);
    expect(r).toEqual({ expected: 2, level: 'node', n: 10 });
  });

  it('falls back from node to parent to repo when counts are short', () => {
    const node = { name: 'node', attempts: many(3, 1) };
    const parent = { name: 'parent', attempts: many(9, 2) };
    const repo = { name: 'repo', attempts: many(12, 5) };
    expect(expectedCost(3, [node, parent, repo])).toEqual({
      expected: 5,
      level: 'repo',
      n: 12,
    });
    expect(
      expectedCost(3, [node, { name: 'parent', attempts: many(10, 2) }, repo]),
    ).toMatchObject({ level: 'parent', expected: 2 });
  });

  it('counts only attempts with a cost and the same complexity', () => {
    const attempts = [...many(9, 1), att('nocost', null), ...many(5, 1, 2)];
    expect(expectedCost(3, [{ name: 'node', attempts }])).toBeNull();
  });

  it('returns null when no level qualifies', () => {
    expect(
      expectedCost(3, [{ name: 'node', attempts: many(2, 1) }]),
    ).toBeNull();
    expect(expectedCost(3, [])).toBeNull();
  });

  it('honours a custom minCount', () => {
    expect(
      expectedCost(3, [{ name: 'node', attempts: many(2, 4) }], {
        minCount: 2,
      }),
    ).toMatchObject({ expected: 4, n: 2 });
  });
});

describe('expectedCost fallback', () => {
  it('lets only the last level qualify with fewer attempts', () => {
    const levels = [
      { name: 'node', attempts: many(3, 1) },
      { name: 'repo', attempts: many(3, 2) },
    ];
    expect(expectedCost(3, levels, { fallbackMinCount: 3 })).toEqual({
      expected: 2,
      level: 'repo',
      n: 3,
    });
    expect(expectedCost(3, levels)).toBeNull();
  });
  it('never raises the bar above minCount', () => {
    const levels = [{ name: 'repo', attempts: many(2, 2) }];
    expect(
      expectedCost(3, levels, { minCount: 2, fallbackMinCount: 3 })?.level,
    ).toBe('repo');
  });
  it('rates a small repo through rateAttempts', () => {
    const rated = rateAttempts(
      [att('cheap', 1), att('dear', 4)],
      () => [{ name: 'repo', attempts: many(4, 2) }],
      { fallbackMinCount: 3 },
    );
    expect(rated.map((r) => r.label)).toEqual(['good', 'costly']);
  });
});

describe('efficiencyIndex', () => {
  it('is cost over expected', () => {
    expect(efficiencyIndex(3, 2)).toBe(1.5);
  });
});

describe('labelAttempt', () => {
  it('labels anything not merged as failed', () => {
    expect(labelAttempt({ outcome: 'abandoned', index: 0.1 })).toBe('failed');
  });
  it('labels a merged attempt at the goodMax edge as good', () => {
    expect(labelAttempt({ outcome: 'merged', index: 1.0 })).toBe('good');
  });
  it('labels a merged attempt just above goodMax as costly', () => {
    expect(labelAttempt({ outcome: 'merged', index: 1.01 })).toBe('costly');
  });
  it('labels a merged attempt with unknown index as costly', () => {
    expect(labelAttempt({ outcome: 'merged', index: null })).toBe('costly');
  });
  it('accepts a custom goodMax', () => {
    expect(
      labelAttempt({ outcome: 'merged', index: 1.2 }, { goodMax: 1.5 }),
    ).toBe('good');
  });
});

describe('rateAttempts', () => {
  it('attaches expected cost, index, level and label to each attempt', () => {
    const base = many(10, 2);
    const rated = rateAttempts(
      [
        att('cheap', 1),
        att('dear', 4),
        att('bad', 1, 3, 'abandoned'),
        att('rare', 1, 5),
      ],
      () => [{ name: 'repo', attempts: base }],
    );
    expect(rated.map((r) => [r.attempt.id, r.index, r.level, r.label])).toEqual(
      [
        ['cheap', 0.5, 'repo', 'good'],
        ['dear', 2, 'repo', 'costly'],
        ['bad', 0.5, 'repo', 'failed'],
        ['rare', null, null, 'costly'],
      ],
    );
    expect(rated[0]!.expected).toBe(2);
  });
});
