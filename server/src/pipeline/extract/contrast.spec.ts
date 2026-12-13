import {
  aggregate,
  pairs,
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
    expect(out).toEqual([
      {
        key: 'run make check',
        text: 'run make check',
        kind: 'context',
        pairs: 3,
        direction: 'good',
        meanGap: 3,
      },
    ]);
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
