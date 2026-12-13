import {
  asMainThread,
  type DigestEvent,
  digest,
  renderDigest,
} from './digest.js';

let clock = Date.UTC(2026, 11, 13, 10);
function ev(
  type: string,
  data: object,
  extra: Partial<DigestEvent> = {},
): DigestEvent {
  clock += 1000;
  return {
    sessionId: 's1',
    source: 'claude.transcript',
    type,
    subagentId: null,
    capturedAt: new Date(clock),
    data: { type, cwd: '/repo', ...data },
    ...extra,
  };
}
const prompt = (text: string, extra: object = {}) =>
  ev('user', { message: { role: 'user', content: text }, ...extra });
const usage = {
  input_tokens: 10,
  output_tokens: 5,
  cache_read_input_tokens: 100,
  cache_creation_input_tokens: 20,
};
// Claude writes one line per content block of a message, each with the same id and usage.
const assistant = (
  id: string,
  blocks: object[],
  extra: Partial<DigestEvent> = {},
) =>
  blocks.map((b) =>
    ev(
      'assistant',
      { message: { id, model: 'claude-opus-5-5', usage, content: [b] } },
      extra,
    ),
  );
const toolUse = (id: string, name: string, input: object) => ({
  type: 'tool_use',
  id,
  name,
  input,
});
const result = (
  id: string,
  content: string,
  isError?: boolean,
  extra: Partial<DigestEvent> = {},
) =>
  ev(
    'user',
    {
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: id, content, is_error: isError },
        ],
      },
    },
    extra,
  );

describe('digest', () => {
  it('counts each message once, and the prompts the developer typed', () => {
    const d = digest([
      prompt('add tests for the store'),
      prompt('<task-notification>done</task-notification>'),
      prompt('Caveat: meta', { isMeta: true }),
      ...assistant('m1', [
        { type: 'thinking', thinking: '' },
        { type: 'text', text: 'ok' },
      ]),
    ]);
    expect(d.metrics.prompts).toBe(1);
    expect(d.metrics.assistantMessages).toBe(1);
    expect(d.metrics.tokens).toEqual({
      input: 10,
      output: 5,
      cacheRead: 100,
      cacheWrite: 20,
      total: 135,
    });
    expect(d.turns.map((t) => t.prompt)).toEqual(['add tests for the store']);
  });

  it('records each tool call with its result, and repeated failing commands', () => {
    const d = digest([
      prompt('run the tests'),
      ...assistant('m1', [toolUse('t1', 'Bash', { command: 'npm test' })]),
      result('t1', 'no test files found', true),
      ...assistant('m2', [toolUse('t2', 'Bash', { command: 'npm test' })]),
      result('t2', 'no test files found', true),
      ...assistant('m3', [
        toolUse('t3', 'Read', { file_path: '/repo/Makefile' }),
      ]),
      result('t3', 'check: lint test-unit'),
    ]);
    expect(d.turns[0].steps).toEqual([
      {
        tool: 'Bash',
        input: 'npm test',
        ok: false,
        error: 'no test files found',
      },
      {
        tool: 'Bash',
        input: 'npm test',
        ok: false,
        error: 'no test files found',
      },
      { tool: 'Read', input: 'Makefile', ok: true },
    ]);
    expect(d.metrics).toMatchObject({
      toolCalls: 3,
      failedToolCalls: 2,
      failedCommands: [{ command: 'npm test', count: 2 }],
      filesRead: 1,
      filesEdited: 0,
      filesReadNotEdited: 1,
      tokensBeforeFirstEdit: null,
    });
  });

  it('measures the tokens spent before the first edit', () => {
    const d = digest([
      prompt('fix it'),
      ...assistant('m1', [toolUse('t1', 'Read', { file_path: '/repo/a.js' })]),
      result('t1', 'x'),
      ...assistant('m2', [toolUse('t2', 'Edit', { file_path: '/repo/a.js' })]),
      result('t2', 'ok'),
    ]);
    expect(d.metrics.tokensBeforeFirstEdit).toBe(270); // both messages: the edit's own included
    expect(d.metrics.filesReadNotEdited).toBe(0);
  });

  it("takes the cost from Claude's cost-state, the latest per session, summed across sessions", () => {
    const d = digest([
      ev('cost-state', { totalCostUSD: 0.1 }),
      ev('cost-state', { totalCostUSD: 0.25 }),
      ev('cost-state', { totalCostUSD: 0.5 }, { sessionId: 's2' }),
    ]);
    expect(d.metrics.costUsd).toBe(0.75);
    expect(d.metrics.sessions).toBe(2);
    expect(digest([prompt('x')]).metrics.costUsd).toBeNull();
  });

  it("puts subagents' steps in the turn that launched them, and notes interruptions", () => {
    const sub = { subagentId: 'a1' };
    const d = digest([
      prompt('explore'),
      ...assistant('m1', [
        toolUse('t1', 'Agent', { description: 'find the store' }),
      ]),
      ...assistant(
        'm2',
        [toolUse('t2', 'Grep', { pattern: 'store', path: '/repo/src' })],
        sub,
      ),
      result('t2', 'src/v2/store.js', false, sub),
      ev('user', { message: { role: 'user', content: 'child prompt' } }, sub),
      prompt('[Request interrupted by user]'),
    ]);
    expect(d.turns).toHaveLength(1);
    expect(d.turns[0].interrupted).toBe(true);
    expect(d.turns[0].steps[1]).toEqual({
      tool: 'Grep',
      input: 'store src',
      ok: true,
      subagent: true,
    });
    expect(d.metrics).toMatchObject({
      prompts: 1,
      interruptions: 1,
      subagents: 1,
    });
  });
});

