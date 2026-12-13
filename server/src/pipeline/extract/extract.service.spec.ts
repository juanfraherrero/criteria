import { ServiceUnavailableException } from '@nestjs/common';
import type { z } from 'zod';
import type { DigestEvent } from '../../analysis/digest.js';
import type { Llm } from '../../analysis/llm.js';
import type {
  AttemptInfo,
  ExtractStore,
  InsightDraft,
  NodeInfo,
} from './extract.repository.js';
import { ExtractService, extractHash } from './extract.service.js';
import {
  type FrictionCheck,
  frictionCheckSchema,
  type PairAnalysis,
  pairAnalysisSchema,
} from './prompts.js';

const HAIKU = 'claude-haiku-5-5';
const SONNET = 'claude-sonnet-5-5';

// What one attempt did: steps (tool, input) and how many times the developer
// corrected it.
interface Plan {
  steps: [string, string][];
  corrections?: number;
}

function eventsFor(session: string, plan: Plan): DigestEvent[] {
  const out: DigestEvent[] = [];
  let t = 0;
  const at = () => new Date(Date.UTC(2026, 11, 13, 10, 0, t++));
  const add = (type: string, data: object) =>
    out.push({
      sessionId: session,
      source: 'claude.transcript',
      type,
      subagentId: null,
      capturedAt: at(),
      data,
    });
  add('user', { message: { role: 'user', content: 'add an export button' } });
  add('assistant', {
    message: {
      id: `msg-${session}`,
      content: plan.steps.map(([name, input], i) => ({
        type: 'tool_use',
        id: `${session}-${i}`,
        name,
        input: name === 'Bash' ? { command: input } : { file_path: input },
      })),
    },
  });
  for (let i = 0; i < (plan.corrections ?? 0); i++) {
    add('user', { message: { role: 'user', content: `no, do it ${i} again` } });
  }
  return out;
}

interface World {
  attempts: { id: string; cost: number; outcome?: string; plan: Plan }[];
  nodes: { id: string; parent?: string; depth: number; members: string[] }[];
  vectors?: Record<string, number[]>;
}

// An in-memory store with the repository's semantics.
class FakeStore implements ExtractStore {
  analyzedAt = new Map<string, string>();
  hashes = new Map<string, string | null>();
  rows: { nodeId: string; source: string; draft?: InsightDraft }[] = [];
  eventCalls = 0;
  constructor(private readonly w: World) {
    for (const a of w.attempts) this.analyzedAt.set(a.id, '2026-12-13T00:00:00Z');
  }
  attempts(): Promise<AttemptInfo[]> {
    return Promise.resolve(
      this.w.attempts.map((a) => ({
        id: a.id,
        outcome: a.outcome ?? 'merged',
        featureId: null,
        files: null,
        sessionIds: [a.id],
        costUsd: a.cost,
        analyzedAt: this.analyzedAt.get(a.id)!,
      })),
    );
  }
  nodes(): Promise<NodeInfo[]> {
    return Promise.resolve(
      this.w.nodes.map((n) => ({
        id: n.id,
        category: 'ux',
        parentId: n.parent ?? null,
        depth: n.depth,
        name: null,
        extractHash: this.hashes.get(n.id) ?? null,
        members: n.members,
      })),
    );
  }
  eventsOf(sessionIds: string[]) {
    this.eventCalls++;
    const plans = new Map(this.w.attempts.map((a) => [a.id, a.plan]));
    return Promise.resolve(
      sessionIds.flatMap((s) => eventsFor(s, plans.get(s)!)),
    );
  }
  taskVectors(ids: string[]) {
    const v = this.w.vectors ?? {};
    return Promise.resolve(
      new Map(ids.filter((i) => v[i]).map((i) => [i, v[i]!])),
    );
  }
  replaceNodeInsights(
    _repo: string,
    node: { id: string },
    drafts: InsightDraft[],
    hash: string,
  ) {
    this.rows = this.rows.filter(
      (r) => !(r.nodeId === node.id && r.source !== 'legacy'),
    );
    for (const draft of drafts) {
      this.rows.push({ nodeId: node.id, source: draft.source, draft });
    }
    this.hashes.set(node.id, hash);
    return Promise.resolve();
  }
  drafts(nodeId: string, source?: string) {
    return this.rows
      .filter((r) => r.nodeId === nodeId && r.draft)
      .filter((r) => !source || r.source === source)
      .map((r) => r.draft!);
  }
}

