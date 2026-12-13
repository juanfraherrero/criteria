import { conversationEvents } from './conversation.js';
import { summarize } from './summarize.js';

describe('conversationEvents', () => {
  it('shows each reply once for both agents and keeps Stop-only replies', () => {
    for (const agent of ['claude', 'codex']) {
      const event = (
        seq: number,
        source: string,
        type: string,
        data: object,
        turnId: string | null,
      ) => ({
        seq,
        source,
        type,
        turnId,
        subagentId: null,
        ...summarize(source, type, data),
      });
      const hook = agent + '.hook';
      const stop = event(
        2,
        hook,
        'Stop',
        { last_assistant_message: 'yes' },
        't1',
      );
      const transcript =
        agent === 'claude'
          ? event(
              3,
              'claude.transcript',
              'assistant',
              { message: { content: 'yes' } },
              null,
            )
          : event(
              3,
              'codex.rollout',
              'response_item',
              {
                payload: {
                  type: 'message',
                  role: 'assistant',
                  content: [{ type: 'output_text', text: 'yes' }],
                },
              },
              null,
            );
      const events = [
        event(1, hook, 'UserPromptSubmit', { prompt: 'Ready?' }, 't1'),
        stop,
        transcript,
      ];
      if (agent === 'codex')
        events.push(
          event(4, 'codex.turn', 'prompt-answer', { answer: 'yes' }, 't1'),
        );
      events.push({ ...stop, seq: 5, turnId: 't2' });
      const before = structuredClone(events);
      expect(conversationEvents(events).map((e) => e.seq)).toEqual([1, 2, 5]);
      expect(events).toEqual(before);
    }
  });

  it('keeps separate lanes, repeated messages and replies with identical previews', () => {
    const prefix = 'x'.repeat(450);
    const line = (seq: number, text: string) => ({
      seq,
      source: 'claude.transcript',
      type: 'assistant',
      turnId: 'turn',
      subagentId: null,
      ...summarize('claude.transcript', 'assistant', {
        message: { content: text },
      }),
    });
    const one = line(1, prefix + '1');
    const stop = { ...one, source: 'claude.hook', type: 'Stop', seq: 3 };
    const events = [
      one,
      line(2, prefix + '1'),
      stop,
      { ...stop, subagentId: 'child', seq: 4 },
      {
        ...stop,
        ...summarize('claude.hook', 'Stop', {
          last_assistant_message: prefix + '2',
        }),
        seq: 5,
      },
    ];
    expect(conversationEvents(events).map((e) => e.seq)).toEqual([1, 2, 4, 5]);
  });
});
