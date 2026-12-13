import { attemptViews } from './attempts.js';

// The orchestrator's session reported $9 in total; each subagent's attempt
// must show only its own tokens' estimate, never the session's total.
describe('attemptViews', () => {
  const msg = (id: string, subagent: string | null) => ({
    session_id: 's1',
    subagent_id: subagent,
    source: 'claude.transcript',
    type: 'assistant',
    reading: {
      message: {
        id,
        model: 'claude-haiku-5-5',
        usage: { input_tokens: 1000, output_tokens: 1000 },
      },
    },
  });
  const measurements = [
    msg('m0', null),
    msg('m1', 'a1'),
    msg('m2', 'a2'),
    {
      session_id: 's1',
      subagent_id: null,
      source: 'claude.transcript',
      type: 'cost-state',
      reading: { totalCostUSD: 9 },
    },
  ];
  const row = (branch: string, subagentId: string | null) => ({
    id: branch,
    branch,
    outcome: 'merged',
    metrics: {},
    sessions: [
      {
        id: 's1',
        agent: 'claude',
        externalId: 'x',
        startedAt: '2026-12-13T10:00:00Z',
        subagentId,
      },
    ],
  });

  it("costs a subagent's attempt from its own tokens and the whole session from its report", () => {
    const [a1, a2, whole] = attemptViews(
      [
        row('feat/issue-1', 'a1'),
        row('feat/issue-2', 'a2'),
        row('feat/x', null),
      ],
      measurements,
    );
    expect([a1.metrics.costUsd, a1.metrics.costSource]).toEqual([
      0.0006,
      'estimated',
    ]);
    expect(a1.metrics.tokens.total).toBe(2000);
    expect(a2.metrics.costUsd).toBe(0.0006);
    expect([whole.metrics.costUsd, whole.metrics.costSource]).toEqual([
      9,
      'reported',
    ]);
  });
});
