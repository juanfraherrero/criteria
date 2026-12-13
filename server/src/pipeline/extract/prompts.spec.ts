import {
  FRICTION_SYSTEM,
  PAIR_SYSTEM,
  frictionCheckSchema,
  frictionPrompt,
  pairAnalysisSchema,
  pairPrompt,
} from './prompts.js';

describe('extract prompts', () => {
  it('parses a valid friction answer and rejects a bad source', () => {
    const ok = {
      facts: [
        {
          signal: 0,
          fact: 'tests run with make check',
          source: 'developer',
          knowableAtStart: true,
          key: 'run make check',
        },
      ],
    };
    expect(frictionCheckSchema.parse(ok)).toEqual(ok);
    expect(() =>
      frictionCheckSchema.parse({
        facts: [{ ...ok.facts[0], source: 'harness' }],
      }),
    ).toThrow();
  });

  it('parses a valid pair analysis and rejects an unknown kind', () => {
    const d = {
      key: 'ran make check',
      text: 'ran make check before finishing',
      kind: 'verification',
      presentIn: 'good',
    };
    expect(pairAnalysisSchema.parse({ differences: [d] }).differences).toEqual([
      d,
    ]);
    expect(() =>
      pairAnalysisSchema.parse({ differences: [{ ...d, kind: 'luck' }] }),
    ).toThrow();
  });

  it('tells both LLM steps to give facts only, no final-diff code, and chance when unclear', () => {
    for (const system of [FRICTION_SYSTEM, PAIR_SYSTEM]) {
      expect(system).toMatch(/Facts only/);
      expect(system).toMatch(/code from the final diff/);
    }
    expect(PAIR_SYSTEM).toMatch(/no clear difference exists, answer .*chance/);
    expect(FRICTION_SYSTEM).toMatch(/not facts/);
  });

  it('renders signals with their index, share and context', () => {
    const text = frictionPrompt([
      {
        signal: {
          kind: 'dev_correction',
          turn: 1,
          step: 0,
          detail: 'use v2',
          costShare: 0.5,
        },
        context: 'developer: use v2',
      },
    ]);
    expect(text).toContain('signal 0: dev_correction');
    expect(text).toContain('50%');
    expect(text).toContain('developer: use v2');
  });

  it('puts both digests and their metrics in the pair prompt', () => {
    const text = pairPrompt('GOOD DIGEST', 'BAD DIGEST', {
      good: { toolCalls: 10, cost: null },
      bad: { toolCalls: 40 },
    });
    expect(text).toContain('toolCalls 10 · cost ?');
    expect(text).toContain('toolCalls 40');
    expect(text.indexOf('GOOD DIGEST')).toBeLessThan(
      text.indexOf('BAD DIGEST'),
    );
  });
});
