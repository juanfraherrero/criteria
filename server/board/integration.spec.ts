import { fromViewer } from './live.js';
import { relatedFeatures, forFeature, runUrl } from './model.js';
import { workspaceSearch } from './search.js';

describe('Thought workspace', () => {
  const session = {
    id: 'old',
    externalId: 'external-archived',
    startedAt: '2026-12-13',
    agent: 'claude',
  };
  const attempt = {
    id: 'a',
    branch: 'fix/retry',
    outcome: 'merged',
    pr: { number: 7, title: 'Retry requests', state: 'merged' },
    intent: null,
    metrics: null,
    sessions: [session],
  };
  const ws = fromViewer(
    [
      {
        repo: 'org/one',
        attempts: [attempt, { ...attempt, id: 'b', branch: 'fix/second' }],
      },
      { repo: 'org/two', attempts: [{ ...attempt, id: 'c' }] },
    ],
    [
      {
        ...session,
        id: 'new',
        externalId: 'other',
        firstPrompt: 'Check errors',
        host: 'studio',
        osUser: 'owner',
        events: 1,
        subagents: 0,
        parentSessionId: null,
        lastAt: null,
      },
    ],
  );

  it('links a shared trace once per feature and leaves unrelated traces unlinked', () => {
    expect(relatedFeatures(ws, 'old').map((f) => f.code)).toEqual([
      'org~one~pr-7',
      'org~two~pr-7',
    ]);
    expect(relatedFeatures(ws, 'new')).toEqual([]);
    expect(ws.traces.filter((t) => t.id === 'old').map(runUrl)).toEqual([
      '#/traces/old',
      '#/traces/old',
    ]);
  });

  it('finds branches and recent prompts and deduplicates archived traces', () => {
    expect(workspaceSearch(ws, 'FIX/second').features).toEqual([
      ws.features[0],
    ]);
    expect(workspaceSearch(ws, 'errors').sessions).toEqual(ws.recent);
    expect(workspaceSearch(ws, 'archived').sessions.map((s) => s.id)).toEqual([
      'old',
    ]);
  });

  it('requires branch evidence and includes both sides of a linked replay', () => {
    const insight = { evidence: [{ attempt: 'fix/second', detail: 'saved' }] };
    const insights = [
      insight,
      { evidence: [{ attempt: 'fix', detail: 'other' }] },
    ];
    const run = { experiment: 'one', task: '7', session };
    const pair = [run, { ...run, session: null }];
    const replays = [
      ...pair,
      { ...run, experiment: 'two', session: null },
      { ...run, task: '8', session: { id: 'another' } },
    ];
    expect(forFeature(ws.features[0], 'org/one', insights, replays)).toEqual({
      insights: [insight],
      replays: pair,
    });
    expect(forFeature(ws.features[0], 'org/two', insights, replays)).toEqual({
      insights: [],
      replays: [],
    });
  });
});
