import { SessionUsage, usageTotals } from './usage.js';
import { digest } from './digest.js';

describe('Session usage', () => {
  it('counts cumulative Codex USD once and keeps zero distinct from missing', () => {
    const usage = new SessionUsage();
    const snapshot = (micros: number) =>
      usage.record('codex.usage', 'cost-state', {
        nativeUsageUsdMicros: micros,
      });
    usage.record('codex.usage', 'cost-state', { estimatedUsageUsdMicros: 99 });
    expect(usage.reading().costUsd).toBeNull();
    snapshot(0);
    expect(usage.reading().costUsd).toBe(0);
    snapshot(250_001);
    snapshot(250_001);
    snapshot(120_000);
    expect(usage.reading().costUsd).toBe(0.250001);
    const claude = new SessionUsage();
    claude.record('claude.transcript', 'cost-state', { totalCostUSD: 0.5 });
    expect(usageTotals([claude.reading(), usage.reading()]).costUsd).toBe(
      0.750001,
    );
    usage.record('codex.hook', 'UserPromptSubmit', { synthetic: true });
    expect(usage.reading().costUsd).toBe(0.250001);
  });

  it('deduplicates Codex responses and cumulative snapshots', () => {
    const usage = new SessionUsage();
    for (const [id, total] of [
      ['a', 100],
      ['b', 50],
      ['b', 50],
    ]) {
      usage.record('codex.rollout', 'token_usage_record', {
        payload: {
          response_id: id,
          usage: {
            input_tokens: 40,
            cached_input_tokens: 20,
            output_tokens: 10,
            reasoning_output_tokens: 8,
            total_tokens: total,
          },
        },
      });
    }
    expect(usage.reading().tokens).toBe(150);
    for (const total of [100, 150, 150])
      usage.record('codex.rollout', 'event_msg', {
        payload: {
          type: 'token_count',
          info: { total_token_usage: { total_tokens: total } },
        },
      });
    expect(usage.reading()).toEqual({
      tokens: 150,
      costUsd: null,
      synthetic: false,
    });
  });

  it('distinguishes absent, zero, partial and synthetic readings', () => {
    const usage = new SessionUsage();
    usage.record('claude.transcript', 'cost-state', {});
    usage.record('claude.transcript', 'assistant', {
      message: { id: 'one', usage: { input_tokens: 0.5, output_tokens: 1 } },
    });
    const missing = usage.reading();
    expect(missing.tokens).toBeNull();
    expect(missing.costUsd).toBeNull();
    usage.record('claude.transcript', 'assistant', {
      message: { id: 'one', usage: { input_tokens: 0, output_tokens: 0 } },
    });
    usage.record('claude.transcript', 'cost-state', { totalCostUSD: 0 });
    expect(usageTotals([usage.reading()])).toEqual({ tokens: 0, costUsd: 0 });
    expect(usageTotals([usage.reading(), missing])).toEqual({
      tokens: null,
      costUsd: null,
    });
    usage.record('claude.hook', 'UserPromptSubmit', { synthetic: true });
    expect(usage.reading()).toEqual({
      synthetic: true,
      tokens: null,
      costUsd: 0,
    });
  });

  it('counts Codex prompts and tool errors once', () => {
    const base = { sessionId: 's', subagentId: null, capturedAt: new Date(0) };
    const call = (type: string, payload: object) => ({
      ...base,
      source: 'codex.rollout',
      type,
      data: { payload },
    });
    const result = digest([
      {
        ...base,
        source: 'codex.hook',
        type: 'UserPromptSubmit',
        data: { prompt: 'Run tests' },
      },
      { ...base, source: 'codex.hook', type: 'PreToolUse', data: {} },
      call('response_item', {
        type: 'function_call',
        call_id: '1',
        name: 'shell',
        arguments: 'test',
      }),
      call('response_item', {
        type: 'function_call_output',
        call_id: '1',
        is_error: true,
        output: 'failed',
      }),
      call('event_msg', {
        type: 'token_count',
        info: { total_token_usage: { total_tokens: 77 } },
      }),
    ]);
    expect(result.metrics).toMatchObject({
      prompts: 1,
      toolCalls: 1,
      failedToolCalls: 1,
      tokens: { total: 77 },
      costUsd: null,
    });
  });

  it('prices each Codex record with the model of the latest turn_context', () => {
    const usage = new SessionUsage();
    const turn = (model: string) =>
      usage.record('codex.rollout', 'turn_context', { payload: { model } });
    const rec = (id: string) =>
      usage.record('codex.rollout', 'token_usage_record', {
        payload: {
          response_id: id,
          usage: {
            input_tokens: 1_000_000,
            cached_input_tokens: 0,
            output_tokens: 1_000_000,
            total_tokens: 2_000_000,
          },
        },
      });
    turn('gpt-6.2-sol');
    rec('a');
    turn('gpt-6.3-astra');
    rec('b');
    // sol: 2 + 10, astra: 8 + 40
    expect(usage.estimatedCost()).toBeCloseTo(12 + 48, 8);
    turn('mystery-1');
    rec('c');
    expect(usage.estimatedCost()).toBeNull();
  });
});
