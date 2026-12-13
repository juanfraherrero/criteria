import { searchSessions } from './search.js';

describe('session search', () => {
  it('matches prompt, host, agent and either ID without changing recency order', () => {
    const first = {
      agent: 'codex',
      firstPrompt: null,
      id: 'latest',
      externalId: 'turn-27',
      host: 'studio',
    };
    const second = {
      agent: 'claude',
      firstPrompt: 'Review the timeline',
      id: 'older',
      externalId: 'turn-14',
      host: null,
    };
    const sessions = [first, second];
    expect(searchSessions(sessions, '  ')).toEqual(sessions);
    expect(searchSessions(sessions, '  Code ')).toEqual(sessions);
    for (const query of ['STUDIO', 'latest', '27'])
      expect(searchSessions(sessions, query)).toEqual([first]);
    for (const query of ['timeline', 'Claude Code'])
      expect(searchSessions(sessions, query)).toEqual([second]);
    expect(searchSessions(sessions, 'missing')).toEqual([]);
  });
});
