import { summarize } from './summarize.js';

describe('summarize', () => {
  it('includes submitted prompts from both agents in conversation only', () => {
    const prompt = '<question>Which file changed?</question>';
    for (const source of ['claude.hook', 'codex.hook']) {
      expect(summarize(source, 'UserPromptSubmit', { prompt })).toEqual({
        role: 'user',
        text: prompt,
        conversation: true,
      });
      expect(summarize(source, 'UserPromptSubmit', {}).conversation).toBe(
        false,
      );
    }
  });

  it('shows assistant replies from stop hooks, Codex turns and rollout messages', () => {
    for (const reply of ['The answer is four.', '   ']) {
      const expected = {
        role: 'assistant',
        conversation: Boolean(reply.trim()),
      };
      const results = [
        ...['claude.hook', 'codex.hook'].map((source) =>
          summarize(source, 'Stop', { last_assistant_message: reply }),
        ),
        summarize('codex.turn', 'prompt-answer', { answer: reply }),
        summarize('codex.rollout', 'event_msg', {
          payload: { type: 'agent_message', message: reply },
        }),
      ];
      for (const result of results) {
        expect(result).toMatchObject(expected);
        if (expected.conversation) expect(result.text).toBe(reply);
      }
    }
  });

  it('reads Claude hooks: prompt, tool call, answer, subagent', () => {
    expect(
      summarize('claude.hook', 'UserPromptSubmit', { prompt: 'hola' }),
    ).toMatchObject({ role: 'user', text: 'hola' });
    expect(
      summarize('claude.hook', 'PreToolUse', {
        tool_name: 'Bash',
        tool_input: { command: 'ls -la' },
      }),
    ).toMatchObject({
      role: 'tool',
      text: 'Bash · ls -la',
    });
    expect(
      summarize('claude.hook', 'Stop', { last_assistant_message: 'listo' }),
    ).toMatchObject({ role: 'assistant', text: 'listo' });
    expect(
      summarize('claude.hook', 'SubagentStart', {
        agent_type: 'general-purpose',
      }),
    ).toMatchObject({
      role: 'subagent',
      conversation: true,
    });
  });

  it('reads Claude transcript lines: text, thinking, tool use and result, and hides meta lines', () => {
    const line = (type: string, content: unknown, extra = {}) => ({
      type,
      message: { content },
      ...extra,
    });
    expect(
      summarize('claude.transcript', 'user', line('user', 'sumá esto')),
    ).toMatchObject({ role: 'user', conversation: true });
    expect(
      summarize(
        'claude.transcript',
        'assistant',
        line('assistant', [{ type: 'thinking', thinking: 'pienso' }]),
      ),
    ).toMatchObject({
      role: 'reasoning',
    });
    expect(
      summarize(
        'claude.transcript',
        'assistant',
        line('assistant', [
          { type: 'tool_use', name: 'Read', input: { file_path: '/a.txt' } },
        ]),
      ),
    ).toMatchObject({ role: 'tool', text: 'Read · /a.txt' });
    expect(
      summarize(
        'claude.transcript',
        'user',
        line('user', [{ type: 'tool_result', content: 'alpha: 3' }]),
      ),
    ).toMatchObject({ role: 'result', text: 'alpha: 3' });
    expect(
      summarize(
        'claude.transcript',
        'user',
        line('user', 'x', { isMeta: true }),
      ),
    ).toMatchObject({ conversation: false });
    expect(summarize('claude.transcript', 'attachment', {})).toMatchObject({
      role: 'system',
      conversation: false,
    });
  });

  it('identifies Criteria context without treating quoted markers as injections', () => {
    const block = '[criteria] Use the repository tests.\n' + 'x'.repeat(500);
    const expected = { role: 'advice', text: block, conversation: true };
    const attachment = (type: string) =>
      summarize('claude.transcript', 'attachment', {
        attachment: { type, content: ['[other] unrelated context', block] },
      });
    expect(attachment('hook_additional_context')).toEqual(expected);
    expect(attachment('hook_success').role).toBe('system');
    const item = (role: string) =>
      summarize('codex.rollout', 'response_item', {
        payload: {
          type: 'message',
          role,
          content: [{ type: 'input_text', text: block }],
        },
      });
    expect(item('developer')).toEqual(expected);
    expect(item('user').role).toBe('user');
    expect(item('assistant').role).toBe('assistant');
  });

  it('reads Codex rollout items and turn records', () => {
    const item = (payload: object) => ({ type: 'response_item', payload });
    expect(
      summarize(
        'codex.rollout',
        'response_item',
        item({
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: '10' }],
        }),
      ),
    ).toMatchObject({ role: 'assistant', text: '10', conversation: true });
    expect(
      summarize(
        'codex.rollout',
        'response_item',
        item({
          type: 'custom_tool_call',
          name: 'exec',
          input: 'cat numbers.txt',
        }),
      ),
    ).toMatchObject({ role: 'tool', text: 'exec · cat numbers.txt' });
    expect(
      summarize('codex.turn', 'prompt-submitted', { hook: { prompt: 'sumá' } }),
    ).toMatchObject({ role: 'user', text: 'sumá' });
    expect(
      summarize('codex.turn', 'prompt-answer', { answer: '10' }),
    ).toMatchObject({ role: 'assistant', text: '10' });
  });

  it('shows the Codex thread total outside the conversation', () => {
    expect(
      summarize('codex.usage', 'cost-state', { nativeUsageUsdMicros: 123456 }),
    ).toEqual({
      role: 'system',
      text: 'Thread cost · $0.123456',
      conversation: false,
    });
  });

  it('keeps long text to one line of at most 400 characters', () => {
    const s = summarize('claude.hook', 'UserPromptSubmit', {
      prompt: 'a\n'.repeat(1000),
    });
    expect(s.text.length).toBeLessThanOrEqual(401);
    expect(s.text).not.toContain('\n');
  });
});
