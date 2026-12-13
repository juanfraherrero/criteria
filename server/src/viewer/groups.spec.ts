import { categoryTrees, stepTexts } from './groups.js';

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
