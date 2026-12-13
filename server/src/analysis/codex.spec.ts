import { codexShellCommand, patchFiles } from './codex.js';
import { estimateCost, priceFor } from './pricing.js';
import { digest, type DigestEvent } from './digest.js';
import {
  normalizeCommand,
  normalizeSteps,
  stepKey,
} from '../pipeline/extract/pattern.js';
import { signals } from '../pipeline/extract/friction.js';

// Codex fixtures shaped like real rollout lines (response_item / turn_context /
// token_usage_record) and a shell call as `codex exec` records it.
const PATCH = `*** Begin Patch
*** Update File: server/src/a.ts
@@
-old
+new
*** Add File: server/src/b.ts
+export const b = 1;
*** Update File: server/src/a.ts
@@
-x
+y
*** End Patch`;

const base = { sessionId: 's', subagentId: null };
let tick = 0;
const ev = (source: string, type: string, data: object): DigestEvent => ({
  ...base,
  source,
  type,
  data,
  capturedAt: new Date(1_700_000_000_000 + ++tick * 1000),
});
const rollout = (type: string, payload: object) =>
  ev('codex.rollout', type, { payload });
const call = (id: string, name: string, args: object | string) =>
  rollout('response_item', {
    type: name === 'apply_patch' ? 'custom_tool_call' : 'function_call',
    call_id: id,
    name,
    ...(name === 'apply_patch'
      ? { input: args }
      : { arguments: typeof args === 'string' ? args : JSON.stringify(args) }),
  });

describe('Codex shell commands', () => {
  it('reads the command from the JSON arguments of each shell tool', () => {
    expect(
      codexShellCommand(
        '{"command":["bash","-lc","make check"],"workdir":"/r"}',
      ),
    ).toBe('make check');
    expect(codexShellCommand('{"cmd":"npm test -- --run"}')).toBe(
      'npm test -- --run',
    );
    expect(codexShellCommand('{"command":["git","status"]}')).toBe(
      'git status',
    );
    expect(codexShellCommand('make check')).toBe('make check');
    expect(codexShellCommand('{"cmd":"cd x && make che')).toBe(
      'cd x && make che',
    );
  });

  it('maps shell calls to run steps with the same chain splitting and noise rules', () => {
    const keys = (tool: string, input: string) =>
      normalizeCommand({ tool, input }).map(stepKey);
    expect(
      keys(
        'shell',
        '{"command":["bash","-lc","cd server && make setup && make check | tail -5"]}',
      ),
    ).toEqual(['run make setup', 'run make check']);
    expect(keys('exec_command', '{"cmd":"npm run lint"}')).toEqual([
      'run npm run lint',
    ]);
    // reads through the shell are noise, like Claude's
    expect(
      keys('shell', '{"command":["bash","-lc","sed -n 1,80p src/a.ts"]}'),
    ).toEqual([]);
    expect(keys('exec_command', '{"cmd":"cat src/a.ts"}')).toEqual([]);
    expect(keys('exec_command', '{"cmd":"rg -n foo src"}')).toEqual([]);
  });
});

describe('Codex apply_patch', () => {
  it('lists the files a patch names, once each', () => {
    expect(patchFiles(PATCH)).toEqual(['server/src/a.ts', 'server/src/b.ts']);
    expect(patchFiles('server/src/a.ts\nserver/src/b.ts')).toEqual([
      'server/src/a.ts',
      'server/src/b.ts',
    ]);
  });

  it('is one edit step per file', () => {
    expect(
      normalizeSteps([{ tool: 'apply_patch', input: PATCH }]).map(stepKey),
    ).toEqual(['edit server/src/a.ts', 'edit server/src/b.ts']);
  });
});