interface Calls {
  friction: { prompt: string }[];
  pair: { prompt: string }[];
}

function fakeLlm(opts: {
  friction?: FrictionCheck['facts'];
  differences?: PairAnalysis['differences'];
}) {
  const calls: Calls = { friction: [], pair: [] };
  const llm: Llm = {
    structured: <T>(
      model: string,
      _system: string,
      prompt: string,
      schema: z.ZodType<T>,
    ) => {
      let output: unknown;
      if (schema === (frictionCheckSchema as unknown)) {
        calls.friction.push({ prompt });
        output = { facts: opts.friction ?? [] };
      } else if (schema === (pairAnalysisSchema as unknown)) {
        calls.pair.push({ prompt });
        output = { differences: opts.differences ?? [] };
      } else {
        throw new Error('unexpected schema');
      }
      return Promise.resolve({
        output: output as T,
        usage: { model, inputTokens: 10, outputTokens: 5 },
      });
    },
  };
  return { llm, calls };
}

const good: Plan = {
  steps: [
    ['Read', 'src/a.ts'],
    ['Edit', 'src/a.ts'],
    ['Bash', 'make check'],
  ],
};
const bad: Plan = {
  steps: [
    ['Read', 'src/a.ts'],
    ['Edit', 'src/a.ts'],
  ],
};

// n attempts: the first `goodN` merged and cheap, the rest closed and costly.
// Rating needs 10 attempts in a level, so worlds have at least 10.
function world(goodN: number, total = 10, plans?: { good?: Plan; bad?: Plan }) {
  const attempts = Array.from({ length: total }, (_, i) => ({
    id: `a${String(i).padStart(2, '0')}`,
    cost: i < goodN ? 1 : 5,
    outcome: i < goodN ? 'merged' : 'closed',
    plan: i < goodN ? (plans?.good ?? good) : (plans?.bad ?? bad),
  }));
  const ids = attempts.map((a) => a.id);
  const w: World = {
    attempts,
    nodes: [{ id: 'root', depth: 0, members: ids }],
    vectors: Object.fromEntries(
      ids.map((id, i) => [id, i < goodN ? [1, i * 0.01] : [1, i * 0.01 + 0.001]]),
    ),
  };
  return w;
}

const run = (
  w: World,
  llm: Llm,
  store = new FakeStore(w),
  minCount?: number,
) => {
  const service = new ExtractService(store, llm);
  return {
    store,
    service,
    go: () => service.run({ repo: 'acme/shop', minCount }),
  };
};

