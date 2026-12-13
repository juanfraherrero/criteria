import { categoryTrees, engineTrees, stepTexts } from './groups.js';

const group = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  category: 'ux',
  parentId: null,
  depth: 0,
  members: 10,
  name: null,
  noFit: [],
  ...over,
});
const insight = (id: string, nodeId: string, over = {}) => ({
  id,
  nodeId,
  kind: 'fact',
  source: 'friction',
  text: 'Run make check first',
  steps: null,
  evidenceCount: 2,
  savingUsd: null,
  ...over,
});

describe('Group trees', () => {
  it('nests nodes under their parents, biggest first, with their insights and no-fit attempts', () => {
    const trees = categoryTrees(
      [
        group('r', { name: 'UI work', members: 9 }),
        group('small', { parentId: 'r', depth: 1, members: 2, name: 'Icons' }),
        group('big', {
          parentId: 'r',
          depth: 1,
          members: 6,
          name: 'Forms',
          noFit: ['a1', 7, 'a2'],
        }),
        group('t', { category: 'tests', members: 3 }),
      ],
      [insight('i1', 'big'), insight('i2', 'nowhere')],
      0.1,
    );
    expect(trees.map((t) => t.category)).toEqual(['tests', 'ux']);
    const ux = trees[1].root;
    expect(ux.name).toBe('UI work');
    expect(ux.children.map((c) => c.name)).toEqual(['Forms', 'Icons']);
    expect(ux.children[0].noFit).toEqual(['a1', 'a2']);
    expect(ux.children[0].insights).toEqual([
      expect.objectContaining({ id: 'i1', kind: 'fact', evidenceCount: 2 }),
    ]);
    expect(trees[0].root.name).toBe('tests');
  });

  it('raises the new-category alarm only above 30% unsure', () => {
    const rows = [group('r')];
    expect(categoryTrees(rows, [], 0.3)[0]).toMatchObject({
      unsureRate: 0.3,
      newCategoryAlarm: false,
    });
    expect(categoryTrees(rows, [], 0.31)[0].newCategoryAlarm).toBe(true);
    expect(categoryTrees([], [], 0.9)).toEqual([]);
  });

  it('reads playbook steps from strings or action and target, and drops anything else', () => {
    expect(
      stepTexts([
        'read the test',
        { text: 'edit schema' },
        { action: 'run', target: 'make check' },
        { action: 'commit' },
        42,
        null,
      ]),
    ).toEqual(['read the test', 'edit schema', 'run make check', 'commit']);
    expect(stepTexts({ not: 'a list' })).toEqual([]);
  });
});

describe('Engine trees', () => {
  it('puts attempts on leaves only and the category legacy insights on its tree', () => {
    const attempt = (id: string, nodeId: string, over = {}) => ({
      nodeId,
      id,
      branch: 'feat/' + id,
      intent: 'add a field',
      outcome: 'merged',
      costUsd: 1.5,
      costSource: 'reported' as const,
      sessions: [
        { id: 's1', externalId: 'e1', agent: 'claude', startedAt: 'x' },
        { nope: true },
      ],
      ...over,
    });
    const trees = engineTrees(
      [
        group('r', { members: 3 }),
        group('c1', { parentId: 'r', depth: 1, members: 2 }),
        group('c2', { parentId: 'r', depth: 1, members: 1 }),
        group('t', { category: 'tests', members: 1 }),
      ],
      [insight('i1', 'c1')],
      [
        {
          id: 'l1',
          category: 'ux',
          kind: 'repo',
          text: 'old',
          evidenceCount: 4,
        },
        {
          id: 'l2',
          category: 'tests',
          kind: 'intent',
          text: 'other',
          evidenceCount: 0,
        },
      ],
      [
        attempt('a1', 'c1'),
        attempt('a2', 'c1', {
          costUsd: null,
          costSource: null,
          outcome: 'closed',
        }),
        attempt('a3', 'c2'),
        attempt('a4', 't'),
        attempt('ghost', 'r'), // the root has children: not shown
      ],
      0.1,
    );
    const ux = trees.find((t) => t.category === 'ux')!;
    expect(ux.root.attempts).toBeUndefined();
    const [c1, c2] = ux.root.children;
    expect(c1.attempts?.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(c1.attempts?.[0].costSource).toBe('reported');
    expect(c1.attempts?.[0].sessions).toEqual([
      { id: 's1', externalId: 'e1', agent: 'claude', startedAt: 'x' },
    ]);
    expect(c1.attempts?.[1]).toMatchObject({
      costUsd: null,
      outcome: 'closed',
    });
    expect(c2.attempts).toHaveLength(1);
    expect(c1.insights).toHaveLength(1);
    expect(ux.legacyInsights).toEqual([
      expect.objectContaining({ id: 'l1', source: 'legacy', evidenceCount: 4 }),
    ]);
    const tests = trees.find((t) => t.category === 'tests')!;
    expect(tests.root.attempts?.map((a) => a.id)).toEqual(['a4']);
    expect(tests.legacyInsights).toHaveLength(1);
  });
});
