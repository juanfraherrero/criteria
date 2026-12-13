import type { SessionView } from './viewer.service.js';

// Embedded in the viewer. Search only the sessions already returned by the API.
export function searchSessions<
  T extends Pick<
    SessionView,
    'agent' | 'externalId' | 'id' | 'host' | 'firstPrompt'
  >,
>(sessions: T[], input: string): T[] {
  const query = input.trim().toLowerCase();
  if (!query) return sessions;
  return sessions.filter((s) =>
    [
      s.firstPrompt,
      s.host,
      s.externalId,
      s.id,
      s.agent === 'claude' ? 'Claude Code' : s.agent,
    ].some((value) => value?.toLowerCase().includes(query)),
  );
}