describe('Codex attempt digest', () => {
  const events = [
    ev('codex.hook', 'UserPromptSubmit', {
      prompt: 'Add b and run the checks',
    }),
    rollout('turn_context', { model: 'gpt-5.3-codex' }),
    call('1', 'shell', {
      command: ['bash', '-lc', 'sed -n 1,40p server/src/a.ts'],
    }),
    call('2', 'apply_patch', PATCH),
    call('3', 'exec_command', { cmd: 'make check' }),
    rollout('token_usage_record', {
      response_id: 'r1',
      model: 'gpt-5.3-codex',
      usage: {
        input_tokens: 1_000_000,
        cached_input_tokens: 600_000,
        output_tokens: 100_000,
        total_tokens: 1_100_000,
      },
    }),
  ];

  it('keeps the shell line and the patch files as the step input', () => {
    const d = digest(events);
    expect(d.turns[0].steps.map((s) => [s.tool, s.input])).toEqual([
      ['shell', 'sed -n 1,40p server/src/a.ts'],
      ['apply_patch', 'server/src/a.ts\nserver/src/b.ts'],
      ['exec_command', 'make check'],
    ]);
    expect(d.metrics.filesEdited).toBe(2);
    expect(d.metrics.tokensBeforeFirstEdit).toBeNull(); // no tokens yet at the first edit
    expect(normalizeSteps(d.turns[0].steps).map(stepKey)).toEqual([
      'edit server/src/a.ts',
      'edit server/src/b.ts',
      'run make check',
    ]);
  });

  it('estimates the cost from tokens and marks it', () => {
    // 400k uncached x 1.75 + 600k cached x 0.175 + 100k x 14, per million
    const d = digest(events);
    expect(d.metrics.costUsd).toBeCloseTo(0.7 + 0.105 + 1.4, 6);
    expect(d.metrics.costSource).toBe('estimated');
  });

  it('gives no cost for an unknown model', () => {
    const d = digest(
      events.map((e) =>
        JSON.stringify(e.data).includes('gpt-5.3-codex')
          ? ev(
              e.source,
              e.type,
              JSON.parse(
                JSON.stringify(e.data).replace('gpt-5.3-codex', 'mystery-1'),
              ),
            )
          : e,
      ),
    );
    expect(d.metrics.costUsd).toBeNull();
    expect(d.metrics.costSource).toBeNull();
  });

  it('treats apply_patch as an edit in the friction signals', () => {
    const d = digest([
      ev('codex.hook', 'UserPromptSubmit', { prompt: 'p' }),
      ...['a', 'b', 'c', 'd'].map((f, i) =>
        call(String(i), 'exec_command', { cmd: `rg ${f}` }),
      ),
      call('9', 'apply_patch', PATCH),
    ]);
    // the explore tools are Claude's; the edit must still be recognised
    const found = signals(d, { finalFiles: ['server/src/a.ts'] });
    expect(
      found.some(
        (s) =>
          s.kind === 'redone_work' && s.detail.startsWith('server/src/b.ts'),
      ),
    ).toBe(true);
    expect(found.some((s) => s.detail.includes('server/src/a.ts'))).toBe(false);
  });
});

describe('pricing', () => {
  it('finds a model by its longest listed id', () => {
    expect(priceFor('gpt-5.1-codex-max')).toEqual(
      priceFor('gpt-5.1-codex-max'),
    );
    expect(priceFor('gpt-5.1-codex-mini')?.input).toBe(0.25);
    expect(priceFor('gpt-5.4-mini-2026-01-01')?.input).toBe(0.75);
    expect(priceFor('openai/gpt-5.3-codex')?.output).toBe(14);
    expect(priceFor('gpt-6')).toBeNull();
    expect(priceFor(null)).toBeNull();
  });

  it('prices cached input apart from the rest of the input', () => {
    expect(
      estimateCost('gpt-5', {
        input: 2_000_000,
        cached: 1_000_000,
        output: 1_000_000,
      }),
    ).toBeCloseTo(1.25 + 0.125 + 10, 8);
    expect(estimateCost('nope', { input: 1, cached: 0, output: 1 })).toBeNull();
  });

  it('prices the GPT-6 family from the official page', () => {
    expect(priceFor('gpt-6.3-astra')).toEqual({
      input: 8,
      cachedInput: 0.4,
      output: 40,
    });
    expect(priceFor('gpt-6.2-sol')).toEqual({
      input: 2,
      cachedInput: 0.1,
      output: 10,
    });
    expect(priceFor('gpt-6.1-terra')).toEqual({
      input: 1,
      cachedInput: 0.05,
      output: 5,
    });
    expect(priceFor('gpt-6-sol')?.cachedInput).toBe(0.2);
    expect(priceFor('gpt-6-astra')?.input).toBe(10);
    expect(priceFor('gpt-6-luna')?.output).toBe(0.5);
  });

  it('matches GPT-6 ids by exact id, dated suffix or provider prefix', () => {
    expect(priceFor('gpt-6.1-terra-2026-12-13')?.input).toBe(1);
    expect(priceFor('openai/gpt-6.2-sol')?.input).toBe(2);
    expect(priceFor('GPT-6.3-Astra')?.input).toBe(8);
    // a version/family the page does not list is unknown, never a neighbour
    expect(priceFor('gpt-6.3-sol')).toBeNull();
    expect(priceFor('gpt-6.2-terra')).toBeNull();
    expect(priceFor('gpt-6.2')).toBeNull();
    expect(priceFor('gpt-6.2-sol / gpt-6.3-astra')).toBeNull();
  });
});