describe('ExtractService friction', () => {
  const corrected: Plan = { ...bad, corrections: 1 };

  it('keeps only facts knowable at the start, and a fact that recurs becomes an insight', async () => {
    const w = world(0, 10, { bad: corrected });
    const { llm, calls } = fakeLlm({
      friction: [
        { signal: 0, fact: 'Tests run with make check', source: 'tool', knowableAtStart: true, key: 'make check' },
        { signal: 0, fact: 'The agent found the bug by reading', source: 'tool', knowableAtStart: false, key: 'found it' },
      ],
    });
    const { store, go } = run(w, llm);
    const res = await go();
    const friction = store.drafts('root', 'friction');
    expect(friction).toHaveLength(1);
    expect(friction[0]).toMatchObject({
      kind: 'fact',
      source: 'friction',
      text: 'Tests run with make check',
      evidenceCount: 10,
      model: HAIKU,
    });
    expect(friction[0].evidence).toHaveLength(10);
    expect(calls.friction).toHaveLength(10);
    expect(res.nodes[0].counts.friction).toBe(1);
  });

  it('a developer fact is an ask, a tool fact is a fact, and the saving is the cost share times the median cost', async () => {
    const w = world(0, 10, { bad: corrected });
    const { llm } = fakeLlm({
      friction: [
        { signal: 0, fact: 'Use named exports', source: 'developer', knowableAtStart: true, key: 'named exports' },
      ],
    });
    const { store, go } = run(w, llm);
    await go();
    const [ask] = store.drafts('root', 'friction');
    expect(ask.kind).toBe('ask');
    // The correction opens the second turn, after all the steps: share 1.
    expect(ask.savingUsd).toBeCloseTo(1 * 5, 5);
  });

  it('needs 2 members: a node with one member sends nothing to the LLM', async () => {
    const w = world(0, 10, { bad: corrected });
    w.nodes = [
      { id: 'root', depth: 0, members: w.attempts.map((a) => a.id) },
      { id: 'solo', parent: 'root', depth: 1, members: ['a00'] },
    ];
    const { llm, calls } = fakeLlm({
      friction: [
        { signal: 0, fact: 'x', source: 'tool', knowableAtStart: true, key: 'k' },
      ],
    });
    const { store, go } = run(w, llm);
    await go();
    expect(store.drafts('solo')).toEqual([]);
    // root: 10 members with signals; solo sent none.
    expect(calls.friction).toHaveLength(10);
  });

  it('sends only attempts that have signals', async () => {
    const w = world(0, 10, { bad: bad });
    w.attempts[0].plan = corrected;
    w.attempts[1].plan = corrected;
    const { llm, calls } = fakeLlm({});
    const { go } = run(w, llm);
    await go();
    expect(calls.friction).toHaveLength(2);
  });
});

describe('ExtractService pattern', () => {
  it('with 3 good attempts writes a playbook of the steps the bad ones lack, and a done list', async () => {
    const { llm } = fakeLlm({});
    const { store, go } = run(world(3), llm);
    const res = await go();
    const [playbook, done] = store.drafts('root', 'pattern');
    expect(playbook).toMatchObject({
      kind: 'playbook',
      source: 'pattern',
      steps: ['run make check'],
      evidenceCount: 3,
      savingUsd: null,
    });
    expect(done).toMatchObject({ kind: 'done', source: 'pattern' });
    expect(done.steps).toContain('run make check');
    expect(res.nodes[0].counts.pattern).toBe(2);
  });

  it('writes the done text as just the steps and the playbook text as a one-liner', async () => {
    const { llm } = fakeLlm({});
    const plan: Plan = {
      steps: [
        ['Read', 'src/a.ts'],
        ['Edit', 'src/a.ts'],
        ['Bash', 'make setup && make check | tail -5'],
      ],
    };
    const { store, go } = run(world(3, 10, { good: plan }), llm);
    await go();
    const [playbook, done] = store.drafts('root', 'pattern');
    expect(playbook.text).toBe('Path of 3 good attempts');
    expect(done.text).toBe('run make setup, then run make check');
    expect(done.steps).toEqual(['run make setup', 'run make check']);
  });

  it('with only 2 good attempts writes nothing', async () => {
    const { llm } = fakeLlm({});
    const { store, go } = run(world(2), llm);
    await go();
    expect(store.drafts('root', 'pattern')).toEqual([]);
  });

  it('without non-good attempts the consensus is not filtered', async () => {
    const { llm } = fakeLlm({});
    const { store, go } = run(world(10), llm);
    await go();
    const [playbook] = store.drafts('root', 'pattern');
    expect(playbook.steps).toEqual(['read src/a.ts', 'edit src/a.ts', 'run make check']);
  });
});

