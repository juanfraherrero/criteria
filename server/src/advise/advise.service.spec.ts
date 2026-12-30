import { describe, expect, it, vi } from 'vitest';
import type { Llm } from '../analysis/llm.js';
import type { Embedder } from '../analysis/voyage.js';
import type { Env } from '../env/env.js';
import type {
  AdviseRepository,
  LoggedAnswer,
  NodeInsight,
  RepoTree,
} from './advise.repository.js';
import type { AdviseRequest } from './advise.schemas.js';
import { AdviseService } from './advise.service.js';
import type { TreeNode } from './advise.walk.js';

const node = (
  id: string,
  parentId: string | null,
  depth: number,
  centroid: number[],
  members: number,
): TreeNode => ({
  id,
  category: 'ux',
  parentId,
  depth,
  centroid,
  members,
  name: `node ${id}`,
});

const ins = (
  id: string,
  deliverKind: string,
  extra: Partial<NodeInsight> = {},
): NodeInsight => ({
  id,
  deliverKind,
  text: `${deliverKind} ${id}`,
  steps: null,
  evidenceCount: 3,
  savingUsd: null,
  ...extra,
});

// root R > A > A1 (2 members), and R > B.
const full = (): RepoTree => ({
  nodes: [
    node('R', null, 0, [1, 0, 0], 12),
    node('A', 'R', 1, [0.9, 0.1, 0], 6),
    node('B', 'R', 1, [0, 1, 0], 6),
    node('A1', 'A', 2, [1, 0.05, 0], 2),
  ],
  insights: new Map([
    ['R', [ins('r-fact', 'fact')]],
    [
      'A',
      [
        ins('a-fact', 'fact'),
        ins('a-ask', 'ask'),
        ins('a-play', 'playbook', { steps: ['one', 'two'] }),
        ins('a-done', 'done'),
      ],
    ],
    ['A1', [ins('a1-fact', 'fact')]],
  ]),
  legacy: new Map(),
});

const one = (): RepoTree => ({
  nodes: [node('R', null, 0, [1, 0, 0], 12)],
  insights: new Map([
    [
      'R',
      [
        ins('f', 'fact'),
        ins('q', 'ask'),
        ins('p', 'playbook', { steps: ['x'] }),
        ins('d', 'done'),
      ],
    ],
  ]),
  legacy: new Map(),
});

const req = (extra: Partial<AdviseRequest> = {}): AdviseRequest => ({
  installationId: 'i',
  agent: 'claude',
  sessionId: 's1',
  repo: 'acme/shop',
  prompt: 'add an export button',
  mode: 'ask',
  ...extra,
});

function setup(
  opts: {
    tree?: RepoTree;
    answered?: boolean;
    original?: LoggedAnswer | null;
    llm?: Llm | null;
    vector?: number[];
    env?: Partial<Env>;
    noEmbedder?: boolean;
  } = {},
) {
  const log = vi.fn(async () => {});
  const repo = {
    hasAnswered: vi.fn(async () => opts.answered ?? false),
    firstAnswer: vi.fn(async () => opts.original ?? null),
    tree: vi.fn(
      async () =>
        opts.tree ?? { nodes: [], insights: new Map(), legacy: new Map() },
    ),
    nearest: vi.fn(async () => [
      { attemptId: 'a', category: 'ux', similarity: 0.8 },
    ]),
    activeInsights: vi.fn(async () => [
      { id: 'legacy-1', kind: 'repo', text: 'Run make check' },
    ]),
    log,
  };
  const embed = vi.fn(async (texts: string[]) =>
    texts.map(() => opts.vector ?? [1, 0.1, 0]),
  );
  const structured = vi.fn();
  const llm: Llm | null =
    opts.llm === undefined ? ({ structured } as Llm) : opts.llm;
  const service = new AdviseService(
    repo as unknown as AdviseRepository,
    opts.noEmbedder ? null : ({ embed } as Embedder),
    llm,
    { ADVISE_MIN_SIMILARITY: 0.35, ...opts.env } as Env,
  );
  const task = (intent = 'Add an export button to the table') =>
    structured.mockResolvedValue({
      output: { isTask: true, intent },
      usage: { model: 'm', inputTokens: 1, outputTokens: 1 },
    });
  return { service, repo, log, embed, structured, task };
}