describe('a subagent read as an attempt of its own', () => {
  it("takes its prompt and steps as the attempt's, and estimates its cost from tokens", () => {
    const sub = { subagentId: 'a1' };
    const haiku = (id: string, blocks: object[]) =>
      blocks.map((b) =>
        ev(
          'assistant',
          {
            isSidechain: true,
            message: { id, model: 'claude-haiku-5-5', usage, content: [b] },
          },
          sub,
        ),
      );
    const events = [
      prompt('Implement issue #1: count endpoint', { isSidechain: true }),
      ...haiku('m1', [toolUse('t1', 'Bash', { command: 'make check' })]),
      result('t1', 'ok', false, sub),
    ].map((e, i) => (i === 0 ? { ...e, ...sub } : e));

    // As a lane of its parent, nothing is the attempt's own.
    expect(digest(events).turns.map((t) => t.prompt)).not.toContain(
      'Implement issue #1: count endpoint',
    );

    const d = digest(events.map(asMainThread));
    expect(d.turns.map((t) => t.prompt)).toEqual([
      'Implement issue #1: count endpoint',
    ]);
    expect(d.turns[0].steps).toEqual([
      { tool: 'Bash', input: 'make check', ok: true },
    ]);
    // 10 input x $0.10 + 20 cache write x $0.125 + 100 cache read x $0.01
    // + 5 output x $0.50, per 1M tokens
    expect(d.metrics.costUsd).toBe(0.000007);
    expect(d.metrics.costSource).toBe('estimated');
  });
});

describe('renderDigest', () => {
  it('writes one line per step, marks failures, and truncates', () => {
    const d = digest([
      prompt('run the tests'),
      ...assistant('m1', [toolUse('t1', 'Bash', { command: 'npm test' })]),
      result('t1', 'no test files found', true),
    ]);
    const text = renderDigest(d);
    expect(text).toContain('developer: run the tests');
    expect(text).toContain('1. Bash: npm test\n   FAILED: no test files found');
    expect(renderDigest(d, 50)).toMatch(/… \(truncated\)$/);
  });
});
