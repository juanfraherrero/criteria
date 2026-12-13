import {
  ChevronDown,
  ChevronRight,
  CircleCheck,
  GripVertical,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Search,
  ScanText,
  TriangleAlert,
  Workflow,
  type IconNode,
} from 'lucide';
import type { Workspace } from '../src/criteria/workspace.js';
import type { EngineNode, EngineTree } from '../src/viewer/groups.js';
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
  breadcrumb,
  changedNodes,
  duration,
  errorText,
  highlightTargets,
  levelsBelow,
  matchingGroups,
  overview,
  pipelineOptions,
  selection,
  shownDepth,
  staggered,
  summarize,
  toggle,
} from './engine-model.js';
import { spring } from './engine-motion.js';
import { engineEmpty, groupPanel } from './engine-panel.js';
import { unsureLabel } from './groups-model.js';
import { ApiError, SignInRequired, read, send } from './live.js';
import { categoryLabel } from './model.js';
import type { GraphMotion } from './motion.js';
import { repositoryPicker } from './repository.js';
import { address } from './routes.js';
import { amount, el, heading, icon, metric } from './ui.js';
import './engine.css';

const buttons: Record<
  EngineAction,
  { shape: IconNode; title: string; hint: string }
> = {
  sync: {
    shape: RefreshCw,
    title: 'Sync GitHub',
    hint: 'Import pull requests and link sessions to attempts.',
  },
  insights: {
    shape: ScanText,
    title: 'Analyze attempts',
    hint: 'Find the goal and key facts for each attempt.',
  },
  pipeline: {
    shape: Workflow,
    title: 'Run pipeline',
    hint: 'Group similar attempts and extract insights.',
  },
};

