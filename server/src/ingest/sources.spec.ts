import type { IngestEvent } from './ingest.schemas.js';
import { parseEvent } from './sources.js';

const readAt = '2026-12-13T01:33:35.912606Z';

function event(over: Partial<IngestEvent>): IngestEvent {
  return {
    seq: 1,
    agent: 'claude',
    kind: 'hook',
    sessionId: 's1',
    readAt,
    payload: {},
    ...over,
  };
}

function ok(e: IngestEvent) {
  const r = parseEvent(e);
  if (!r.ok) throw new Error(r.issues.join('; '));
  return r.value;
}

function issues(e: IngestEvent) {
  const r = parseEvent(e);
  if (r.ok) throw new Error('expected a rejection');
  return r.issues;
}

describe('claude.hook', () => {
  it('takes type, turn, call and subagent from the payload; captured_at is when Criteria read it', () => {
    const v = ok(
      event({
        payload: {
          session_id: 's1',
          hook_event_name: 'PostToolUse',
          prompt_id: 'p1',
          tool_use_id: 'toolu_1',
          agent_id: 'a1',
          tool_response: { agentId: 'a2' },
        },
      }),
    );
    expect(v).toEqual({
      source: 'claude.hook',
      version: 1,
      type: 'PostToolUse',
      subagentId: 'a1',
      turnId: 'p1',
      callId: 'toolu_1',
      capturedAt: new Date(readAt),
    });
  });

  it('rejects a payload without hook_event_name', () => {
    expect(issues(event({ payload: { session_id: 's1' } }))).toEqual([
      expect.stringContaining('payload.hook_event_name'),
    ]);
  });

  it("rejects a payload whose session isn't the envelope's", () => {
    expect(
      issues(
        event({ payload: { session_id: 'other', hook_event_name: 'Stop' } }),
      ),
    ).toEqual([
      expect.stringContaining("doesn't match the envelope's sessionId"),
    ]);
  });

  it("rejects a subagent id that contradicts the envelope's", () => {
    expect(
      issues(
        event({
          subagentId: 'a1',
          payload: {
            session_id: 's1',
            hook_event_name: 'Stop',
            agent_id: 'a9',
          },
        }),
      ),
    ).toEqual([expect.stringContaining("envelope's subagentId")]);
  });
});

describe('claude.transcript', () => {
  it("reads an assistant line's tool call and uses the turn hint, since assistant lines have no promptId", () => {
    const v = ok(
      event({
        kind: 'transcript',
        subagentId: 'a1',
        turnId: 'p1',
        payload: {
          type: 'assistant',
          uuid: 'u1',
          timestamp: '2026-12-13T01:33:36.000Z',
          isSidechain: true,
          agentId: 'a1',
          message: {
            content: [
              { type: 'tool_use', id: 'toolu_2', name: 'Read', input: {} },
            ],
          },
        },
      }),
    );
    expect(v).toMatchObject({
      source: 'claude.transcript',
      type: 'assistant',
      subagentId: 'a1',
      turnId: 'p1',
      callId: 'toolu_2',
      capturedAt: new Date('2026-12-13T01:33:36.000Z'),
    });
  });

  it("prefers the line's own promptId, and reads a tool result's call", () => {
    const v = ok(
      event({
        kind: 'transcript',
        turnId: 'stale',
        payload: {
          type: 'user',
          promptId: 'p2',
          timestamp: '2026-12-13T01:33:37.000Z',
          message: {
            content: [
              { type: 'tool_result', tool_use_id: 'toolu_2', content: 'ok' },
            ],
          },
        },
      }),
    );
    expect(v).toMatchObject({ turnId: 'p2', callId: 'toolu_2' });
  });

  it('falls back to readAt for lines without a timestamp', () => {
    const v = ok(
      event({
        kind: 'transcript',
        payload: { type: 'last-prompt', lastPrompt: 'x' },
      }),
    );
    expect(v.capturedAt).toEqual(new Date(readAt));
    expect(v.callId).toBeNull();
  });

  it("rejects a line that isn't an object with a type", () => {
    expect(
      issues(event({ kind: 'transcript', payload: 'not json' })),
    ).not.toHaveLength(0);
    expect(
      issues(event({ kind: 'transcript', payload: { uuid: 'u' } })),
    ).toEqual([expect.stringContaining('payload.type')]);
  });

  it('rejects a timestamp that is not a date-time', () => {
    expect(
      issues(
        event({
          kind: 'transcript',
          payload: { type: 'user', timestamp: 'yesterday' },
        }),
      ),
    ).toEqual([expect.stringContaining('payload.timestamp')]);
  });
});

describe('codex', () => {
  it('reads a hook', () => {
    const v = ok(
      event({
        agent: 'codex',
        payload: {
          session_id: 's1',
          hook_event_name: 'PreToolUse',
          turn_id: 't1',
          tool_use_id: 'c1',
        },
      }),
    );
    expect(v).toMatchObject({
      source: 'codex.hook',
      type: 'PreToolUse',
      turnId: 't1',
      callId: 'c1',
    });
  });

  it('reads a rollout line', () => {
    const v = ok(
      event({
        agent: 'codex',
        kind: 'transcript',
        payload: {
          timestamp: '2026-12-13T01:00:00.000Z',
          type: 'response_item',
          payload: { type: 'function_call', call_id: 'c2' },
        },
      }),
    );
    expect(v).toMatchObject({
      source: 'codex.rollout',
      type: 'response_item',
      callId: 'c2',
    });
  });

  it('accepts only valid native USD totals for the same Codex thread', () => {
    const usage = (payload: IngestEvent['payload']) =>
      event({ agent: 'codex', kind: 'usage', payload });
    expect(
      ok(usage({ threadId: 's1', nativeUsageUsdMicros: 0 })),
    ).toMatchObject({
      source: 'codex.usage',
      type: 'cost-state',
      capturedAt: new Date(readAt),
      turnId: null,
    });
    for (const value of [-1, 0.5, null, '42', Number.MAX_SAFE_INTEGER + 1])
      expect(
        issues(usage({ threadId: 's1', nativeUsageUsdMicros: value })),
      ).toEqual([expect.stringContaining('payload.nativeUsageUsdMicros')]);
    expect(issues(usage({ threadId: 's2', nativeUsageUsdMicros: 10 }))).toEqual(
      [expect.stringContaining('threadId')],
    );
    expect(
      issues(usage({ threadId: 's1', estimatedUsageUsdMicros: 10 })),
    ).toEqual([expect.stringContaining('nativeUsageUsdMicros')]);
  });

  it("reads Criteria's turn records: a prompt, then its answer", () => {
    const base = {
      event_id: 'e1',
      harness: 'codex',
      session_id: 's1',
      submission_id: 't1',
      received_at: '2026-12-13T01:00:00Z',
    };
    expect(
      ok(
        event({ agent: 'codex', kind: 'turn', payload: { ...base, hook: {} } }),
      ),
    ).toMatchObject({
      source: 'codex.turn',
      type: 'prompt-submitted',
      turnId: 't1',
    });
    expect(
      ok(
        event({
          agent: 'codex',
          kind: 'turn',
          payload: { ...base, event_id: 'e2', parent_id: 'e1', answer: 'hi' },
        }),
      ),
    ).toMatchObject({ type: 'prompt-answer' });
  });
});

it('rejects a kind the agent has no source for', () => {
  expect(issues(event({ kind: 'turn', payload: {} }))).toEqual([
    `kind "turn" isn't a source for agent "claude"`,
  ]);
});
