import type { Digest, Step, Turn } from '../../analysis/digest.js';
import { recurring, recurringBySimilarity, signals } from './friction.js';

const step = (tool: string, input: string, ok = true): Step => ({
  tool,
  input,
  ok,
});
const turn = (prompt: string, steps: Step[], at = 't'): Turn => ({
  sessionId: 's1',
  at,
  prompt,
  steps,
  interrupted: false,
});
const digestOf = (turns: Turn[]): Digest => ({
  turns,
  metrics: {} as Digest['metrics'],
});
const kinds = (d: Digest, finalFiles?: string[]) =>
  signals(d, { finalFiles }).map((s) => s.kind);

describe('signals', () => {
  it('flags a developer prompt after the first turn, not the first one', () => {
    const d = digestOf([
      turn('add export', [step('Read', 'a.ts')]),
      turn('no, use the v2 router', [step('Edit', 'a.ts')]),
    ]);
    const s = signals(d);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({
      kind: 'dev_correction',
      turn: 1,
      costShare: 0.5,
    });
    expect(kinds(digestOf([turn('only prompt', [])]))).toEqual([]);
  });

  it('flags a failed step followed within 3 steps by a different successful one of the same tool', () => {
    const d = digestOf([
      turn('p', [
        step('Bash', 'npm test', false),
        step('Read', 'a.ts'),
        step('Bash', 'make check'),
      ]),
    ]);
    const s = signals(d);
    expect(s.map((x) => x.kind)).toEqual(['failed_then_changed']);
    expect(s[0].detail).toContain('make check');
  });

  it('does not flag a failure that was retried unchanged, fixed too late, or never fixed', () => {
    const same = digestOf([
      turn('p', [step('Bash', 'npm test', false), step('Bash', 'npm test')]),
    ]);
    const late = digestOf([
      turn('p', [
        step('Bash', 'npm test', false),
        step('Read', 'a'),
        step('Read', 'b'),
        step('Read', 'c'),
        step('Bash', 'make check'),
      ]),
    ]);
    const never = digestOf([
      turn('p', [step('Bash', 'npm test', false), step('Bash', 'x', false)]),
    ]);
    expect(kinds(same)).toEqual([]);
    expect(kinds(late)).toEqual([]);
    expect(kinds(never)).toEqual([]);
  });

  it('reports exploration before the first edit once, with its count, from 4 reads or searches', () => {
    const explore = (n: number) =>
      digestOf([
        turn('p', [
          ...Array.from({ length: n }, (_, i) => step('Read', `f${i}.ts`)),
          step('Edit', 'f0.ts'),
          step('Read', 'later.ts'),
        ]),
      ]);
    const s = signals(explore(4));
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({
      kind: 'exploration_before_edit',
      step: 4,
      costShare: 4 / 6,
    });
    expect(s[0].detail).toContain('4 reads');
    expect(kinds(explore(3))).toEqual([]);
  });

  it('does not report exploration when the session never edits', () => {
    const d = digestOf([
      turn(
        'p',
        Array.from({ length: 5 }, (_, i) => step('Grep', `x${i}`)),
      ),
    ]);
    expect(kinds(d)).toEqual([]);
  });

  it('flags files edited but absent from finalFiles, only when finalFiles is given', () => {
    const d = digestOf([
      turn('p', [
        step('Edit', 'src/a.ts'),
        step('Edit', 'src/a.ts'),
        step('Write', 'scratch.ts'),
      ]),
    ]);
    const s = signals(d, { finalFiles: ['./src/a.ts'] });
    expect(s.map((x) => x.kind)).toEqual(['redone_work']);
    expect(s[0].detail).toContain('scratch.ts');
    expect(kinds(d)).toEqual([]);
  });

  it('gives a zero costShare to an empty session without dividing by zero', () => {
    const d = digestOf([turn('a', []), turn('b', [])]);
    expect(signals(d)[0].costShare).toBe(0);
  });
});

describe('recurring', () => {
  const f = (sessionId: string, key: string) => ({
    sessionId,
    key,
    text: key,
  });

  it('groups facts by normalised key and counts distinct sessions, not repeats', () => {
    const r = recurring([
      f('a', 'Run  make check!'),
      f('b', 'run make check'),
      f('c', 'run make check.'),
      f('a', 'where routes live'),
      f('a', 'Where routes live'),
    ]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ key: 'run make check', count: 3 });
  });

  it('respects minSessions and sorts by count', () => {
    const facts = [
      f('a', 'x'),
      f('b', 'x'),
      f('a', 'y'),
      f('b', 'y'),
      f('c', 'y'),
    ];
    expect(recurring(facts).map((x) => x.key)).toEqual(['y', 'x']);
    expect(recurring(facts, 3).map((x) => x.key)).toEqual(['y']);
  });
});

describe('recurringBySimilarity', () => {
  const f = (sessionId: string, key: string, text: string) => ({
    sessionId,
    key,
    text,
  });

  it('makes two differently-keyed, same-meaning facts recur', () => {
    const facts = [
      f('s1', 'tests-location', 'Tests live in spec/'),
      f('s2', 'spec-dir', 'The suite is under spec/'),
    ];
    expect(recurring(facts, 2)).toEqual([]);
    const { recurring: out, clusters } = recurringBySimilarity(facts, [
      [1, 0],
      [0.95, 0.1],
    ]);
    expect(clusters).toBe(1);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ count: 2, indices: [0, 1] });
    expect(out[0].sessionIds.sort()).toEqual(['s1', 's2']);
  });

  it('keeps unrelated facts apart', () => {
    const { recurring: out, clusters } = recurringBySimilarity(
      [f('s1', 'a', 'Tests live in spec/'), f('s2', 'b', 'Use the staging db')],
      [
        [1, 0],
        [0, 1],
      ],
    );
    expect(clusters).toBe(2);
    expect(out).toEqual([]);
  });

  it('still matches an exact key without vectors, and counts sessions once', () => {
    const { recurring: out } = recurringBySimilarity(
      [f('s1', 'X', 'one'), f('s1', 'x!', 'two'), f('s2', 'x', 'three')],
      [],
    );
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(2);
  });

  it('uses the most central text as the insight text', () => {
    const { recurring: out } = recurringBySimilarity(
      [
        f('s1', 'a', 'edge'),
        f('s2', 'b', 'middle'),
        f('s3', 'c', 'other edge'),
      ],
      [
        [1, 0.3],
        [1, 0],
        [1, -0.3],
      ],
    );
    expect(out[0].text).toBe('middle');
  });
});
