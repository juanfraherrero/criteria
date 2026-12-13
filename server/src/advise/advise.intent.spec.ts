import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Llm } from '../analysis/llm.js';
import { liveIntent } from './advise.intent.js';

const llmReturning = (output: unknown): Llm => ({
  structured: vi.fn(async () => ({
    output,
    usage: { model: 'm', inputTokens: 1, outputTokens: 1 },
  })) as unknown as Llm['structured'],
});

afterEach(() => vi.useRealTimers());

describe('liveIntent', () => {
  it('uses Haiku sentence and the task flag', async () => {
    const llm = llmReturning({ isTask: true, intent: '  Add CSV export.  ' });
    expect(await liveIntent(llm, 'pls add csv')).toEqual({
      text: 'Add CSV export.',
      isTask: true,
      source: 'haiku',
    });
    // oxlint-disable-next-line typescript/unbound-method
    expect(llm.structured).toHaveBeenCalledWith(
      'claude-haiku-5-5',
      expect.any(String),
      'pls add csv',
      expect.anything(),
    );
    expect(
      (
        await liveIntent(
          llmReturning({ isTask: false, intent: 'Greeting' }),
          'hi',
        )
      ).isTask,
    ).toBe(false);
  });

  it('falls back to the raw prompt on a failure, an empty intent or no Llm', async () => {
    const raw = { text: 'add csv', isTask: true, source: 'prompt' };
    const failing: Llm = {
      structured: vi.fn(async () => {
        throw new Error('529');
      }),
    };
    expect(await liveIntent(failing, 'add csv')).toEqual(raw);
    expect(
      await liveIntent(llmReturning({ isTask: true, intent: ' ' }), 'add csv'),
    ).toEqual(raw);
    expect(await liveIntent(null, 'add csv')).toEqual(raw);
  });

  it('falls back when Haiku takes longer than the budget', async () => {
    vi.useFakeTimers();
    const slow: Llm = {
      structured: vi.fn(() => new Promise(() => {})) as Llm['structured'],
    };
    const pending = liveIntent(slow, 'add csv', 2500);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await pending).toMatchObject({ source: 'prompt', text: 'add csv' });
  });
});
