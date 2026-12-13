import type { EngineNode, EngineTree } from '../src/viewer/groups.js';
import {
  ZERO,
  clampOffset,
  dragOffset,
  giveWay,
  moved,
  releaseVelocity,
  settled,
  shift,
  springStep,
} from './engine-drag.js';
import {
  attemptCount,
  breadcrumb,
  groupAttempts,
  matchingGroups,
  overview,
  changedNodes,
  duration,
  errorText,
  findNode,
  highlightTargets,
  levelsBelow,
  pipelineOptions,
  selection,
  shownDepth,
  shownNodes,
  staggered,
  summarize,
  toggle,
} from './engine-model.js';
import { spring } from './engine-motion.js';

const node = (
  id: string,
  children: EngineNode[] = [],
  over: Partial<EngineNode> = {},
): EngineNode => ({
  id,
  name: id,
  depth: 0,
  members: 1,
  noFit: [],
  insights: [],
  children,
  ...(children.length ? {} : { attempts: [] }),
  ...over,
});
// r → a (→ a1, a2), b
const at = (n: EngineNode, depth: number): EngineNode => ({
  ...n,
  depth,
  children: n.children.map((c) => at(c, depth + 1)),
});
const root = () =>
  at(node('r', [node('a', [node('a1'), node('a2')]), node('b')]), 0);
const tree = (r: EngineNode, category = 'ux'): EngineTree => ({
  category,
  unsureRate: 0,
  newCategoryAlarm: false,
  legacyInsights: [],
  root: r,
});
const insight = (id: string) => ({
  id,
  kind: 'fact',
  source: 'friction',
  text: id,
  steps: [],
  evidenceCount: 1,
  savingUsd: null,
});

describe('Engine expand and collapse', () => {
  it('shows the children of an expanded group only, one level at a time', () => {
    const r = root();
    const none = new Set<string>();
    expect(shownNodes(r, none).map((x) => x.node.id)).toEqual(['r']);
    const one = toggle(none, r);
    expect(shownNodes(r, one).map((x) => x.node.id)).toEqual(['r', 'a', 'b']);
    const two = toggle(one, r.children[0]);
    const rows = shownNodes(r, two);
    expect(rows.map((x) => x.node.id)).toEqual(['r', 'a', 'a1', 'a2', 'b']);
    expect(rows[2].parent?.id).toBe('a');
    expect(shownDepth(r, none)).toBe(0);
    expect(shownDepth(r, one)).toBe(1);
    expect(shownDepth(r, two)).toBe(2);
  });

  it('collapsing folds everything below, so opening again shows one level', () => {
    const r = root();
    const open = new Set(['r', 'a']);
    const closed = toggle(open, r);
    expect([...closed]).toEqual([]);
    expect(shownNodes(r, toggle(closed, r)).map((x) => x.node.id)).toEqual([
      'r',
      'a',
      'b',
    ]);
    expect(open.has('r')).toBe(true); // the old set is untouched
  });

  it('counts the levels below a group', () => {
    const r = root();
    expect(levelsBelow(r)).toBe(2);
    expect(levelsBelow(r.children[1])).toBe(0);
  });

  it('finds a node in any tree, else falls back to the first root', () => {
    const trees = [tree(root()), tree(node('t'), 'tests')];
    expect(findNode(trees, 'a2')?.node.id).toBe('a2');
    expect(findNode(trees, 't')?.tree.category).toBe('tests');
    expect(selection(trees, 'zzz')?.node.id).toBe('r');
    expect(selection([], null)).toBeUndefined();
  });
});

