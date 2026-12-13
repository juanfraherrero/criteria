import {
  address,
  featureUrl,
  impactUrl,
  insightsUrl,
  route,
  runUrl,
} from './routes.js';
import { positions } from './feature-map.js';
import { fromViewer } from './live.js';
import { traceTurns } from '../src/viewer/graph.js';
import type { EventView } from '../src/viewer/viewer.service.js';
import { relatedFeatures, forFeature, sameTurn } from './model.js';
import { workspaceSearch } from './search.js';

describe('Criteria workspace', () => {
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
        injected: false,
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
    expect(ws.traces.filter((t) => t.id === 'old')).toHaveLength(2);
  });

  afterEach(() => vi.unstubAllGlobals());
  it('keeps deep links and data requests under the active mount', () => {
    for (const mount of ['/ui', '/criteria']) {
      vi.stubGlobal('location', { pathname: mount });
      expect(route()).toBe('impact');
      expect(impactUrl()).toBe(mount + '/impact');
      expect(impactUrl('org')).toBe(mount + '/impact?org=org');
      expect(insightsUrl('impact', 'org/one')).toBe(
        mount + '/insights/impact?repo=org%2Fone',
      );
      vi.stubGlobal('location', { pathname: mount + '/' });
      expect(route()).toBe('impact');
      vi.stubGlobal('location', {
        pathname: mount + '/features/org~one~pr-7/replays',
      });
      expect(route()).toBe('features/org~one~pr-7/replays');
      expect(featureUrl('org~one~pr-7')).toBe(mount + '/features/org~one~pr-7');
      expect(insightsUrl('attempts', 'org/one')).toBe(
        mount + '/insights/attempts?repo=org%2Fone',
      );
      expect(address('api/repos')).toBe(mount + '/api/repos');
      expect(runUrl(session)).toBe(mount + '/traces/old/turns');
      expect(runUrl(session, 'conversation')).toBe(
        mount + '/traces/old/conversation',
      );
      expect(runUrl(session, 'events')).toBe(mount + '/traces/old/events');
    }
  });

  it('fits the feature circles without overlap in wide and narrow maps', () => {
    for (const [width, height] of [
      [930, 550],
      [284, 332],
    ]) {
      const points = positions(
        [18, 12, 10, 5, 4, 1, 1, 1, 1, 0],
        width,
        height,
      );
      for (const [i, p] of points.entries()) {
        expect(p.z).toBeGreaterThan(0);
        expect(
          Math.min(p.x, p.y, width - p.x, height - p.y),
        ).toBeGreaterThanOrEqual(p.z);
        for (const q of points.slice(i + 1))
          expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeGreaterThan(p.z + q.z);
      }
    }
  });

  it('keeps earlier exchanges stable when a reply or a later turn arrives', () => {
    function message(seq: number, role: 'user' | 'assistant'): EventView {
      return {
        seq,
        role,
        installationId: 'test',
        turnId: null,
        subagentId: null,
        callId: null,
        capturedAt: new Date(seq).toISOString(),
        source: 'claude.transcript',
        type: role,
        conversation: true,
        text: 'Message ' + seq,
      };
    }
    const events = [
      message(1, 'user'),
      message(2, 'assistant'),
      message(3, 'user'),
    ];
    const before = traceTurns(events, events);
    events.push(message(4, 'assistant'), message(5, 'user'));
    const after = traceTurns(events, events);
    expect(after.map((t) => [t.prompt?.seq, t.response?.seq])).toEqual([
      [1, 2],
      [3, 4],
      [5, undefined],
    ]);
    expect(sameTurn(before[0], after[0])).toBe(true);
    expect(sameTurn(before[1], after[1])).toBe(false);
    expect(
      sameTurn(before[0], { ...before[0], advice: 'Run the tests.' }),
    ).toBe(false);
    const tool = {
      ...message(6, 'assistant'),
      role: 'tool' as const,
      conversation: false,
    };
    expect(sameTurn(after[2], { ...after[2], steps: [tool] })).toBe(false);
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
