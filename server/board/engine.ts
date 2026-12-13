import {
  ChevronRight,
  CircleCheck,
  CircleMinus,
  CircleX,
  GripVertical,
  Layers,
  RefreshCw,
  Sparkles,
  TriangleAlert,
  Workflow,
} from 'lucide';
import type { IconNode } from 'lucide';
import type { Workspace } from '../src/criteria/workspace.js';
import type {
  AttemptChip,
  EngineNode,
  EngineTree,
} from '../src/viewer/groups.js';
import {
  type Rect,
  type Sample,
  type Vec,
  ZERO,
  add,
  clampOffset,
  dragOffset,
  giveWay,
  moved,
  releaseVelocity,
  shift,
  sub,
} from './engine-drag.js';
import {
  type EngineAction,
  type RunSummary,
  actionLabels,
  attemptCount,
  breadcrumb,
  canExpand,
  changedNodes,
  duration,
  errorText,
  highlightTargets,
  levelsBelow,
  outcomeLabel,
  pipelineOptions,
  selection,
  shownDepth,
  staggered,
  summarize,
  toggle,
} from './engine-model.js';
import { spring } from './engine-motion.js';
import { insightBlocks } from './groups.js';
import { sourceLabel, unsureLabel } from './groups-model.js';
import { ApiError, SignInRequired, read, send } from './live.js';
import { categoryLabel } from './model.js';
import type { GraphMotion } from './motion.js';
import { repositoryPicker } from './repository.js';
import { address, runUrl } from './routes.js';
import { el, heading, icon } from './ui.js';
import './engine.css';

const buttons: Record<EngineAction, { shape: IconNode; hint: string }> = {
  sync: {
    shape: RefreshCw,
    hint: 'Pull requests from GitHub into features, sessions into attempts',
  },
  insights: {
    shape: Sparkles,
    hint: 'Analyse each attempt with the language model',
  },
  pipeline: {
    shape: Workflow,
    hint: 'Group the attempts, then extract insights for every group',
  },
};
const outcomeIcons: Record<string, IconNode> = {
  merged: CircleCheck,
  closed: CircleX,
};
const usd = (v: number | null) => (v == null ? '–' : '$' + v.toFixed(2));
const FLASH_MS = 2600;

