import type { CategoryTree, GroupNode } from '../src/viewer/groups.js';
import {
  findNode,
  insightSections,
  selection,
  visibleRows,
} from './groups-model.js';
import {
  comparable,
  delta,
  deltaLabel,
  judgeLabel,
  percent,
  usd,
} from './impact-model.js';
import { address, insightsUrl } from './routes.js';

const node = (id: string, children: GroupNode[] = []): GroupNode => ({
  id,
  name: id,
  depth: 0,
  members: 1,
  noFit: [],
  insights: [],
  children,
});
const tree = (root: GroupNode, category = 'ux'): CategoryTree => ({
  category,
  unsureRate: 0,
  newCategoryAlarm: false,
  root,
});
const insight = (kind: string, text = kind) => ({
  id: text,
  kind,
  source: 'friction',
  text,
  steps: [],
  evidenceCount: 1,
  savingUsd: null,
});

describe('Groups view', () => {
  const root = node('r', [node('a', [node('a1')]), node('b')]);

  it('lists the nodes depth first and hides what a collapsed node holds', () => {
    expect(visibleRows(root, new Set()).map((r) => r.node.id)).toEqual([
      'r',
      'a',
      'a1',
      'b',
    ]);
    const rows = visibleRows(root, new Set(['a']));
    expect(rows.map((r) => r.node.id)).toEqual(['r', 'a', 'b']);
    expect(rows[1]).toMatchObject({ expanded: false, hasChildren: true });
    expect(rows[2]).toMatchObject({ expanded: true, hasChildren: false });
  });

  it('selects the node in the URL, else the first category’s root', () => {
    const trees = [tree(root), tree(node('t'), 'tests')];
    expect(selection(trees, 'a1')?.node.id).toBe('a1');
    expect(findNode(trees, 't')?.tree.category).toBe('tests');
    expect(selection(trees, 'gone')?.node.id).toBe('r');
    expect(selection([], null)).toBeUndefined();
  });

  it('groups a node’s insights by kind in reading order and keeps unknown kinds', () => {
    const sections = insightSections([
      insight('ask'),
      insight('done'),
      insight('fact', 'one'),
      insight('fact', 'two'),
      insight('playbook'),
      insight('hint'),
    ]);
    expect(sections.map((s) => [s.label, s.items.length])).toEqual([
      ['Facts', 2],
      ['Playbook', 1],
      ['Before finishing', 1],
      ['Asks', 1],
      ['hint', 1],
    ]);
    expect(insightSections([])).toEqual([]);
  });

  it('gives Groups and Impact their own direct links under the mount', () => {
    vi.stubGlobal('location', { pathname: '/criteria/insights/groups' });
    expect(insightsUrl('groups', 'org/one')).toBe(
      '/criteria/insights/groups?repo=org%2Fone',
    );
    expect(insightsUrl('impact', 'org/one')).toBe(
      '/criteria/insights/impact?repo=org%2Fone',
    );
    expect(address('api/groups')).toBe('/criteria/api/groups');
    vi.unstubAllGlobals();
  });
});

describe('Impact view', () => {
  it('shows the cost change with Thought, lower or higher, and a dash without a baseline', () => {
    expect(delta(10, 7)).toEqual({ change: -3, percent: -30 });
    expect(deltaLabel(10, 7)).toBe('30% lower');
    expect(deltaLabel(10, 12)).toBe('20% higher');
    expect(deltaLabel(10, 10)).toBe('Same cost');
    expect(deltaLabel(null, 5)).toBe('–');
    expect(deltaLabel(0, 5)).toBe('–');
  });

  it('formats money, rates and judge counts', () => {
    expect(usd(0.1234)).toBe('$0.123');
    expect(usd(12.345)).toBe('$12.35');
    expect(usd(null)).toBe('–');
    expect(percent(0.756)).toBe('76%');
    expect(percent(null)).toBe('–');
    expect(
      judgeLabel({ judge: { win: 3, loss: 1, tie: 2 } } as never),
    ).toBe('3 won · 1 lost · 2 tied');
  });

  it('offers the side-by-side player only when both sides have a session', () => {
    const s = { id: 'x' };
    expect(
      comparable([
        { side: 'with', session: s },
        { side: 'without', session: s },
      ]),
    ).toBe(true);
    expect(
      comparable([
        { side: 'with', session: s },
        { side: 'without', session: null },
      ]),
    ).toBe(false);
  });
});
