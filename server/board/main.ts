/// <reference types="vite/client" />
import './style.css';
import '../src/viewer/client/styles.css';
import './workspace.css';
import type { Workspace } from '../src/criteria/workspace.js';
import type { EventView, SessionView } from '../src/viewer/viewer.service.js';
import { conversationEvents } from '../src/viewer/conversation.js';
import { searchSessions } from '../src/viewer/search.js';
import { traceTurns } from '../src/viewer/graph.js';
import { createTraces } from '../src/viewer/client/traces.js';
import { createAnalysis } from '../src/viewer/client/features.js';
import { createPlayer } from '../src/viewer/client/player.js';
import { endpoint, read, viewerWorkspace, signIn } from './live.js';
import { boardView } from './board.js';
import { compareView } from './compare.js';
import { contributorView } from './contributors.js';
import { traceView } from './trace.js';
import { homeView } from './home.js';
import { analysisView } from './analysis.js';
import { categoryLabel, relatedFeatures, runUrl } from './model.js';
import { GraphMotion } from './motion.js';
import { installSearch } from './search.js';
import {
  ArrowLeft,
  LogOut,
  Activity,
  Bot,
  User,
  ChevronRight,
  Terminal,
  Play,
  Pause,
  RotateCcw,
  X,
  ArrowUpRight,
  CircleCheck,
  CircleX,
  CircleMinus,
  Search,
  Layers,
} from 'lucide';
import { el, featureUrl, icon, link } from './ui.js';

const $ = (id: string) => document.getElementById(id)!;
const view = $('view');
const crumbs = $('crumbs');
const icons = {
  user: User,
  assistant: Bot,
  tool: Terminal,
  event: Activity,
  next: ChevronRight,
  play: Play,
  pause: Pause,
  restart: RotateCcw,
  close: X,
  open: ArrowUpRight,
  pass: CircleCheck,
  failed: CircleX,
  minus: CircleMinus,
};
const ui = {
  $,
  categoryLabel,
  el,
  icon: (key: keyof typeof icons) => icon(icons[key]),
  api: (path: string, options?: { signal?: AbortSignal }) =>
    read(path, options?.signal),
};
const usd = (v: number | null) =>
  v == null ? '–' : '$' + Number(v).toFixed(3);
const player = createPlayer(ui, usd);

