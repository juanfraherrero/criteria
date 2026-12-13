import { conversationEvents } from './conversation.js';
import { traceTurns } from './graph.js';
import type { EventView } from './viewer.service.js';

describe('traceTurns', () => {
  it('pairs repeated prompts by turn and keeps activity out of the response', () => {
    function event(
      seq: number,
      role: EventView['role'],
      turnId: string | null,
      extra: Partial<EventView> = {},
    ): EventView {
      return {
        installationId: 'host',
        seq,
        role,
        turnId,
        capturedAt: new Date(seq).toISOString(),
        callId: null,
        subagentId: null,
        source: 'codex.hook',
        type: role === 'user' ? 'UserPromptSubmit' : 'Stop',
        conversation: true,
        text: role === 'user' ? 'Again' : 'Message',
        ...extra,
      };
    }
    const events = [
      event(1, 'user', 'a'),
      event(2, 'user', null, {
        source: 'codex.rollout',
        type: 'response_item',
      }),
      event(3, 'assistant', 'a', { interim: true }),
      event(4, 'user', 'b'),
      event(5, 'assistant', 'a'),
      event(6, 'assistant', 'b', { subagentId: 'child' }),
      event(7, 'tool', null),
    ];
    const turns = traceTurns(events, conversationEvents(events));
    expect(
      turns.map((t) => [
        t.prompt?.seq,
        t.response?.seq,
        t.steps.map((e) => e.seq),
      ]),
    ).toEqual([
      [1, 5, [3]],
      [4, undefined, [6, 7]],
    ]);
  });
});