describe('Engine explorer', () => {
  it('counts attempts once and separates group insights from older category insights', () => {
    const r = root();
    r.members = 11;
    r.insights = [insight('one')];
    r.children[0].children[0].insights = [insight('two')];
    const t = tree(r);
    t.legacyInsights = [insight('old')];
    expect(overview([t, tree(node('other'))])).toEqual({
      attempts: 12,
      groups: 6,
      insights: 2,
    });
    expect(overview([])).toEqual({ attempts: 0, groups: 0, insights: 0 });
  });

  it('finds nested groups by name or category without opening their parents', () => {
    const trees = [tree(root()), tree(node('t'), 'tests')];
    expect(matchingGroups(trees, '  A1 ').map((x) => x.node.id)).toEqual([
      'a1',
    ]);
    expect(matchingGroups(trees, 'ui / ux')).toHaveLength(5);
    expect(matchingGroups(trees, 'tests')[0].tree).toBe(trees[1]);
    expect(matchingGroups(trees, 'missing')).toEqual([]);
  });

  it('collects the attempts of the selected branch in tree order', () => {
    const r = root();
    const attempt = {
      id: 'first',
      branch: 'feat',
      intent: null,
      outcome: 'merged',
      costUsd: null,
      costSource: null,
      sessions: [],
    };
    r.children[0].children[1].attempts = [attempt];
    r.children[1].attempts = [{ ...attempt, id: 'second' }];
    expect(groupAttempts(r).map((a) => a.id)).toEqual(['first', 'second']);
    expect(groupAttempts(r.children[0])).toEqual([attempt]);
    expect(groupAttempts(r.children[0].children[0])).toEqual([]);
  });
});

describe('Engine level breadcrumb', () => {
  it('goes category → level 1 → level 2 down to the selected node', () => {
    const t = tree(root());
    expect(breadcrumb(t, 'a2')).toEqual([
      { id: 'r', name: 'r', level: 'Category' },
      { id: 'a', name: 'a', level: 'Level 1' },
      { id: 'a2', name: 'a2', level: 'Level 2' },
    ]);
    expect(breadcrumb(t, 'r').map((c) => c.level)).toEqual(['Category']);
    expect(breadcrumb(t, 'b').map((c) => c.level)).toEqual([
      'Category',
      'Level 1',
    ]);
  });

  it('falls back to the category for an unknown node', () => {
    expect(breadcrumb(tree(root()), 'nope').map((c) => c.id)).toEqual(['r']);
  });
});

describe('Engine changes after a run', () => {
  it('marks new nodes and nodes whose members, no-fit or insights changed', () => {
    const before = [tree(root())];
    const next = root();
    next.children[0].members = 4; // a
    next.children[1].insights = [insight('i1')]; // b
    next.children[0].children[0].noFit = ['x']; // a1
    const after = [tree(next)];
    expect([...changedNodes(before, after)].sort()).toEqual(['a', 'a1', 'b']);
    const grown = root();
    grown.children[1].children = [at(node('c'), 2)];
    expect([...changedNodes(before, [tree(grown)])]).toEqual(['c']);
  });

  it('marks nothing on the first load or when nothing moved', () => {
    expect(changedNodes(undefined, [tree(root())]).size).toBe(0);
    expect(changedNodes([tree(root())], [tree(root())]).size).toBe(0);
  });

  it('shows a change under a collapsed group on the group that is on screen', () => {
    const trees = [tree(root())];
    const changed = new Set(['a1', 'b']);
    expect([...highlightTargets(trees, changed, new Set())].sort()).toEqual([
      'r',
    ]);
    expect(
      [...highlightTargets(trees, changed, new Set(['r']))].sort(),
    ).toEqual(['a', 'b']);
    expect(
      [...highlightTargets(trees, changed, new Set(['r', 'a']))].sort(),
    ).toEqual(['a1', 'b']);
  });
});

