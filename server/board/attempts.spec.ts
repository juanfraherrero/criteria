import { attemptViews, categoryFor } from '../src/viewer/attempts.js';
import { coverage } from './attempts.js';

describe('Attempt data', () => {
  it('attributes categories to their evidence', () => {
    expect(categoryFor('tests', ['ux'], ['server.js'])).toEqual({
      category: 'tests',
      categorySource: 'Attempt analysis',
    });
    expect(categoryFor(null, ['data'], ['server.js'])).toEqual({
      category: 'data',
      categorySource: 'Linked insight',
    });
    expect(
      categoryFor(null, ['tests', 'data'], ['lib/main.js']).category,
    ).toBeNull();
    expect(categoryFor(null, [], ['public/index.html'])).toEqual({
      category: 'ux',
      categorySource: 'Inferred from PR files',
    });
    expect(
      categoryFor(null, [], ['test/server.test.js', 'server.js']).category,
    ).toBe('endpoint');
    expect(categoryFor(null, [], ['app.spec.ts']).category).toBe('tests');
  });

  it('measures shared traces once and keeps synthetic costs', () => {
    const rows = attemptViews(
      [
        { id: 'a', sessions: [{ id: 'x' }] },
        { id: 'b', sessions: [{ id: 'x' }, { id: 'y' }] },
      ],
      [
        {
          session_id: 'x',
          source: 'claude.transcript',
          type: 'assistant',
          reading: {
            message: {
              id: 'u',
              usage: { input_tokens: 10, output_tokens: 30 },
            },
          },
        },
        {
          session_id: 'x',
          source: 'claude.transcript',
          type: 'cost-state',
          reading: { totalCostUSD: 0.1 },
        },
        {
          session_id: 'y',
          source: 'claude.transcript',
          type: 'cost-state',
          reading: { synthetic: true, totalCostUSD: 100 },
        },
      ],
    );
    expect(rows[0].metrics.costUsd).toBe(0.1);
    expect(rows[1].metrics.costUsd).toBe(100.1);
    expect(coverage(rows)).toMatchObject({
      cost: { count: 2, value: 100.1 },
      tokens: { count: 1, value: 40 },
      samples: 1,
    });
  });
});