describe('ExtractService contrast', () => {
  const differences: PairAnalysis['differences'] = [
    { key: 'make check', text: 'Tests run with make check', kind: 'context', presentIn: 'good' },
    { key: 'named', text: 'The developer asked for named exports', kind: 'context', presentIn: 'good' },
    { key: 'ran tests', text: 'Ran the suite before finishing', kind: 'verification', presentIn: 'good' },
    { key: 'luck', text: 'Lucky guess', kind: 'chance', presentIn: 'good' },
    { key: 'approach', text: 'Used the helper', kind: 'decision', presentIn: 'good' },
    { key: 'bad only', text: 'The bad one skipped it', kind: 'context', presentIn: 'bad' },
  ];

  it('needs a good attempt and a non-good one', async () => {
    const { llm, calls } = fakeLlm({ differences });
    const all = run(world(10), llm);
    await all.go();
    const none = run(world(0), llm);
    await none.go();
    expect(calls.pair).toHaveLength(0);
  });

  it('maps differences to kinds and keeps pairs and gap', async () => {
    const { llm, calls } = fakeLlm({ differences });
    const { store, go } = run(world(5), llm);
    const res = await go();
    expect(calls.pair).toHaveLength(5);
    const found = store.drafts('root', 'contrast');
    expect(found.map((d) => [d.kind, d.text])).toEqual(
      expect.arrayContaining([
        ['fact', 'Tests run with make check'],
        ['ask', 'The developer asked for named exports'],
        ['done', 'Ran the suite before finishing'],
      ]),
    );
    // chance, decision and bad-side differences are not advice
    expect(found).toHaveLength(3);
    for (const d of found) {
      expect(d.evidenceCount).toBe(5);
      expect(d.model).toBe(SONNET);
      // gap (5 - 1) / median cost 5 = 0.8, times the median 5
      expect(d.savingUsd).toBeCloseTo(4, 5);
    }
    expect(res.nodes[0].counts.contrast).toBe(3);
  });

  it('a difference seen in fewer than 3 pairs is not an insight', async () => {
    const { llm } = fakeLlm({ differences });
    const { store, go } = run(world(2), llm);
    await go();
    expect(store.drafts('root', 'contrast')).toEqual([]);
  });

  it('analyses at most 20 pairs per node', async () => {
    const { llm, calls } = fakeLlm({ differences });
    const { go } = run(world(25, 50), llm);
    await go();
    expect(calls.pair).toHaveLength(20);
  });
});