export function engineView(
  ws: Workspace,
  params: URLSearchParams,
  motion: GraphMotion,
  signal: AbortSignal,
) {
  const repo = ws.repos.find((r) => r === params.get('repo')) ?? ws.repos[0];
  const title = heading('Engine', '');
  const subtitle = title.querySelector('.subtitle')!;
  const top = el('div', 'page-bar', title);
  const page = el('article', 'workspace-page engine', top);
  if (!repo) {
    page.append(
      engineEmpty(
        'No repositories yet',
        'Repositories appear here after the first analysis.',
        'h2',
      ),
    );
    return page;
  }
  const actions = el('fieldset', 'engine-actions');
  actions.setAttribute('aria-label', 'Engine actions');
  const trigger = el(
    'button',
    'button primary engine-trigger',
    'Run engine',
    icon(ChevronDown),
  );
  trigger.popoverTargetElement = actions;
  trigger.disabled = true;
  top.append(
    el(
      'div',
      'engine-controls',
      repositoryPicker(
        ws.repos,
        repo,
        (r) => address('engine') + '?' + new URLSearchParams({ repo: r }),
      ),
      trigger,
    ),
  );

  let trees: EngineTree[] = [];
  let totalAttempts = 0;
  let expanded: ReadonlySet<string> = new Set();
  let selectedId = params.get('node');
  let flashing = new Set<string>();
  const offsets = new Map<string, Vec>();
  let springs: (() => void)[] = [];
  let flashTimer: ReturnType<typeof setTimeout>;
  const query = 'engine?repo=' + encodeURIComponent(repo);
  const run = el('section', 'engine-run');
  run.setAttribute('aria-live', 'polite');
  const body = el('div', 'engine-body');
  const canvas = el('div', 'engine-canvas');
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Find a group…';
  search.setAttribute('aria-label', 'Find a group');
  search.oninput = () => {
    drawTree();
    canvas.scrollTop = 0;
  };
  search.onkeydown = (event) => {
    if (event.key === 'Enter' && !event.isComposing)
      canvas.querySelector<HTMLButtonElement>('.engine-head')?.click();
  };
  const reset = el('button', 'engine-reset', icon(RotateCcw), 'Reset layout');
  reset.hidden = true;
  reset.onclick = () => {
    offsets.clear();
    reset.hidden = true;
    drawTree();
    search.focus();
  };
  const browse = el(
    'button',
    'engine-browse',
    'Browse groups',
    icon(ChevronDown),
  );
  browse.setAttribute('aria-expanded', 'false');
  browse.onclick = () => {
    const open = browse.getAttribute('aria-expanded') === 'false';
    browse.setAttribute('aria-expanded', String(open));
    if (open) search.focus();
  };
  const groups = el(
    'section',
    'engine-groups',
    browse,
    el(
      'div',
      'engine-tree',
      el('label', 'engine-search', icon(Search), search),
      el('header', '', el('h2', '', 'Task groups'), el('span', '', 'Attempts')),
      reset,
      canvas,
    ),
  );
  const detail = el('div', 'engine-reader');
  const status = el('span', 'sr-only');
  status.setAttribute('role', 'status');
  const layout = el('div', 'engine-layout', groups, detail);
  page.append(run, body, status);

  signal.addEventListener('abort', () => {
    clearTimeout(flashTimer);
    stopSprings();
  });
  function stopSprings() {
    for (const stop of springs) stop();
    springs = [];
  }

  function syncUrl() {
    const url = new URL(location.href);
    if (selectedId) url.searchParams.set('node', selectedId);
    else url.searchParams.delete('node');
    history.replaceState(null, '', url);
  }

  function reveal(tree: EngineTree, node: EngineNode, includeChildren = true) {
    const open = new Set(expanded);
    for (const crumb of breadcrumb(tree, node.id).slice(0, -1))
      open.add(crumb.id);
    if (includeChildren && node.children.length) open.add(node.id);
    expanded = open;
  }

  function readGroup(tree: EngineTree, node: EngineNode) {
    selectedId = node.id;
    syncUrl();
    status.textContent =
      node.name + ', ' + amount(node.insights.length, 'insight');
    detail.replaceChildren(groupPanel(node, tree, choose));
  }

  function choose(id: string) {
    const { tree, node } = selection(trees, id)!;
    const entering = !expanded.has(id) && node.children.length > 0;
    const fromTree = groups.contains(document.activeElement);
    search.value = '';
    reveal(tree, node);
    readGroup(tree, node);
    drawTree(entering ? id : undefined);
    browse.setAttribute('aria-expanded', 'false');
    const active = canvas.querySelector<HTMLElement>('[aria-current]');
    if (active && !browse.offsetWidth && fromTree) {
      active.focus({ preventScroll: true });
      active.scrollIntoView({ block: 'nearest' });
    } else {
      const heading = detail.querySelector('h2')!;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    const rect = detail.getBoundingClientRect();
    if (rect.top < 0 || rect.top > window.innerHeight - 200)
      detail.scrollIntoView({ block: 'start' });
  }

  function expandButton(
    node: EngineNode,
    tree: EngineTree,
    wrap: HTMLElement,
    open: boolean,
  ) {
    const control = el(
      'button',
      'engine-expand group-toggle',
      icon(ChevronRight),
    );
    if (!node.children.length) {
      control.disabled = true;
      return control;
    }
    control.setAttribute(
      'aria-label',
      (open ? 'Collapse ' : 'Expand ') + node.name,
    );
    control.setAttribute('aria-expanded', String(open));
    control.title = open
      ? 'Collapse subgroups'
      : 'Show ' + amount(node.children.length, 'subgroup');
    control.onclick = () => {
      expanded = toggle(expanded, node);
      if (
        open &&
        selectedId !== node.id &&
        wrap.querySelector('[aria-current]')
      )
        readGroup(tree, node);
      drawTree(open ? undefined : node.id);
      canvas
        .querySelector<HTMLElement>(
          '.engine-branch[data-node="' +
            CSS.escape(node.id) +
            '"] .engine-expand',
        )
        ?.focus({ preventScroll: true });
    };
    return control;
  }

  function branch(
    node: EngineNode,
    tree: EngineTree,
    entering: HTMLElement[],
    from?: string,
  ) {
    const root = node === tree.root;
    const open = expanded.has(node.id);
    const filtering = !!search.value.trim();
    const wrap = el('div', 'engine-branch');
    wrap.dataset.node = node.id;
    const own = offsets.get(node.id);
    if (own && !filtering) wrap.style.translate = px(own);
    const card = el('div', 'engine-card');
    if (flashing.has(node.id)) card.classList.add('is-changed');
    if (!filtering) card.append(expandButton(node, tree, wrap, open));
    const name = el(
      'span',
      'engine-name',
      el('strong', '', node.name),
      el(
        'small',
        '',
        root || filtering ? categoryLabel(tree.category) + ' · ' : '',
        amount(node.insights.length, 'insight'),
      ),
    );
    const button = el('button', 'engine-head', name);
    if (node.noFit.length) {
      const message = amount(node.noFit.length, 'unmatched attempt');
      const warning = el(
        'span',
        'engine-warning',
        icon(TriangleAlert),
        el('span', 'sr-only', message),
      );
      warning.title = message;
      button.append(warning);
    }
    const fill = el('span', 'call-fill');
    fill.style.width =
      (totalAttempts ? (100 * node.members) / totalAttempts : 0) + '%';
    const count = el(
      'span',
      'engine-count',
      el('span', 'call-track', fill),
      String(node.members),
      el('span', 'sr-only', node.members === 1 ? ' attempt' : ' attempts'),
    );
    count.title = amount(node.members, 'attempt') + ' out of ' + totalAttempts;
    button.append(count);
    button.onclick = () => choose(node.id);
    if (selectedId === node.id) button.setAttribute('aria-current', 'true');
    card.append(button);
    if (!filtering) {
      const grip = el('span', 'engine-grip', icon(GripVertical));
      grip.title = 'Drag to move this group';
      attachDrag(grip, wrap, node.id);
      card.append(grip);
    }
    wrap.append(card);
    if (open && !filtering) {
      const children = el('div', 'engine-children');
      for (const child of node.children) {
        const item = branch(child, tree, entering, from);
        if (from === node.id) entering.push(item);
        children.append(item);
      }
      wrap.append(children);
    }
    return wrap;
  }

  function drawTree(from?: string) {
    stopSprings();
    const entering: HTMLElement[] = [];
    const filtering = !!search.value.trim();
    const visible = filtering
      ? matchingGroups(trees, search.value)
      : trees.map((tree) => ({ tree, node: tree.root }));
    canvas.replaceChildren(
      ...visible.map(({ tree, node }) => branch(node, tree, entering, from)),
    );
    if (filtering)
      status.textContent = amount(visible.length, 'matching group');
    if (!visible.length)
      canvas.append(el('p', 'engine-no-results', 'No matching groups.'));
    const sel = selection(trees, selectedId);
    if (sel && !filtering) {
      const max = levelsBelow(sel.tree.root);
      if (max) {
        const shown = shownDepth(sel.tree.root, expanded);
        canvas.append(
          el(
            'small',
            'engine-depth',
            categoryLabel(sel.tree.category) +
              ' · ' +
              (shown
                ? 'Showing level ' + shown + ' of ' + max
                : amount(max, 'level') + ' below this category'),
          ),
        );
      }
    }
    entering.forEach((child, i) =>
      motion.animate(child, 220, (p) => {
        const q = staggered(p, i, entering.length);
        child.style.opacity = q === 1 ? '' : String(q);
        child.style.transform =
          q === 1 ? '' : 'translateY(' + (q - 1) * 8 + 'px)';
      }),
    );
  }

  function render(fresh: EngineTree[], changed?: Set<string>) {
    trees = fresh;
    const totals = overview(trees);
    totalAttempts = totals.attempts;
    subtitle.textContent = trees.length
      ? [
          amount(totalAttempts, 'attempt'),
          amount(totals.groups, 'group'),
          amount(totals.insights, 'insight'),
        ].join(' · ')
      : '';
    const sel = selection(trees, selectedId);
    // Before the first grouping, show the same actions in order on the page.
    trigger.hidden = !sel;
    actions.popover = sel ? 'auto' : null;
    if (!sel) {
      search.value = '';
      selectedId = null;
      syncUrl();
      const guide = engineEmpty(
        'No groups yet',
        'Run these steps in order to group similar attempts.',
        'h2',
      );
      guide.append(actions);
      body.replaceChildren(guide);
      return;
    }
    trigger.after(actions);
    reveal(sel.tree, sel.node, !changed || selectedId !== sel.node.id);
    selectedId = sel.node.id;
    if (changed || params.has('node')) syncUrl();
    if (changed) {
      flashing = highlightTargets(trees, changed, expanded);
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        flashing.clear();
        for (const c of canvas.querySelectorAll('.is-changed'))
          c.classList.remove('is-changed');
      }, 2600);
    }
    body.replaceChildren(layout);
    // All categories carry the same repository-wide rate.
    const alarm = trees.find((t) => t.newCategoryAlarm);
    if (alarm)
      body.prepend(
        el(
          'p',
          'engine-note',
          icon(TriangleAlert),
          'Thought could not confidently classify ' +
            unsureLabel(alarm.unsureRate) +
            ' of attempts. They may need a new category.',
        ),
      );
    drawTree();
    detail.replaceChildren(groupPanel(sel.node, sel.tree, choose));
  }
  // ── Dragging ──────────────────────────────────────────────────────────────

  const px = (v: Vec) => v.x + 'px ' + v.y + 'px';

  function attachDrag(handle: HTMLElement, wrap: HTMLElement, id: string) {
    handle.addEventListener('pointerdown', (down: PointerEvent) => {
      if (down.button !== 0) return;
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
        if (offset.x || offset.y) offsets.set(id, offset);
        else offsets.delete(id);
        reset.hidden = offsets.size === 0;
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
      window.addEventListener('pointermove', move, { signal });
      window.addEventListener('pointerup', end, { signal });
      window.addEventListener('pointercancel', end, { signal });
    });
  }

  // ── Actions ───────────────────────────────────────────────────────────────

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
    const stats = el(
      'dl',
      'engine-stats',
      ...summary.metrics.map((m) => metric(m.label, m.value)),
    );
    const result = el(
      'details',
      'engine-result',
      el(
        'summary',
        '',
        icon(CircleCheck),
        actionLabels[action] +
          ' finished in ' +
          duration(ms) +
          ' · ' +
          amount(changed, 'group') +
          ' changed',
        el('span', '', 'Run details'),
        icon(ChevronDown),
      ),
      stats,
    );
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
      result.append(el('div', 'impact-scroll', table));
    }
    run.replaceChildren(result);
  }

  async function runAction(action: EngineAction) {
    if (trigger.disabled) return;
    if (actions.popover) actions.hidePopover();
    actions.disabled = trigger.disabled = true;
    const t0 = performance.now();
    const elapsed = el('span');
    elapsed.setAttribute('aria-hidden', 'true');
    const tick = () => {
      elapsed.textContent = duration(performance.now() - t0);
    };
    tick();
    run.replaceChildren(
      el(
        'p',
        'engine-running',
        icon(LoaderCircle),
        'Running ' + actionLabels[action] + '…',
        elapsed,
      ),
    );
    const timer = setInterval(tick, 1000);
    let finished = false;
    try {
      const result = await send<unknown>(
        'engine/' + action,
        action === 'pipeline'
          ? { repo, ...pipelineOptions(totalAttempts) }
          : { repo },
        signal,
      );
      finished = true;
      const ms = performance.now() - t0;
      const fresh = await read<EngineTree[]>(query, signal);
      if (signal.aborted) return;
      const changed = changedNodes(trees, fresh);
      render(fresh, changed);
      showResult(action, ms, summarize(action, result), changed.size);
    } catch (error) {
      if (signal.aborted || error instanceof SignInRequired) return;
      showError(
        finished
          ? 'The run finished, but the groups did not refresh. Reload this page to see the results.'
          : error instanceof ApiError
            ? errorText(error.status, error.body)
            : 'Could not reach the server. Check the repository before you retry.',
      );
    } finally {
      clearInterval(timer);
      actions.disabled = trigger.disabled = false;
    }
  }

  for (const action of Object.keys(buttons) as EngineAction[]) {
    const { shape, title, hint } = buttons[action];
    const b = el(
      'button',
      '',
      icon(shape),
      el('span', '', el('strong', '', title), el('small', '', hint)),
      icon(ChevronRight),
    );
    b.dataset.action = action;
    b.onclick = () => void runAction(action);
    actions.append(b);
  }
  actions.append(
    el(
      'p',
      '',
      'Analysis and pipeline runs use model tokens and can take a few minutes.',
    ),
  );

  async function load() {
    run.replaceChildren(
      el('p', 'engine-running', icon(LoaderCircle), 'Loading groups…'),
    );
    try {
      const fresh = await read<EngineTree[]>(query, signal);
      if (signal.aborted) return;
      run.replaceChildren();
      render(fresh);
      trigger.disabled = false;
    } catch {
      if (signal.aborted) return;
      const retry = el('button', 'btn', 'Try again');
      retry.onclick = () => void load();
      run.replaceChildren(
        el(
          'p',
          'engine-running',
          icon(TriangleAlert),
          'Could not load groups.',
          retry,
        ),
      );
    }
  }
  void load();
  return page;
}