function workspace(ws: Workspace) {
  let boardOffset = 0;
  let motion: GraphMotion;
  let request: AbortController;
  const analysis = createAnalysis(ui, usd, player.open, runUrl);
  const traces = createTraces(
    {
      ...ui,
      runUrl,
      update: (sessions: SessionView[]) => {
        ws.recent = sessions;
      },
      context: (id: string) => {
        const features = relatedFeatures(ws, id);
        const box = el('div', 'trace-context');
        for (const f of features) {
          const a = link(
            featureUrl(f.code),
            '',
            icon(Layers),
            el('span', '', f.title),
            icon(ChevronRight),
          );
          a.title = f.description;
          box.append(a);
        }
        if (!features.length) box.append(el('small', '', 'No linked feature'));
        return box;
      },
      turns: (events: EventView[]) =>
        traceView(ws, traceTurns(events, conversationEvents(events)), motion),
    },
    conversationEvents,
    searchSessions,
  );
  $('back').prepend(icon(ArrowLeft));
  document.querySelector('.trace-search')!.prepend(icon(Search));
  installSearch(ws);
  function stop() {
    motion?.dispose();
    request?.abort();
    player.close();
  }
  window.addEventListener(
    'session-expired',
    (event) => {
      stop();
      traces.clear();
      signIn((event as CustomEvent).detail, view);
    },
    { once: true },
  );

  function render() {
    stop();
    motion = new GraphMotion();
    request = new AbortController();
    const { signal } = request;
    const lanes = view.querySelector<HTMLElement>('.lanes');
    if (lanes) boardOffset = lanes.scrollLeft;
    const [path, query] = location.hash.slice(1).split('?');
    const parts = (path || '/').split('/').slice(1);
    const [page, id, child] = parts;
    const params = new URLSearchParams(query);
    const f = ws.features.find((item) => item.code === id);
    const root = link('#/', 'crumb', icon(ArrowLeft), 'Features');
    const trail: HTMLElement[] = ['features', 'board', 'compare'].includes(page)
      ? [root]
      : [];
    const section =
      page === 'traces'
        ? 'tab-traces'
        : page === 'insights'
          ? 'insights'
          : 'features';
    for (const tab of document.querySelectorAll('.topbar nav a')) {
      if (tab.id === section) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    function showTrace(session?: SessionView) {
      view.replaceChildren();
      view.hidden = true;
      crumbs.replaceChildren();
      crumbs.hidden = true;
      $('traces').hidden = false;
      document.title = 'Traces · Thought';
      traces.show(ws.recent, session);
      window.scrollTo(0, 0);
    }
    if (page === 'traces' && parts.length <= 2) {
      const session = ws.recent.find((s) => s.id === id);
      if (!id || session) {
        showTrace(session);
        return;
      }
    }
    if (!$('traces').hidden) traces.clear();
    view.hidden = false;
    $('traces').hidden = true;
    let content: HTMLElement | undefined;
    if (
      page === 'traces' &&
      parts.length === 2 &&
      /^[0-9a-f-]{36}$/i.test(id)
    ) {
      const loading = el(
        'section',
        'detail-page',
        el('h1', '', 'Loading trace…'),
      );
      content = loading;
      void read<SessionView>('sessions/' + id, signal)
        .then((session) => {
          if (!signal.aborted) showTrace(session);
        })
        .catch(() => {
          if (signal.aborted) return;
          const retry = el('button', 'button', 'Try again');
          retry.onclick = render;
          document.title = 'Trace unavailable · Thought';
          loading.replaceChildren(
            el('h1', '', 'Trace unavailable'),
            link('#/traces', 'text-link', 'All traces'),
            retry,
          );
        });
    }
    if (!page && parts.length === 1)
      content = homeView(ws, params.get('scope') === 'launched', motion, view);
    if (page === 'features' && f) {
      if (parts.length === 2)
        content = analysisView(ws, f, params, analysis, signal);
      if (child === 'contributors' && parts.length === 3) {
        trail.push(link(featureUrl(f.code), 'crumb', f.title));
        content = contributorView(ws, f, params, motion);
      }
    }
    if (page === 'insights' && parts.length === 1)
      content = analysisView(ws, undefined, params, analysis, signal);
    if (page === 'board' && parts.length === 1) content = boardView(ws, motion);
    if (page === 'compare' && (parts.length === 1 || parts.length === 3)) {
      const ordered = ws.features
        .filter((f) => f.stage !== 'Unlinked')
        .sort(
          (a, b) => Number(b.stage === 'Done') - Number(a.stage === 'Done'),
        );
      const left = id ? ws.features.find((f) => f.code === id) : ordered[0];
      const right = child
        ? ws.features.find((f) => f.code === child)
        : ordered[1];
      if (left && right && left !== right)
        content = compareView(ws, left, right, motion, view);
    }
    if (!content)
      content = el(
        'section',
        'detail-page',
        el('h1', '', 'Page not found'),
        link('#/', 'text-link', 'Return to features'),
      );
    const selectors = [
      ...view.querySelectorAll<HTMLSelectElement>('.compare-select'),
    ];
    const selectorIndex = selectors.findIndex(
      (select) => select === document.activeElement,
    );
    view.replaceChildren(content);
    const newLanes = view.querySelector<HTMLElement>('.lanes');
    if (newLanes) newLanes.scrollLeft = boardOffset;
    crumbs.replaceChildren(...trail);
    crumbs.hidden = !trail.length;
    const title = view.querySelector('h1')!;
    document.title = title.textContent + ' · Thought';
    const activeSelect =
      view.querySelectorAll<HTMLSelectElement>('.compare-select')[
        selectorIndex
      ];
    if (activeSelect) {
      activeSelect.focus({ preventScroll: true });
      return;
    }
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  render();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let transition: ViewTransition | undefined;
  let displayedPath = location.hash.slice(1).split('?')[0] || '/';
  reduced.addEventListener('change', () => {
    if (reduced.matches) transition?.skipTransition();
  });
  window.addEventListener('hashchange', () => {
    if (view.querySelector('.viewer-login')) return;
    const hash = location.hash;
    const path = hash.slice(1).split('?')[0] || '/';
    const sameView =
      displayedPath === path ||
      displayedPath.startsWith('/traces') ||
      path.startsWith('/traces') ||
      (displayedPath.split('/')[1] === 'compare' &&
        path.split('/')[1] === 'compare');
    transition?.skipTransition();
    const update = () => {
      if (hash !== location.hash) return;
      render();
      displayedPath = path;
    };
    if (sameView || reduced.matches || !document.startViewTransition) {
      update();
      return;
    }
    const next = document.startViewTransition(update);
    transition = next;
    // A newer navigation can skip the snapshot before it is ready.
    void next.ready.catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        throw error;
    });
    void next.finished.then(() => {
      if (transition === next) transition = undefined;
    });
  });
}

async function start() {
  try {
    const ws = await viewerWorkspace();
    const logout = $('logout');
    logout.append(icon(LogOut));
    logout.onclick = async () => {
      try {
        const result = await fetch(endpoint('logout'), { method: 'POST' });
        if (!result.ok) throw new Error();
        location.reload();
      } catch {
        logout.firstElementChild!.textContent = 'Retry sign out';
        logout.setAttribute('aria-label', 'Retry sign out');
      }
    };
    document.querySelector<HTMLElement>('.topbar')!.hidden = false;
    workspace(ws);
  } catch (error) {
    if (signIn(error, view)) return;
    const retry = el('button', 'button', 'Try again');
    retry.onclick = () => void start();
    view.replaceChildren(
      el(
        'section',
        'detail-page',
        el('h1', '', 'Could not load the workspace'),
        retry,
      ),
    );
  }
}
void start();
