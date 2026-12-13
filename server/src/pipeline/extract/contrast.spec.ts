import {
  aggregate,
  aggregateBySimilarity,
  pairs,
  taskKeyOf,
  selectPairs,
  type Difference,
  type PairResult,
  type RatedAttempt,
} from './contrast.js';

const a = (
  id: string,
  label: RatedAttempt['label'],
  o: Partial<RatedAttempt> = {},
): RatedAttempt => ({
  id,
  featureId: null,
  label,
  index: null,
  complexity: 1,
  ...o,
});

describe('pairs', () => {
  it('pairs every good winner with every costly or failed loser of the same feature, first', () => {
    const out = pairs([
      a('t-good', 'good', { vector: [1, 0] }),
      a('t-bad', 'costly', { vector: [1, 0.1] }),
      a('g1', 'good', { featureId: 'f' }),
      a('c1', 'costly', { featureId: 'f' }),
      a('x1', 'failed', { featureId: 'f' }),
    ]);
    expect(out.map((p) => [p.good.id, p.bad.id, p.reason])).toEqual([
      ['g1', 'c1', 'same_feature'],
      ['g1', 'x1', 'same_feature'],
      ['t-good', 't-bad', 'twin'],
    ]);
  });

  it('does not pair good attempts of different features, or two goods', () => {
    expect(
      pairs([
        a('g', 'good', { featureId: 'f' }),
        a('c', 'costly', { featureId: 'other' }),
        a('g2', 'good', { featureId: 'f' }),
      ]),
    ).toEqual([]);
  });

  it('matches twins by closest similarity among attempts of equal complexity', () => {
    const out = pairs([
      a('g', 'good', { vector: [1, 0], complexity: 2 }),
      a('far', 'costly', { vector: [0, 1], complexity: 2 }),
      a('near', 'failed', { vector: [1, 0.2], complexity: 2 }),
      a('other-size', 'costly', { vector: [1, 0], complexity: 3 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ reason: 'twin' });
    expect(out[0].bad.id).toBe('near');
  });

  it('uses a custom similarity and never reuses a loser', () => {
    const out = pairs([a('g1', 'good'), a('g2', 'good'), a('b', 'costly')], {
      similarity: () => 1,
    });
    expect(out.map((p) => p.good.id)).toEqual(['g1']);
  });

  it('skips twins when there are no vectors and no similarity', () => {
    expect(pairs([a('g', 'good'), a('b', 'costly')])).toEqual([]);
  });
});

describe('aggregate', () => {
  const pair = {
    good: a('g', 'good'),
    bad: a('b', 'costly'),
    reason: 'twin' as const,
  };
  const diff = (
    key: string,
    presentIn: 'good' | 'bad' = 'good',
    kind: Difference['kind'] = 'context',
  ): Difference => ({ key, text: key, kind, presentIn });
  const result = (gap: number, ...differences: Difference[]): PairResult => ({
    pair,
    gap,
    differences,
  });

  it('keeps differences seen in at least minPairs pairs, with their mean gap', () => {
    const out = aggregate([
      result(2, diff('run make check')),
      result(4, diff('Run make check!')),
      result(3, diff('run make check'), diff('rare')),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: 'run make check',
      text: 'run make check',
      kind: 'context',
      pairs: 3,
      direction: 'good',
      meanGap: 3,
    });
    expect(
      aggregate([result(1, diff('x')), result(1, diff('x'))], { minPairs: 2 }),
    ).toHaveLength(1);
  });

  it('drops a difference that shows up on both sides', () => {
    const out = aggregate([
      result(1, diff('x', 'good')),
      result(1, diff('x', 'good')),
      result(1, diff('x', 'bad')),
    ]);
    expect(out).toEqual([]);
  });

  it('reports the side that has it and counts a pair once per key', () => {
    const out = aggregate([
      result(1, diff('x', 'bad', 'decision'), diff('x', 'bad', 'decision')),
      result(1, diff('x', 'bad', 'decision')),
      result(1, diff('x', 'bad', 'decision')),
    ]);
    expect(out[0]).toMatchObject({ direction: 'bad', pairs: 3 });
  });

  it('excludes chance differences however often they repeat', () => {
    const r = result(5, diff('luck', 'good', 'chance'));
    expect(aggregate([r, r, r, r])).toEqual([]);
  });

  it('sorts by pairs times mean gap', () => {
    const out = aggregate([
      result(1, diff('wide'), diff('narrow')),
      result(1, diff('wide'), diff('narrow')),
      result(1, diff('wide'), diff('narrow')),
      result(1, diff('narrow')),
    ]);
    expect(out.map((x) => x.key)).toEqual(['narrow', 'wide']);
  });
});

describe('same-feature pairs without a cost', () => {
  it('a merged attempt with no index beats the closed ones of its feature', () => {
    const out = pairs([
      a('w', 'costly', { featureId: 'f', merged: true, index: null }),
      a('l1', 'failed', { featureId: 'f' }),
      a('l2', 'failed', { featureId: 'f' }),
    ]);
    expect(out.map((p) => [p.good.id, p.bad.id, p.reason])).toEqual([
      ['w', 'l1', 'same_feature'],
      ['w', 'l2', 'same_feature'],
    ]);
  });

  it('is not a twin: twins still need an index, and an unrated winner is never a loser', () => {
    const out = pairs([
      a('w', 'costly', { merged: true, index: null, vector: [1, 0] }),
      a('g', 'good', { index: 0.5, vector: [1, 0] }),
      a('u', 'costly', { merged: true, index: null, vector: [1, 0] }),
    ]);
    expect(out).toEqual([]);
  });
});

describe('selectPairs', () => {
  const pair = (feature: string, n: number) => ({
    good: a(`${feature}-g`, 'good', { featureId: feature }),
    bad: a(`${feature}-b${n}`, 'failed', { featureId: feature }),
    reason: 'same_feature' as const,
  });

  it('spreads the cap across features round-robin', () => {
    const all = [
      ...[1, 2, 3, 4, 5].map((n) => pair('A', n)),
      ...[1, 2].map((n) => pair('B', n)),
      pair('C', 1),
    ];
    const out = selectPairs(all, 4);
    expect(out.map((p) => p.bad.id)).toEqual(['A-b1', 'B-b1', 'C-b1', 'A-b2']);
  });

  it('takes twins only after the same-feature pairs', () => {
    const twin = {
      good: a('tg', 'good'),
      bad: a('tb', 'costly'),
      reason: 'twin' as const,
    };
    expect(selectPairs([twin, pair('A', 1)], 2).map((p) => p.reason)).toEqual([
      'same_feature',
      'twin',
    ]);
    expect(selectPairs([twin, pair('A', 1)], 1)).toHaveLength(1);
  });
});

describe('aggregateBySimilarity', () => {
  const vecs: Record<string, number[]> = {
    'tests live in spec/': [1, 0, 0],
    'the suite is under spec/': [0.95, 0.1, 0],
    'use the staging db': [0, 1, 0],
  };
  const vectorOf = (d: Difference) => vecs[d.text];
  const d = (key: string, text: string): Difference => ({
    key,
    text,
    kind: 'context',
    presentIn: 'good',
  });
  const r = (...differences: Difference[]): PairResult => ({
    pair: {} as PairResult['pair'],
    gap: 1,
    differences,
  });

  it('counts differently-keyed differences with the same meaning as one', () => {
    const results = [
      r(d('tests-location', 'tests live in spec/')),
      r(d('spec-dir', 'the suite is under spec/')),
      r(d('where tests are', 'tests live in spec/')),
      r(d('staging', 'use the staging db')),
    ];
    expect(aggregate(results)).toEqual([]);
    const { insights, clusters } = aggregateBySimilarity(results, vectorOf);
    expect(clusters).toBe(2);
    expect(insights).toHaveLength(1);
    expect(insights[0]).toMatchObject({ pairs: 3, text: 'tests live in spec/' });
  });

  it('keeps unrelated differences apart', () => {
    const results = [
      r(d('a', 'tests live in spec/')),
      r(d('b', 'use the staging db')),
      r(d('c', 'tests live in spec/'), d('d', 'use the staging db')),
    ];
    expect(
      aggregateBySimilarity(results, vectorOf, { minPairs: 3 }).insights,
    ).toEqual([]);
  });
});

describe('task key', () => {
  it('is the first closed issue, else the pull request', () => {
    expect(taskKeyOf({ closes: [7, 9], prNumber: 3 })).toBe('issue:7');
    expect(taskKeyOf({ closes: [], prNumber: 3 })).toBe('pr:3');
    expect(taskKeyOf({ closes: [], prNumber: null })).toBeNull();
  });

  it('pairs attempts of different pull requests that close the same issue', () => {
    const out = pairs([
      a('g', 'good', { featureId: 'f1', taskKey: 'issue:7' }),
      a('c', 'costly', { featureId: 'f2', taskKey: 'issue:7' }),
      a('x', 'failed', { featureId: 'f3', taskKey: 'issue:8' }),
    ]);
    expect(out.map((p) => [p.good.id, p.bad.id, p.reason])).toEqual([
      ['g', 'c', 'same_feature'],
    ]);
  });

  it('without a task key, different features do not pair', () => {
    expect(
      pairs([
        a('g', 'good', { featureId: 'f1' }),
        a('c', 'costly', { featureId: 'f2' }),
      ]),
    ).toEqual([]);
  });
});