describe('Engine actions', () => {
  it('lowers the pipeline thresholds under 50 attempts and keeps the defaults above', () => {
    expect(pipelineOptions(49)).toEqual({
      minSplit: 3,
      minLeaf: 2,
      minCount: 3,
    });
    expect(pipelineOptions(0)).toEqual({
      minSplit: 3,
      minLeaf: 2,
      minCount: 3,
    });
    expect(pipelineOptions(50)).toEqual({});
    const r = root();
    r.members = 30;
    expect(attemptCount([tree(r), tree(node('t', [], { members: 5 }))])).toBe(
      35,
    );
  });

  it('summarises each action with counts and merges the LLM usage per model', () => {
    expect(
      summarize('sync', {
        features: { total: 5, merged: 3 },
        attempts: { merged: 3, closed: 1, abandoned: 2, in_progress: 0 },
      }).metrics,
    ).toEqual([
      { label: 'Features', value: '5' },
      { label: 'Merged', value: '3' },
      { label: 'Attempts', value: '6' },
      { label: 'Abandoned', value: '2' },
    ]);
    const insights = summarize('insights', {
      analyzed: 4,
      skipped: 1,
      embedded: 4,
      categories: {
        ux: { attempts: 4, insights: 2 },
        tests: { attempts: 1, insights: 1 },
      },
      usage: [{ model: 'm', inputTokens: 10, outputTokens: 5 }],
    });
    expect(insights.metrics[3]).toEqual({ label: 'Insights', value: '3' });
    expect(insights.usage).toEqual([
      { model: 'm', inputTokens: 10, outputTokens: 5 },
    ]);
    const pipeline = summarize('pipeline', {
      categories: [
        { category: 'ux', nodes: 3 },
        { category: 'tests', nodes: 1 },
      ],
      extract: {
        nodes: [{ counts: { friction: 2, pattern: 1, contrast: 0 } }],
        skipped: ['x'],
        usage: [
          { model: 'b', inputTokens: 1, outputTokens: 1 },
          { model: 'a', inputTokens: 2, outputTokens: 3 },
          { model: 'b', inputTokens: 4, outputTokens: 4 },
        ],
      },
    });
    expect(pipeline.metrics.map((m) => m.value)).toEqual(['2', '4', '3', '1']);
    expect(pipeline.usage).toEqual([
      { model: 'a', inputTokens: 2, outputTokens: 3 },
      { model: 'b', inputTokens: 5, outputTokens: 5 },
    ]);
    expect(summarize('sync', null).metrics[0].value).toBe('0');
  });

  it('reads durations and error responses as one line', () => {
    expect(duration(2400)).toBe('2.4 s');
    expect(duration(42_000)).toBe('42 s');
    expect(duration(125_000)).toBe('2 min 5 s');
    expect(
      errorText(409, {
        message: 'pipeline is already running for a/b',
        running: { startedAt: '2026-12-13T10:01:02.000Z' },
      }),
    ).toBe(
      'pipeline is already running for a/b (started 10:01:02 UTC). Wait for it to finish.',
    );
    expect(errorText(400, { message: ['repo must be owner/name', 'x'] })).toBe(
      'repo must be owner/name; x',
    );
    expect(errorText(502, undefined)).toBe('The server answered 502.');
  });
});