// Watch how thought groups traces and what it learns: the k-means tree one
// level at a time, the insights of the group you pick, and buttons that run
// the engine. Every value goes in as text. Nothing moves unless you act.
export function engineView(
  ws: Workspace,
  params: URLSearchParams,
  motion: GraphMotion,
  signal: AbortSignal,
) {
  const repo = ws.repos.find((r) => r === params.get('repo')) ?? ws.repos[0];
  const title = heading(
    'Engine',
    'How thought groups traces, and what it learns from them.',
  );
  const top = el('div', 'page-bar', title);
  const page = el('article', 'workspace-page view-stack engine', top);
  if (!repo) {
    page.append(el('p', 'empty', 'No repositories have been analyzed yet.'));
    return page;
  }
  top.append(
    repositoryPicker(
      ws.repos,
      repo,
      (r) => address('engine') + '?' + new URLSearchParams({ repo: r }),
    ),
  );

  let trees: EngineTree[] = [];
  let expanded: ReadonlySet<string> = new Set();
  let selectedId: string | null = params.get('node');
  let flashing = new Set<string>();
  let busy: EngineAction | null = null;
  let suppressClick = false;
  const offsets = new Map<string, Vec>(); // dragged positions: UI state only
  let springs: (() => void)[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const query = 'engine?repo=' + encodeURIComponent(repo);

  const actions = el('div', 'engine-actions');
  const run = el('section', 'engine-run');
  run.setAttribute('aria-live', 'polite');
  const levels = el('nav', 'engine-levels');
  levels.setAttribute('aria-label', 'Level of the selected group');
  const canvas = el('div', 'engine-canvas');
  const detail = el('aside', 'group-detail');
  detail.setAttribute('aria-label', 'Insights of the selected group');
  detail.setAttribute('aria-live', 'polite');
  const layout = el('div', 'engine-layout', canvas, detail);
  const body = el('div', 'engine-body', levels, layout);
  // Always visible: what a trace chip's icon, border and cost mean.
  const legend = el('ul', 'engine-legend');
  legend.setAttribute('aria-label', 'Trace chip legend');
  for (const [cls, shape, text] of [
    ['outcome-merged', CircleCheck, 'merged'],
    ['outcome-closed', CircleX, 'closed'],
    ['outcome-abandoned', CircleMinus, 'abandoned or in progress'],
  ] as const) {
    legend.append(
      el(
        'li',
        'engine-legend-item',
        el('span', 'engine-legend-swatch ' + cls, icon(shape)),
        text,
      ),
    );
  }
  legend.append(
    el(
      'li',
      'engine-legend-item',
      el('small', 'engine-legend-dash', '–'),
      'cost unknown',
    ),
  );
  page.append(actions, legend, run, body);

  signal.addEventListener('abort', () => {
    for (const t of timers) clearTimeout(t);
    stopSprings();
  });
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
  };
  function stopSprings() {
    for (const stop of springs) stop();
    springs = [];
  }

  // ── Drawing ───────────────────────────────────────────────────────────────

  function syncUrl() {
    const url = new URL(location.href);
    if (selectedId) url.searchParams.set('node', selectedId);
    history.replaceState(null, '', url);
  }

  function chip(a: AttemptChip) {
    const session = a.sessions[0];
    const label = a.intent || a.branch;
    const inner: (string | Node)[] = [
      icon(outcomeIcons[a.outcome] ?? CircleMinus),
      el('span', 'engine-chip-label', label),
      el('small', 'engine-chip-cost', usd(a.costUsd)),
    ];
    const node = session
      ? el('a', 'engine-chip', ...inner)
      : el('span', 'engine-chip', ...inner);
    node.classList.add(
      'outcome-' + (a.outcome in outcomeIcons ? a.outcome : 'abandoned'),
    );
    if (node instanceof HTMLAnchorElement && session)
      node.href = runUrl({ id: session.id });
    node.title =
      a.branch +
      (a.intent ? ' · ' + a.intent : '') +
      ' · ' +
      outcomeLabel(a.outcome) +
      (session ? '' : ' · no trace recorded');
    return node;
  }

  function branch(
    node: EngineNode,
    tree: EngineTree,
    entering: HTMLElement[],
    enteringParent: string | null,
    parentId: string | null,
  ) {
    const open = expanded.has(node.id);
    const wrap = el('div', 'engine-branch');
    wrap.dataset.node = node.id;
    const own = offsets.get(node.id);
    if (own) wrap.style.translate = own.x + 'px ' + own.y + 'px';
    const card = el('div', 'engine-card');
    card.dataset.depth = String(node.depth);
    if (node.id === selection(trees, selectedId)?.node.id)
      card.classList.add('is-selected');
    if (flashing.has(node.id)) card.classList.add('is-changed');
    const isNew = enteringParent !== null && parentId === enteringParent;
    if (isNew) entering.push(card);

    const below = levelsBelow(node);
    const meta = el(
      'small',
      '',
      node.members +
        (node.members === 1 ? ' attempt' : ' attempts') +
        ' · ' +
        (below
          ? below + (below === 1 ? ' level' : ' levels') + ' below'
          : 'leaf'),
    );
    const head = el(
      'button',
      'engine-head',
      el('span', 'engine-grip', icon(GripVertical)),
      el('span', 'engine-name', el('strong', '', node.name), meta),
    );
    head.type = 'button';
    if (canExpand(node)) {
      head.setAttribute('aria-expanded', String(open));
      head.append(icon(ChevronRight));
    }
    if (node.id === selection(trees, selectedId)?.node.id)
      head.setAttribute('aria-current', 'true');
    head.setAttribute(
      'aria-label',
      node.name +
        ', ' +
        node.members +
        ' attempts' +
        (canExpand(node) ? (open ? ', expanded' : ', collapsed') : ''),
    );
    head.onclick = () => {
      if (suppressClick) return;
      selectedId = node.id;
      let freshParent: string | null = null;
      if (canExpand(node)) {
        freshParent = open ? null : node.id;
        expanded = toggle(expanded, node);
      }
      syncUrl();
      draw(freshParent);
    };
    attachDrag(head, wrap, node.id);
    card.append(head);

    const badges = el('div', 'engine-badges');
    if (tree.root === node && tree.newCategoryAlarm) {
      const b = el('span', 'group-badge', icon(TriangleAlert), 'New category?');
      b.title =
        'The classifier is unsure about ' +
        unsureLabel(tree.unsureRate) +
        ' of the attempts';
      badges.append(b);
    }
    if (node.noFit.length) {
      const b = el('span', 'group-badge', node.noFit.length + ' no fit');
      b.title =
        node.noFit.length + ' attempts fit none of this group’s children';
      badges.append(b);
    }
    if (badges.childElementCount) card.append(badges);

    if (open && !node.children.length && node.attempts?.length) {
      const chips = el('div', 'engine-chips');
      chips.setAttribute('role', 'list');
      node.attempts.forEach((a) => {
        const c = chip(a);
        c.setAttribute('role', 'listitem');
        if (enteringParent === node.id) entering.push(c);
        chips.append(c);
      });
      card.append(chips);
    }
    wrap.append(card);
    if (open && node.children.length) {
      const kids = el('div', 'engine-children');
      for (const child of node.children)
        kids.append(branch(child, tree, entering, enteringParent, node.id));
      wrap.append(kids);
    }
    return wrap;
  }

  function category(
    tree: EngineTree,
    entering: HTMLElement[],
    from: string | null,
  ) {
    const head = el(
      'div',
      'group-category',
      el('h2', '', categoryLabel(tree.category)),
      el('small', '', tree.root.members + ' attempts'),
    );
    const box = el('section', 'engine-category', head);
    if (tree.newCategoryAlarm) {
      const alarm = el(
        'p',
        'group-alarm',
        icon(TriangleAlert),
        'New category? The classifier is unsure about ' +
          unsureLabel(tree.unsureRate) +
          ' of the attempts, so a new kind of task may be showing up.',
      );
      alarm.setAttribute('role', 'status');
      box.append(alarm);
    }
    box.append(
      el('div', 'engine-tree', branch(tree.root, tree, entering, from, null)),
    );
    return box;
  }

  function breadcrumbs() {
    const sel = selection(trees, selectedId);
    if (!sel) {
      levels.replaceChildren();
      levels.hidden = true;
      return;
    }
    levels.hidden = false;
    const items: Node[] = [];
    breadcrumb(sel.tree, sel.node.id).forEach((c, i, all) => {
      const b = el(
        'button',
        'engine-crumb',
        el('small', '', c.level),
        el('span', '', c.name),
      );
      b.type = 'button';
      if (i === all.length - 1) b.setAttribute('aria-current', 'step');
      b.onclick = () => {
        selectedId = c.id;
        syncUrl();
        draw(null);
      };
      if (i) items.push(icon(ChevronRight));
      items.push(b);
    });
    const max = levelsBelow(sel.tree.root);
    const shown = shownDepth(sel.tree.root, expanded);
    levels.replaceChildren(
      ...items,
      el(
        'small',
        'engine-depth',
        max
          ? 'Showing level ' + shown + ' of ' + max
          : 'No levels below the category',
      ),
    );
  }

  function panel() {
    const sel = selection(trees, selectedId);
    if (!sel) {
      detail.replaceChildren(
        el('p', 'empty', 'Pick a group to read what thought learned from it.'),
      );
      return;
    }
    const { node, tree } = sel;
    const crumb = breadcrumb(tree, node.id).at(-1)!;
    const out: Node[] = [
      el('h2', '', node.name),
      el(
        'p',
        'sub',
        categoryLabel(tree.category) +
          ' · ' +
          node.members +
          (node.members === 1 ? ' attempt' : ' attempts'),
      ),
      el(
        'p',
        'engine-source',
        icon(Layers),
        'Insights from ' + crumb.level.toLowerCase() + ': ' + node.name,
      ),
    ];
    if (node.noFit.length)
      out.push(
        el(
          'p',
          'group-alarm',
          icon(TriangleAlert),
          node.noFit.length +
            (node.noFit.length === 1 ? ' attempt fits' : ' attempts fit') +
            ' none of this group’s children.',
        ),
      );
    const blocks = insightBlocks(node.insights);
    if (blocks.length) out.push(...blocks);
    else
      out.push(
        el(
          'p',
          'empty',
          'No insights for this group yet. Run Pipeline to extract them.',
        ),
      );
    if (tree.legacyInsights.length) {
      const legacy = el(
        'section',
        'engine-legacy',
        el('h3', '', 'Category-level insights'),
        el(
          'p',
          'sub',
          'Older, written for ' +
            categoryLabel(tree.category) +
            ' as a whole, not for this group.',
        ),
        el('div', 'insight-list'),
      );
      for (const i of tree.legacyInsights)
        legacy.lastElementChild!.append(
          el(
            'article',
            'insight-row',
            el(
              'div',
              'insight-meta',
              el('span', '', sourceLabel(i.source)),
              el(
                'small',
                '',
                i.evidenceCount +
                  (i.evidenceCount === 1 ? ' attempt' : ' attempts'),
              ),
            ),
            el('div', 'insight-body', el('p', '', i.text)),
          ),
        );
      out.push(legacy);
    }
    detail.replaceChildren(...out);
  }

  // Rebuild the canvas. Groups that just came out of `from` ease in.
  function draw(from: string | null) {
    stopSprings();
    const focused = (
      document.activeElement as HTMLElement | null
    )?.closest<HTMLElement>('.engine-branch')?.dataset.node;
    if (!trees.length) {
      canvas.replaceChildren(
        el(
          'div',
          'empty',
          el('p', '', 'No groups yet.'),
          el(
            'p',
            'sub',
            'Press Pipeline to group this repository’s attempts and extract insights.',
          ),
        ),
      );
      levels.replaceChildren();
      levels.hidden = true;
      detail.replaceChildren();
      detail.hidden = true;
      return;
    }
    detail.hidden = false;
    const entering: HTMLElement[] = [];
    canvas.replaceChildren(...trees.map((t) => category(t, entering, from)));
    breadcrumbs();
    panel();
    if (focused)
      canvas
        .querySelector<HTMLElement>(
          `.engine-branch[data-node="${CSS.escape(focused)}"] > .engine-card > .engine-head`,
        )
        ?.focus({ preventScroll: true });
    entering.forEach((node, i) =>
      motion.animate(node, 260, (p) => {
        const q = staggered(p, i, entering.length);
        if (q >= 1 && p >= 1) {
          node.style.opacity = '';
          node.style.transform = '';
          return;
        }
        node.style.opacity = String(q);
        node.style.transform =
          'translateY(' +
          (1 - q) * -14 +
          'px) scale(' +
          (0.96 + 0.04 * q) +
          ')';
      }),
    );
  }

  // ── Dragging ──────────────────────────────────────────────────────────────

  const px = (v: Vec) => v.x + 'px ' + v.y + 'px';

  function attachDrag(handle: HTMLElement, wrap: HTMLElement, id: string) {
    handle.addEventListener('pointerdown', (down: PointerEvent) => {
      if (down.button !== 0) return;
      // A finger drags by the grip only, so the page can still scroll.
      if (
        down.pointerType === 'touch' &&
        !(down.target as Element).closest('.engine-grip')
      )
        return;
      const start = { x: down.clientX, y: down.clientY };
      const origin = offsets.get(id) ?? ZERO;
      const samples: Sample[] = [];
      let dragging = false;
      let base: Rect;
      let bounds: Rect;
      let offset = origin;
      let neighbours: { node: HTMLElement; base: Rect; own: Vec; give: Vec }[] =
        [];

      const rectOf = (n: Element): Rect => {
        const r = n.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      };
      const begin = () => {
        dragging = true;
        stopSprings();
        wrap.classList.add('is-dragging');
        base = shift(rectOf(wrap), sub(ZERO, origin));
        bounds = rectOf(canvas);
        neighbours = [...canvas.querySelectorAll<HTMLElement>('.engine-branch')]
          .filter((n) => n !== wrap && !wrap.contains(n) && !n.contains(wrap))
          .map((node) => {
            const o = offsets.get(node.dataset.node ?? '') ?? ZERO;
            return {
              node,
              base: shift(rectOf(node), sub(ZERO, o)),
              own: o,
              give: ZERO,
            };
          });
      };
      const move = (ev: PointerEvent) => {
        const now = { x: ev.clientX, y: ev.clientY };
        if (!dragging) {
          if (!moved(start, now, 5)) return;
          begin();
        }
        samples.push({ ...now, t: ev.timeStamp });
        if (samples.length > 12) samples.shift();
        offset = clampOffset(dragOffset(origin, start, now), base, bounds);
        wrap.style.translate = px(offset);
        const dragged = shift(base, offset);
        for (const n of neighbours) {
          n.give = giveWay(dragged, shift(n.base, n.own));
          n.node.style.translate = px(add(n.own, n.give));
        }
      };
      const end = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
        if (!dragging) return;
        wrap.classList.remove('is-dragging');
        suppressClick = true;
        setTimeout(() => (suppressClick = false), 0);
        if (offset.x || offset.y) offsets.set(id, offset);
        else offsets.delete(id);
        const v = releaseVelocity(samples);
        // The dropped group overshoots a little and settles; neighbours that
        // gave way ease back.
        springs.push(
          spring(
            ZERO,
            { x: v.x * 0.1, y: v.y * 0.1 },
            motion.reducedMotion,
            (e) => (wrap.style.translate = px(add(offset, e))),
          ),
        );
        for (const n of neighbours)
          springs.push(
            spring(
              n.give,
              ZERO,
              motion.reducedMotion,
              (e) => (n.node.style.translate = px(add(n.own, e))),
            ),
          );
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    });
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  function setBusy(action: EngineAction | null) {
    busy = action;
    for (const b of actions.querySelectorAll('button')) {
      b.disabled = action !== null;
      b.setAttribute('aria-busy', String(b.dataset.action === action));
    }
    run.setAttribute('aria-busy', String(action !== null));
  }

  function showError(message: string) {
    const p = el('p', 'group-alarm', icon(TriangleAlert), message);
    p.setAttribute('role', 'alert');
    run.replaceChildren(p);
  }

  function showResult(
    action: EngineAction,
    ms: number,
    summary: RunSummary,
    changed: number,
  ) {
    const stats = el('dl', 'engine-stats');
    for (const m of summary.metrics)
      stats.append(
        el('div', 'metric', el('dt', '', m.label), el('dd', '', m.value)),
      );
    const out: Node[] = [
      el(
        'p',
        'engine-run-title',
        actionLabels[action] +
          ' finished in ' +
          duration(ms) +
          ' · ' +
          (changed
            ? changed + (changed === 1 ? ' group' : ' groups') + ' changed'
            : 'no group changed'),
      ),
      stats,
    ];
    if (summary.usage.length) {
      const table = el('table', 'impact-table');
      table.append(
        el(
          'thead',
          '',
          el(
            'tr',
            '',
            el('th', '', 'Model'),
            el('th', '', 'Input tokens'),
            el('th', '', 'Output tokens'),
          ),
        ),
      );
      const rows = el('tbody');
      for (const u of summary.usage)
        rows.append(
          el(
            'tr',
            '',
            el('td', '', u.model),
            el('td', '', u.inputTokens.toLocaleString('en-US')),
            el('td', '', u.outputTokens.toLocaleString('en-US')),
          ),
        );
      table.append(rows);
      out.push(el('div', 'impact-scroll', table));
    }
    run.replaceChildren(...out);
  }

  async function runAction(action: EngineAction) {
    if (busy) return;
    setBusy(action);
    const t0 = performance.now();
    const status = el('p', 'engine-run-title');
    const tick = () => {
      status.textContent =
        'Running ' +
        actionLabels[action] +
        '… ' +
        Math.round((performance.now() - t0) / 1000) +
        ' s. This calls the language model and can take a few minutes.';
    };
    tick();
    run.replaceChildren(status);
    const timer = setInterval(tick, 1000);
    try {
      const result = await send<unknown>(
        'engine/' + action,
        action === 'pipeline'
          ? { repo, ...pipelineOptions(attemptCount(trees)) }
          : { repo },
        signal,
      );
      const ms = performance.now() - t0;
      clearInterval(timer);
      const fresh = await read<EngineTree[]>(query, signal);
      const changed = changedNodes(trees, fresh);
      trees = fresh;
      const targets = highlightTargets(trees, changed, expanded);
      flashing = targets;
      draw(null);
      later(() => {
        flashing = new Set();
        for (const c of canvas.querySelectorAll('.is-changed'))
          c.classList.remove('is-changed');
      }, FLASH_MS);
      showResult(action, ms, summarize(action, result), changed.size);
    } catch (error) {
      clearInterval(timer);
      if (signal.aborted || error instanceof SignInRequired) return;
      showError(
        error instanceof ApiError
          ? errorText(error.status, error.body)
          : 'Could not reach the server. Try again.',
      );
    } finally {
      clearInterval(timer);
      if (!signal.aborted) setBusy(null);
    }
  }

  for (const action of Object.keys(buttons) as EngineAction[]) {
    const b = el(
      'button',
      'button' + (action === 'pipeline' ? ' primary' : ''),
      icon(buttons[action].shape),
      actionLabels[action],
    );
    b.type = 'button';
    b.dataset.action = action;
    b.title = buttons[action].hint;
    b.onclick = () => void runAction(action);
    actions.append(b);
  }
  actions.append(
    el(
      'small',
      'engine-hint',
      'Each action calls the server and spends model tokens. One run at a time per repository.',
    ),
  );

  // ── First load ────────────────────────────────────────────────────────────

  async function load() {
    body.hidden = true;
    try {
      trees = await read<EngineTree[]>(query, signal);
    } catch {
      if (signal.aborted) return;
      const retry = el('button', 'btn', 'Try again');
      retry.onclick = () => void load();
      run.replaceChildren(
        el('p', 'empty', 'Could not load the groups. ', retry),
      );
      return;
    }
    if (signal.aborted) return;
    const sel = selection(trees, selectedId);
    selectedId = sel?.node.id ?? null;
    if (sel) {
      // Open the way down to the node the URL names.
      const open = new Set<string>();
      for (const c of breadcrumb(sel.tree, sel.node.id).slice(0, -1))
        open.add(c.id);
      expanded = open;
    }
    body.hidden = false;
    run.replaceChildren();
    draw(null);
  }
  void load();
  return page;
}

// Positions: nothing is persisted. Dragged groups return to the layout on reload.