describe('ExtractService writing', () => {
  it('reports usage per model and goes deepest nodes first', async () => {
    const w = world(5);
    const ids = w.attempts.map((a) => a.id);
    w.nodes = [
      { id: 'root', depth: 0, members: ids },
      { id: 'kid', parent: 'root', depth: 1, members: ids.slice(0, 5) },
    ];
    const { llm } = fakeLlm({
      friction: [],
      differences: [],
    });
    const res = await run(w, llm).go();
    expect(res.nodes.map((n) => n.nodeId)).toEqual(['kid', 'root']);
    // the root's pairs: 5; the kid has only good attempts: none
    expect(res.usage).toEqual([
      { model: SONNET, inputTokens: 50, outputTokens: 25 },
    ]);
  });

  it('replaces the node insights of an earlier run and leaves legacy ones', async () => {
    const w = world(3);
    const store = new FakeStore(w);
    store.rows.push({ nodeId: 'root', source: 'legacy' });
    store.rows.push({ nodeId: 'root', source: 'pattern' });
    const { llm } = fakeLlm({});
    await run(w, llm, store).go();
    expect(store.rows.filter((r) => r.source === 'legacy')).toHaveLength(1);
    // the stale pattern row is gone, 2 new ones (playbook, done) are in
    expect(store.rows.filter((r) => r.source === 'pattern')).toHaveLength(2);
    expect(store.rows.every((r) => r.source === 'legacy' || r.draft)).toBe(true);
  });

  it('answers 503 without an LLM', async () => {
    const w = world(3);
    const service = new ExtractService(new FakeStore(w), null);
    await expect(service.run({ repo: 'acme/shop' })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe('ExtractService incremental', () => {
  it('skips a node whose members and analyses did not change, and redoes the ones that did', async () => {
    const w = world(5);
    const ids = w.attempts.map((a) => a.id);
    w.nodes = [
      { id: 'root', depth: 0, members: ids },
      { id: 'kid', parent: 'root', depth: 1, members: ids.slice(0, 5) },
      { id: 'kid2', parent: 'root', depth: 1, members: ids.slice(5) },
    ];
    const { llm, calls } = fakeLlm({});
    const store = new FakeStore(w);
    const first = await run(w, llm, store).go();
    expect(first.skipped).toEqual([]);
    const pairCalls = calls.pair.length;

    const second = await run(w, llm, store).go();
    expect(second.skipped.sort()).toEqual(['kid', 'kid2', 'root']);
    expect(second.nodes.every((n) => n.skipped)).toBe(true);
    expect(calls.pair).toHaveLength(pairCalls);

    // one member of kid was analysed again
    store.analyzedAt.set('a00', '2026-12-13T23:00:00Z');
    const third = await run(w, llm, store).go();
    expect(third.skipped).toEqual(['kid2']);
  });

  it('force redoes every node even when the hash is unchanged', async () => {
    const w = world(5);
    const { llm, calls } = fakeLlm({});
    const store = new FakeStore(w);
    await run(w, llm, store).go();
    const before = calls.pair.length;
    const same = await run(w, llm, store).go();
    expect(same.skipped).toEqual(['root']);

    const service = new ExtractService(store, llm);
    const forced = await service.run({ repo: 'acme/shop', force: true });
    expect(forced.skipped).toEqual([]);
    expect(forced.nodes[0].skipped).toBe(false);
    expect(calls.pair.length).toBeGreaterThanOrEqual(before);
    expect(store.drafts('root', 'pattern').length).toBeGreaterThan(0);
  });

  it('the hash depends on the members and their analysis times, not on their order', () => {
    const at = new Map([
      ['a', '1'],
      ['b', '2'],
    ]);
    const h = extractHash(['a', 'b'], at);
    expect(extractHash(['b', 'a'], at)).toBe(h);
    expect(extractHash(['a'], at)).not.toBe(h);
    expect(
      extractHash(
        ['a', 'b'],
        new Map([
          ['a', '1'],
          ['b', '3'],
        ]),
      ),
    ).not.toBe(h);
  });
});

describe('ExtractService small repos', () => {
  const small = () => {
    const w = world(3, 5); // 3 merged and cheap, 2 closed: under the default 10
    const ids = w.attempts.map((a) => a.id);
    w.nodes = [{ id: 'root', depth: 0, members: ids }];
    return w;
  };

  it('a repo under 10 attempts still gets a pattern insight, through the repo fallback', async () => {
    const w = small();
    const { llm } = fakeLlm({});
    const { store, go } = run(w, llm);
    await go();
    const [playbook] = store.drafts('root', 'pattern');
    expect(playbook).toMatchObject({ kind: 'playbook', evidenceCount: 3 });
  });

  it('with only 2 attempts at the repo level nothing qualifies', async () => {
    const w = world(1, 2);
    const { llm } = fakeLlm({});
    const { store, go } = run(w, llm);
    await go();
    expect(store.drafts('root', 'pattern')).toEqual([]);
  });

  it('a lower minCount is a new run for an already extracted node', async () => {
    const w = small();
    const { llm } = fakeLlm({});
    const store = new FakeStore(w);
    await run(w, llm, store).go();
    expect((await run(w, llm, store).go()).skipped).toEqual(['root']);
    expect((await run(w, llm, store, 2).go()).skipped).toEqual([]);
  });

  it('the hash changes with a non-default minCount only', () => {
    const at = new Map([['a', '1']]);
    expect(extractHash(['a'], at, 10)).toBe(extractHash(['a'], at));
    expect(extractHash(['a'], at, 2)).not.toBe(extractHash(['a'], at));
  });
});