const logged = (log: ReturnType<typeof vi.fn>) =>
  (log.mock.calls[0] as unknown as [Record<string, unknown>])[0];

describe('AdviseService', () => {
  it('gives nothing, without any model or log, to a session second prompt', async () => {
    const s = setup({ answered: true, tree: full() });
    const res = await s.service.advise(req());
    expect(res).toEqual({ additionalContext: '', reason: 'not first prompt' });
    expect(s.structured).not.toHaveBeenCalled();
    expect(s.embed).not.toHaveBeenCalled();
    expect(s.log).not.toHaveBeenCalled();
  });

  it('replays exactly the original block for eval with, with no model', async () => {
    const original: LoggedAnswer = {
      block: '[criteria] original block\n- x',
      category: 'ux',
      similarity: 0.9,
      insightIds: ['i1'],
      nodeId: 'A',
      fit: 'strong',
      kinds: ['fact'],
    };
    const s = setup({ original, tree: full() });
    const res = await s.service.advise(
      req({ sessionId: 'shadow', eval: { of: 'orig', side: 'with' } }),
    );
    expect(res).toEqual({
      additionalContext: original.block,
      reason: 'eval replay',
    });
    expect(s.repo.firstAnswer).toHaveBeenCalledWith('orig');
    expect(s.structured).not.toHaveBeenCalled();
    expect(s.embed).not.toHaveBeenCalled();
    expect(logged(s.log)).toMatchObject({
      block: original.block,
      nodeId: 'A',
      fit: 'strong',
      insightIds: ['i1'],
      injected: true,
    });
  });

  it('gives nothing for eval without, and says so when the original is unknown', async () => {
    const s = setup({ tree: full() });
    expect(
      await s.service.advise(req({ eval: { of: 'orig', side: 'without' } })),
    ).toEqual({ additionalContext: '', reason: 'eval without' });
    expect(s.embed).not.toHaveBeenCalled();
    expect(s.repo.firstAnswer).not.toHaveBeenCalled();

    const none = setup({ original: null });
    expect(
      await none.service.advise(req({ eval: { of: 'gone', side: 'with' } })),
    ).toEqual({ additionalContext: '', reason: 'eval no original' });
  });

  it('embeds the raw prompt when the Llm fails or is missing', async () => {
    const s = setup({ tree: full() });
    s.structured.mockRejectedValue(new Error('overloaded'));
    const res = await s.service.advise(req());
    expect(s.embed).toHaveBeenCalledWith(['add an export button'], 'query');
    expect(res.reason).toBe('injected');
    expect(logged(s.log)).toMatchObject({ intent: 'add an export button' });

    const no = setup({ tree: full(), llm: null });
    await no.service.advise(req());
    expect(no.embed).toHaveBeenCalledWith(['add an export button'], 'query');
  });

  it('embeds the Haiku intent and logs it', async () => {
    const s = setup({ tree: full() });
    s.task('Add an export button to the table');
    await s.service.advise(req());
    expect(s.embed).toHaveBeenCalledWith(
      ['Add an export button to the table'],
      'query',
    );
    expect(logged(s.log)).toMatchObject({
      intent: 'Add an export button to the table',
      mode: 'ask',
    });
  });

  it('gives no advice when the prompt is not a task', async () => {
    const s = setup({ tree: full() });
    s.structured.mockResolvedValue({
      output: { isTask: false, intent: 'Thanks' },
      usage: { model: 'm', inputTokens: 1, outputTokens: 1 },
    });
    const res = await s.service.advise(req({ prompt: 'thanks!' }));
    expect(res).toEqual({ additionalContext: '', reason: 'not a task' });
    expect(s.embed).not.toHaveBeenCalled();
    expect(logged(s.log)).toMatchObject({ injected: false, block: '' });
  });

  it('walks to the deepest node with enough members and insights', async () => {
    const s = setup({ tree: full() });
    s.task();
    const res = await s.service.advise(req());
    // R > A > A1, but A1 has 2 members: A is the deepest with evidence.
    expect(res.reason).toBe('injected');
    expect(res.additionalContext).toContain('Similar to "node A" (6 earlier');
    expect(res.additionalContext).toContain('fact a-fact');
    expect(res.additionalContext).not.toContain('a1-fact');
    expect(res.additionalContext).not.toContain('r-fact');
    expect(logged(s.log)).toMatchObject({
      nodeId: 'A',
      fit: 'strong',
      category: 'ux',
    });
  });

  it('gives a strong fit facts, the playbook, done and asks, in the asked mode', async () => {
    const s = setup({ tree: one() });
    s.task();
    const res = await s.service.advise(req({ mode: 'assume' }));
    expect(res.additionalContext).toContain('Repo facts:');
    expect(res.additionalContext).toContain('1. x');
    expect(res.additionalContext).toContain('Before finishing:');
    expect(res.additionalContext).toContain(
      'assume the most reasonable answer and state it: ask q',
    );
    expect(logged(s.log)).toMatchObject({
      kinds: expect.arrayContaining(['fact', 'playbook', 'done', 'ask']),
      mode: 'assume',
    });
  });

  it('gives a weak fit only facts and done', async () => {
    // cosine([0.42, 0.9075, 0], [1, 0, 0]) = 0.42: between weak and strong.
    const s = setup({ tree: one(), vector: [0.42, 0.9075, 0] });
    s.task();
    const res = await s.service.advise(req());
    expect(res.reason).toBe('injected');
    expect(res.additionalContext).toContain('Repo facts:');
    expect(res.additionalContext).toContain('Before finishing:');
    expect(res.additionalContext).not.toContain('Path that worked');
    expect(res.additionalContext).not.toContain('ask the developer');
    expect(logged(s.log)).toMatchObject({
      fit: 'weak',
      kinds: ['fact', 'done'],
    });
  });

  it('gives nothing for a poor fit, and logs where the walk ended', async () => {
    const s = setup({ tree: one(), vector: [0, 0, 1] });
    s.task();
    const res = await s.service.advise(req());
    expect(res).toEqual({ additionalContext: '', reason: 'no match' });
    expect(logged(s.log)).toMatchObject({ nodeId: 'R', fit: 'none' });
  });

  it('says no insights when no node on the path has evidence', async () => {
    const t = one();
    t.insights = new Map();
    const s = setup({ tree: t });
    s.task();
    const res = await s.service.advise(req());
    expect(res.reason).toBe('no insights');
  });

  it('the fit thresholds default to 0.5 and 0.35, and the env overrides them', async () => {
    // cosine = 0.45
    const v = [0.45, 0.893, 0];
    const dflt = setup({ tree: one(), vector: v });
    dflt.task();
    await dflt.service.advise(req());
    expect(logged(dflt.log)).toMatchObject({ fit: 'weak' });

    const strict = setup({
      tree: one(),
      vector: v,
      env: { ADVISE_FIT_STRONG: 0.4, ADVISE_FIT_WEAK: 0.3 },
    });
    strict.task();
    await strict.service.advise(req());
    expect(logged(strict.log)).toMatchObject({ fit: 'strong' });

    const high = setup({
      tree: one(),
      vector: v,
      env: { ADVISE_FIT_STRONG: 0.9, ADVISE_FIT_WEAK: 0.8 },
    });
    high.task();
    expect((await high.service.advise(req())).reason).toBe('no match');
  });

  it('delivers the category legacy insights together with the node ones', async () => {
    const t = full();
    t.legacy = new Map([
      [
        'ux',
        [
          ins('l-fact', 'fact', { text: 'Run make check', evidenceCount: 2 }),
          ins('l-ask', 'ask', { text: 'Which table?' }),
        ],
      ],
    ]);
    const s = setup({ tree: t });
    s.task();
    const res = await s.service.advise(req());
    expect(res.additionalContext).toContain('Similar to "node A"');
    expect(res.additionalContext).toContain('fact a-fact');
    expect(res.additionalContext).toContain('Run make check');
    expect(res.additionalContext).toContain('Which table?');
    expect(logged(s.log)).toMatchObject({
      nodeId: 'A',
      insightIds: expect.arrayContaining(['a-fact', 'l-fact', 'l-ask']),
    });
  });

  it('delivers the category legacy insights when no node has pipeline insights', async () => {
    const t = full();
    t.insights = new Map();
    t.legacy = new Map([['ux', [ins('l-fact', 'fact', { text: 'Run make check' })]]]);
    const s = setup({ tree: t });
    s.task();
    const res = await s.service.advise(req());
    expect(res.reason).toBe('injected');
    // named after the category root, with its member count
    expect(res.additionalContext).toContain('Similar to "node R" (12 earlier');
    expect(res.additionalContext).toContain('- Run make check');
    expect(logged(s.log)).toMatchObject({
      insightIds: ['l-fact'],
      category: 'ux',
    });
  });

  it('without an embedder, picks the group by words as a weak fit, with no model', async () => {
    const t = one();
    t.insights = new Map([
      [
        'R',
        [
          ins('f', 'fact', { text: 'The export button lives in the table toolbar.' }),
          ins('d', 'done', { text: 'Check the export works on an empty table.' }),
        ],
      ],
    ]);
    const s = setup({ tree: t, noEmbedder: true });
    const res = await s.service.advise(req({ prompt: 'add a CSV export to the orders table' }));
    expect(res.reason).toBe('injected');
    expect(res.additionalContext).toContain('toolbar');
    expect(s.structured).not.toHaveBeenCalled();
    expect(s.embed).not.toHaveBeenCalled();
    expect(logged(s.log)).toMatchObject({ fit: 'weak', nodeId: 'R' });

    const miss = setup({ tree: t, noEmbedder: true });
    expect((await miss.service.advise(req({ prompt: 'rotate the payment keys' }))).reason).toBe('no match');
    // The category's legacy insights count, and are delivered, too.
    const legacyOnly = one();
    legacyOnly.insights = new Map();
    legacyOnly.legacy = new Map([
      ['ux', [ins('l', 'fact', { text: 'Run make check before the export tests.' })]],
    ]);
    const viaLegacy = setup({ tree: legacyOnly, noEmbedder: true });
    const res2 = await viaLegacy.service.advise(req({ prompt: 'add export tests for the orders' }));
    expect(res2.reason).toBe('injected');
    expect(res2.additionalContext).toContain('make check');

    const empty = setup({ noEmbedder: true });
    expect((await empty.service.advise(req())).reason).toBe('no embedder');
  });

  it('falls back to the legacy vote when the repo has no groups', async () => {
    const s = setup();
    const res = await s.service.advise(req());
    expect(res.reason).toBe('injected');
    expect(res.additionalContext).toMatch(/^\[criteria\] What earlier ux tasks/);
    expect(res.additionalContext).toContain('- Run make check');
    expect(s.structured).not.toHaveBeenCalled(); // no Haiku on the legacy path
    expect(s.embed).toHaveBeenCalledWith(['add an export button'], 'query');
    expect(logged(s.log)).toMatchObject({
      block: res.additionalContext,
      insightIds: ['legacy-1'],
    });
  });

  it('keeps a repo tree for a minute', async () => {
    const s = setup({ tree: full() });
    s.task();
    await s.service.advise(req({ sessionId: 'a' }));
    await s.service.advise(req({ sessionId: 'b' }));
    expect(s.repo.tree).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 61_000);
      await s.service.advise(req({ sessionId: 'c' }));
    } finally {
      vi.useRealTimers();
    }
    expect(s.repo.tree).toHaveBeenCalledTimes(2);
  });

  it('logs every answer with its block, and answers "" on an error', async () => {
    const none = setup();
    await none.service.advise(req({ repo: undefined }));
    expect(logged(none.log)).toMatchObject({
      reason: 'no repo',
      block: '',
      injected: false,
    });

    const s = setup({ tree: full() });
    s.task();
    const res = await s.service.advise(req());
    expect(logged(s.log)).toMatchObject({
      block: res.additionalContext,
      reason: 'injected',
      injected: true,
      sessionId: 's1',
    });

    const broken = setup({ tree: full() });
    broken.embed.mockRejectedValue(new Error('voyage down'));
    broken.task();
    expect(await broken.service.advise(req())).toEqual({
      additionalContext: '',
      reason: 'error',
    });
    expect(logged(broken.log)).toMatchObject({ reason: 'error' });
  });
});
