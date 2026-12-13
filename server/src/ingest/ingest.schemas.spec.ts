import { ingestBatchSchema } from './ingest.schemas.js';

const installation = {
  id: '11111111-1111-4111-8111-111111111111',
  host: 'laptop',
  osUser: 'dev',
  thoughtVersion: '0.1.0',
};
const event = {
  seq: 1,
  agent: 'claude',
  kind: 'hook',
  sessionId: 's1',
  readAt: '2026-12-13T01:33:35.912606Z',
  payload: { hook_event_name: 'Stop', session_id: 's1' },
};

describe('ingestBatchSchema', () => {
  it('accepts a well-formed batch', () => {
    expect(
      ingestBatchSchema.safeParse({ installation, events: [event] }).success,
    ).toBe(true);
  });

  it('accepts where the session stood in git, any part of it', () => {
    for (const git of [
      { repo: 'acme/shop', branch: 'feat/x', commit: 'a'.repeat(40) },
      { branch: 'HEAD' },
    ]) {
      expect(
        ingestBatchSchema.safeParse({
          installation,
          events: [{ ...event, git }],
        }).success,
      ).toBe(true);
    }
  });

  it('accepts the eval marker of a replayed session', () => {
    for (const side of ['with', 'without']) {
      expect(
        ingestBatchSchema.safeParse({
          installation,
          events: [{ ...event, eval: { of: 'o'.repeat(200), side } }],
        }).success,
      ).toBe(true);
    }
  });

  it.each([
    [
      'an eval marker with a side that is neither with nor without',
      { installation, events: [{ ...event, eval: { of: 'a', side: 'both' } }] },
    ],
    [
      'an eval marker with an id over 200 characters',
      {
        installation,
        events: [{ ...event, eval: { of: 'a'.repeat(201), side: 'with' } }],
      },
    ],
    [
      'an eval marker with an unknown field',
      {
        installation,
        events: [{ ...event, eval: { of: 'a', side: 'with', x: 1 } }],
      },
    ],
    [
      'an eval marker without its side',
      { installation, events: [{ ...event, eval: { of: 'a' } }] },
    ],
  ])('rejects %s', (_, batch) => {
    expect(ingestBatchSchema.safeParse(batch).success).toBe(false);
  });

  it.each([
    [
      'an unknown git field',
      { installation, events: [{ ...event, git: { remote: 'x' } }] },
    ],
    [
      'a commit longer than 64 characters',
      { installation, events: [{ ...event, git: { commit: 'a'.repeat(65) } }] },
    ],
    [
      'an unknown envelope field',
      { installation, events: [{ ...event, extra: 1 }] },
    ],
    [
      'an unknown agent',
      { installation, events: [{ ...event, agent: 'gemini' }] },
    ],
    ['a negative seq', { installation, events: [{ ...event, seq: -1 }] }],
    ['a non-integer seq', { installation, events: [{ ...event, seq: 1.5 }] }],
    [
      'a readAt that is not a date-time',
      { installation, events: [{ ...event, readAt: 'now' }] },
    ],
    [
      'an installation id that is not a uuid',
      { installation: { ...installation, id: 'x' }, events: [event] },
    ],
    ['no events', { installation, events: [] }],
    [
      'more than 500 events',
      {
        installation,
        events: Array.from({ length: 501 }, (_, i) => ({ ...event, seq: i })),
      },
    ],
    ['a repeated seq', { installation, events: [event, event] }],
    [
      'a payload that is not JSON',
      { installation, events: [{ ...event, payload: () => 1 }] },
    ],
  ])('rejects %s', (_, batch) => {
    expect(ingestBatchSchema.safeParse(batch).success).toBe(false);
  });
});
