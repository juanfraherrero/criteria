import { matchingFeatures } from './model.js';
import { fromViewer, workspaceLoader } from './live.js';
import type { SessionView } from '../src/viewer/viewer.service.js';

describe('live workspace', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads features and sessions on demand, shares the request and retries errors', async () => {
    vi.stubGlobal('location', { pathname: '/ui/impact' });
    const fetch = vi.fn(async () => Response.json([]));
    vi.stubGlobal('fetch', fetch);
    const load = workspaceLoader(['org/one', 'org/two']);
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRejectedValueOnce(new Error('offline'));
    await expect(load()).rejects.toThrow('offline');
    fetch.mockClear();
    const [first, second] = await Promise.all([load(), load()]);
    expect(second).toBe(first);
    expect(await load()).toBe(first);
    expect(first.repos).toEqual(['org/one', 'org/two']);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('finds a board card by its visible PR number, title or feature code', () => {
    const ws = fromViewer(
      [
        {
          repo: 'org/repo',
          attempts: [
            {
              id: 'a',
              branch: 'work',
              outcome: 'merged',
              pr: { number: 42, title: 'Session search', state: 'merged' },
              intent: null,
              metrics: null,
              sessions: [],
            },
          ],
        },
      ],
      [],
    );
    for (const query of ['#42', ' Search ', 'org~repo~pr-42']) {
      expect(matchingFeatures(ws.features, query)).toEqual(ws.features);
    }
    expect(matchingFeatures(ws.features, '#99')).toEqual([]);
  });

  it('groups PR attempts, keeps unlinked sessions separate and uses recorded ownership', () => {
    const session: SessionView = {
      id: 'session-1',
      externalId: 'external',
      agent: 'codex',
      startedAt: '2026-12-13',
      parentSessionId: null,
      host: 'laptop',
      osUser: 'sam',
      events: 12,
      subagents: 0,
      lastAt: null,
      firstPrompt: 'One task',
      injected: false,
    };
    const attempt = {
      id: 'a',
      branch: 'work',
      outcome: 'merged',
      pr: { number: 3, title: 'Feature', state: 'merged' },
      intent: null,
      metrics: {
        tokens: { total: 42 },
        costUsd: 0.25,
        toolCalls: 1,
        model: 'm',
      },
      sessions: [session],
    };
    const ws = fromViewer(
      [
        {
          repo: 'org/repo',
          attempts: [
            attempt,
            { ...attempt, id: 'b', metrics: null, sessions: [] },
          ],
        },
      ],
      [session, { ...session, id: 'session-2' }],
    );
    expect(ws.features).toHaveLength(2);
    expect(ws.features[0]).toMatchObject({
      title: 'Feature',
      stage: 'Done',
      recorded: { tokens: null, costUsd: null, models: ['m'] },
    });
    expect(ws.traces.map((r) => r.featureCode)).toEqual([
      'org~repo~pr-3',
      'unlinked',
    ]);
    const actor = ws.agents[ws.traces[0].credits[0].agent];
    expect(ws.developers[actor.owner].name).toBe('sam');
    expect(ws.traces[0].events).toEqual([]);
    const known = fromViewer(
      [{ repo: 'org/repo', attempts: [attempt] }],
      [session],
    );
    expect(known.features[0].recorded).toMatchObject({
      tokens: 42,
      costUsd: 0.25,
      toolCalls: 1,
    });
  });
});