describe('Engine drag maths', () => {
  const base = { left: 100, top: 50, width: 200, height: 80 };
  const bounds = { left: 0, top: 0, width: 600, height: 400 };

  it('follows the pointer from where the group already was', () => {
    expect(
      dragOffset({ x: 5, y: -3 }, { x: 10, y: 10 }, { x: 30, y: 4 }),
    ).toEqual({
      x: 25,
      y: -9,
    });
    expect(moved({ x: 0, y: 0 }, { x: 3, y: 3 }, 5)).toBe(false);
    expect(moved({ x: 0, y: 0 }, { x: 4, y: 4 }, 5)).toBe(true);
  });

  it('keeps a group inside the canvas', () => {
    expect(clampOffset({ x: 50, y: 20 }, base, bounds)).toEqual({
      x: 50,
      y: 20,
    });
    expect(clampOffset({ x: -500, y: -500 }, base, bounds)).toEqual({
      x: -100,
      y: -50,
    });
    expect(clampOffset({ x: 900, y: 900 }, base, bounds)).toEqual({
      x: 300,
      y: 270,
    });
    // wider than the canvas: stays put
    expect(
      clampOffset({ x: 40, y: 0 }, { ...base, width: 700 }, bounds).x,
    ).toBe(0);
  });

  it('makes neighbours give way, more the closer they are, and not at all when far', () => {
    const dragged = { left: 0, top: 0, width: 100, height: 100 };
    const touching = { left: 100, top: 0, width: 100, height: 100 };
    const near = { left: 114, top: 0, width: 100, height: 100 };
    const far = { left: 200, top: 0, width: 100, height: 100 };
    const a = giveWay(dragged, touching);
    const b = giveWay(dragged, near);
    expect(a.x).toBeCloseTo(14);
    expect(a.y).toBeCloseTo(0);
    expect(b.x).toBeGreaterThan(0);
    expect(b.x).toBeLessThan(a.x);
    expect(giveWay(dragged, far)).toEqual(ZERO);
    // above: pushed up; overlapping: pushed along the centres, full strength
    expect(
      giveWay(dragged, { ...touching, left: 0, top: -100 }).y,
    ).toBeLessThan(0);
    expect(
      Math.hypot(giveWay(dragged, shift(dragged, { x: 10, y: 0 })).x, 0),
    ).toBeCloseTo(14);
  });

  it('measures the release velocity over the last moments only', () => {
    expect(releaseVelocity([])).toEqual(ZERO);
    expect(releaseVelocity([{ x: 0, y: 0, t: 0 }])).toEqual(ZERO);
    const v = releaseVelocity([
      { x: 0, y: 0, t: 0 },
      { x: 500, y: 0, t: 100 }, // too old for the 80 ms window
      { x: 510, y: 10, t: 150 },
      { x: 530, y: 30, t: 170 },
    ]);
    expect(v.x).toBeCloseTo(((530 - 500) / 70) * 1000, 0);
    expect(v.y).toBeGreaterThan(0);
  });

  it('settles a spring to zero with a small overshoot', () => {
    let s = { x: 20, v: 0 };
    let min = 0;
    let steps = 0;
    while (!settled(s) && steps < 600) {
      s = springStep(s, 1 / 60);
      min = Math.min(min, s.x);
      steps++;
    }
    expect(settled(s)).toBe(true);
    expect(steps).toBeLessThan(90); // about a second at 60 fps
    expect(min).toBeLessThan(0); // it overshoots
    expect(min).toBeGreaterThan(-5); // but only a little
  });
});

describe('Engine reduced motion', () => {
  let frames: FrameRequestCallback[];
  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });
  afterEach(() => vi.unstubAllGlobals());

  it('jumps to the end without a single frame when motion is reduced', () => {
    const apply = vi.fn();
    const done = vi.fn();
    spring({ x: 12, y: -8 }, { x: 300, y: 0 }, true, apply, done);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith({ x: 0, y: 0 });
    expect(done).toHaveBeenCalledOnce();
    expect(frames).toHaveLength(0);
  });

  it('runs frames only until settled, then stops by itself', () => {
    const apply = vi.fn();
    const done = vi.fn();
    spring({ x: 12, y: 0 }, { x: 0, y: 0 }, false, apply, done);
    expect(apply).toHaveBeenLastCalledWith({ x: 12, y: 0 });
    let now = 0;
    while (frames.length && !done.mock.calls.length && now < 5000) {
      const cb = frames.shift()!;
      now += 16;
      cb(now);
    }
    expect(done).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenLastCalledWith({ x: 0, y: 0 });
    expect(frames).toHaveLength(0); // nothing scheduled while idle
  });

  it('does nothing when there is nothing to settle', () => {
    const apply = vi.fn();
    spring(ZERO, ZERO, false, apply);
    expect(frames).toHaveLength(0);
    expect(apply).toHaveBeenCalledWith({ x: 0, y: 0 });
  });

  it('staggers children one after another and finishes them all together', () => {
    expect(staggered(0, 0, 3)).toBe(0);
    expect(staggered(0.25, 0, 3)).toBeGreaterThan(staggered(0.25, 2, 3));
    expect(staggered(0.25, 2, 3)).toBe(0);
    expect(staggered(1, 2, 3)).toBe(1);
    expect(staggered(1, 0, 1)).toBe(1);
    expect(staggered(Infinity, 1, 3)).toBe(1); // a finished (reduced) animation
  });
});
