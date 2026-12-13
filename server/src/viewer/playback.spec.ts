import { describe, expect, it } from 'vitest';
import type { DigestEvent } from '../analysis/digest.js';
import { playback } from './playback.js';

const t0 = Date.parse('2026-12-13T02:00:00.000Z');
const ev = (
  s: number,
  type: string,
  data: object,
  subagentId: string | null = null,
): DigestEvent => ({
  sessionId: 's1',
  source: 'claude.transcript',
  type,
  subagentId,
  capturedAt: new Date(t0 + s * 1000 + 500), // read a bit after it happened
  data: {
    timestamp: new Date(t0 + s * 1000).toISOString(),
    cwd: '/w',
    ...data,
  },
});

describe('playback', () => {
  it('turns a session into timed lines: prompt, advice, tool calls, results, text, cost', () => {
    const usage = {
      input_tokens: 100,
      output_tokens: 10,
      cache_read_input_tokens: 1000,
      cache_creation_input_tokens: 0,
    };
    const p = playback([
      ev(0, 'user', { message: { content: 'Add search' } }),
      ev(0, 'attachment', {
        attachment: {
          type: 'hook_additional_context',
          content: ['[criteria] Tests are in spec/'],
        },
      }),
      ev(0, 'attachment', {
        attachment: { type: 'hook_success', stdout: '{}' },
      }),
      ev(2, 'assistant', {
        message: {
          id: 'm1',
          usage,
          content: [
            {
              type: 'tool_use',
              id: 'u1',
              name: 'Bash',
              input: { command: 'make check' },
            },
          ],
        },
      }),
      // the same message again, one line per content block: counted once
      ev(2, 'assistant', {
        message: {
          id: 'm1',
          usage,
          content: [
            {
              type: 'tool_use',
              id: 'u2',
              name: 'Edit',
              input: { file_path: '/w/src/a.js' },
            },
          ],
        },
      }),
      ev(3, 'user', {
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'u1',
              is_error: true,
              content: 'Exit code 2\nlint failed',
            },
          ],
        },
      }),
      ev(4, 'user', {
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'u2', content: 'ok' }],
        },
      }),
      ev(5, 'assistant', {
        message: {
          id: 'm2',
          usage,
          content: [{ type: 'text', text: 'Done.' }],
        },
      }),
      ev(6, 'cost-state', { totalCostUSD: 0.0876 }),
      ev(1, 'user', { isMeta: true, message: { content: 'meta' } }),
    ]);
    expect(p.lines.map((l) => [l.t, l.kind, l.text, l.ok])).toEqual([
      [0, 'prompt', 'Add search', undefined],
      [0, 'advice', '[criteria] Tests are in spec/', undefined],
      [2000, 'tool', '$ make check', undefined],
      [2000, 'tool', 'Edit src/a.js', undefined],
      [3000, 'result', 'Exit code 2\nlint failed', false],
      [4000, 'result', 'ok', true],
      [5000, 'text', 'Done.', undefined],
    ]);
    expect(p.lines[2].tokens).toBe(100 + 50 + 100); // one message, cache read at 0.1
    expect(p.tokens).toBe(500);
    expect(p.costUsd).toBe(0.0876);
    expect(p.durationMs).toBe(6000);
  });

  it('shows the original advice in recorded sessions and excludes unrelated hooks', () => {
    const { lines } = playback([
      ev(0, 'attachment', {
        attachment: {
          type: 'hook_additional_context',
          content: ['[other] Ignore', '[thought] Recorded', '[criteria] New'],
        },
      }),
    ]);
    expect(lines).toMatchObject([
      { kind: 'advice', text: '[thought] Recorded\n[criteria] New' },
    ]);
  });

  it('plays logged advice once after the matching prompt unless the transcript has it', () => {
    const logged = { prompt: 'Add search', block: '[criteria] Check spec/' };
    const events = ['Other', logged.prompt, logged.prompt].map((content, i) =>
      ev(i, 'user', { message: { content } }),
    );
    const result = playback(events, logged);
    expect(result.lines.map((line) => line.kind)).toEqual([
      'prompt',
      'prompt',
      'advice',
      'prompt',
    ]);
    expect(result.lines[2]).toMatchObject({ t: 1000, text: logged.block });
    events.splice(
      2,
      0,
      ev(1, 'attachment', {
        attachment: {
          type: 'hook_additional_context',
          content: [logged.block],
        },
      }),
    );
    expect(playback(events, logged)).toEqual(result);
  });

  it('marks subagent lines and ignores events that are not transcript lines', () => {
    const p = playback([
      ev(0, 'user', { message: { content: 'Go' } }),
      ev(
        1,
        'assistant',
        {
          message: {
            id: 'a',
            content: [
              {
                type: 'tool_use',
                name: 'Read',
                input: { file_path: '/w/x.js' },
              },
            ],
          },
        },
        'sub1',
      ),
      { ...ev(2, 'PreToolUse', {}), source: 'claude.hook' },
    ]);
    expect(p.lines).toHaveLength(2);
    expect(p.lines[1]).toMatchObject({
      kind: 'tool',
      text: 'Read x.js',
      subagent: true,
    });
    expect(p.costUsd).toBeNull();
  });
});
