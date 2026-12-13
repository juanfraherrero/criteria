import { attemptPrompt, synthesisPrompt } from './insights.prompts.js';

describe('insights prompts', () => {
  it('give the attempt step the pull request and the digest, or say there is none', () => {
    const withPr = attemptPrompt({
      branch: 'feat/x',
      outcome: 'merged',
      pr: { title: 'Export CSV', body: 'Refs #4', files: ['public/table.js'] },
      digest: 'developer: add export',
    });
    expect(withPr).toContain('Pull request: Export CSV');
    expect(withPr).toContain('Files changed: public/table.js');
    expect(withPr).toContain('developer: add export');
    expect(
      attemptPrompt({
        branch: 'feat/y',
        outcome: 'abandoned',
        pr: null,
        digest: '',
      }),
    ).toContain('No pull request.');
  });

  it('give the synthesis each attempt with its metrics, elements and late facts', () => {
    const text = synthesisPrompt('acme/shop', 'tests', [
      {
        branch: 'feat/9-ana',
        outcome: 'closed',
        metrics: {
          toolCalls: 6,
          failedToolCalls: 1,
          prompts: 1,
          tokens: 125000,
          costUsd: 0.19,
        },
        firstPrompt: 'Add tests for the users store.',
        analysis: {
          category: 'tests',
          intent: 'test the store',
          elements: [
            { element: 'objective', present: true, quote: 'Add tests' },
            { element: 'verification', present: false, quote: null },
          ],
          late: [
            {
              fact: 'tests run with make check',
              source: 'tool',
              where: 'turn 1, step 2',
              cost: 'medium',
            },
          ],
        },
      },
    ]);
    expect(text).toContain('category "tests", 1 attempts');
    expect(text).toContain('6 tool calls (1 failed)');
    expect(text).toContain(
      'elements present: objective; missing: verification',
    );
    expect(text).toContain(
      '[tool, medium] tests run with make check (turn 1, step 2)',
    );
  });
});
