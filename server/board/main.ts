/// <reference types="vite/client" />
import { picker } from './picker.js';
import {
  featureUrl,
  runUrl,
  address,
  installNavigation,
  route,
} from './routes.js';
import './style.css';
import '../src/viewer/client/styles.css';
import './workspace.css';
import type { Workspace } from '../src/criteria/workspace.js';
import type { SessionView } from '../src/viewer/viewer.service.js';
import { traceTurns } from '../src/viewer/graph.js';
import { conversationEvents } from '../src/viewer/conversation.js';
import { searchSessions } from '../src/viewer/search.js';
import { createTraces, traceModes } from '../src/viewer/client/traces.js';
import { createAnalysis } from '../src/viewer/client/features.js';
import { createPlayer } from '../src/viewer/client/player.js';
import { read, workspaceLoader, signIn } from './live.js';
import { boardView } from './board.js';
import { compareView } from './compare.js';
import { contributorView } from './contributors.js';
import { traceView } from './trace.js';
import { impactOverview } from './impact-overview.js';
import { homeView } from './home.js';
import { analysisView } from './analysis.js';
import { categoryLabel, relatedFeatures } from './model.js';
import { GraphMotion } from './motion.js';
import { installSearch } from './search.js';
import {
  ArrowLeft,
  LogOut,
  Settings,
  Activity,
  Bot,
  User,
  ChevronRight,
  ChevronsUpDown,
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
  PanelLeft,
} from 'lucide';
import { augmentation, el, icon, link } from './ui.js';

const $ = (id: string) => document.getElementById(id)!;
const view = $('view');
const crumbs = $('crumbs');
const icons = {
  user: User,
  assistant: Bot,
  tool: Terminal,
  event: Activity,
  next: ChevronRight,
  picker: ChevronsUpDown,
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
  augmentation,
  picker,
  el,
  icon: (key: keyof typeof icons) => icon(icons[key]),
  api: (path: string, options?: { signal?: AbortSignal }) =>
    read(path, options?.signal),
};
const usd = (v: number | null) =>
  v == null ? '–' : '$' + Number(v).toFixed(3);
const player = createPlayer(ui, usd);

function workspace(repos: string[]) {
  const load = workspaceLoader(repos);
  let ws: Workspace;
  let boardOffset = 0;
  let motion: GraphMotion;
  let request: AbortController;
  const analysis = createAnalysis(ui, usd, player.open, runUrl);
  const traces = createTraces(
    {
      ...ui,
      runUrl,
      traceTurns,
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
      turns: () => traceView(ws, motion),
    },
    conversationEvents,
    searchSessions,
  );
  $('back').prepend(icon(ArrowLeft));
  $('toggle-sessions').append(icon(PanelLeft));
  document.querySelector('.trace-search')!.prepend(icon(Search));
  installSearch(load);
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
    const parts = route().split('/');
    const [page, id, child, mode] = parts;
    const params = new URLSearchParams(location.search);
    const featureList =
      page === 'features' && (!id || id === 'launched') && !child;
    const root = link(
      address('features'),
      'crumb',
      icon(ArrowLeft),
      'Features',
    );
    const trail: HTMLElement[] =
      !featureList && ['features', 'board', 'compare'].includes(page)
        ? [root]
        : [];
    for (const tab of document.querySelectorAll<HTMLAnchorElement>(
      '#dock nav a',
    )) {
      if (tab.dataset.page === page) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    if (page !== 'impact' && !ws) {
      view.replaceChildren(el('p', 'caption', 'Loading workspace…'));
      void load().then(
        (data) => {
          ws = data;
          if (!signal.aborted) render();
        },
        () => {
          if (!signal.aborted) unavailable(render);
        },
      );
      return;
    }
    const traceMode = child ?? 'turns';
    function showTrace(session?: SessionView) {
      view.replaceChildren();
      view.hidden = true;
      crumbs.replaceChildren();
      crumbs.hidden = true;
      $('traces').hidden = false;
      document.title = traceModes.get(traceMode) + ' · Traces · Criteria';
      traces.show(ws.recent, session, traceMode);
      window.scrollTo(0, 0);
    }
    const tracePath =
      page === 'traces' && parts.length <= 3 && traceModes.has(traceMode);
    if (tracePath) {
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
    if (tracePath && id && /^[0-9a-f-]{36}$/i.test(id)) {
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
          document.title = 'Trace unavailable · Criteria';
          loading.replaceChildren(
            el('h1', '', 'Trace unavailable'),
            link(address('traces'), 'text-link', 'All traces'),
            retry,
          );
        });
    }
    if (page === 'impact' && parts.length === 1)
      content = impactOverview(repos, params, signal, load);
    if (featureList)
      content = homeView(ws, id === 'launched', motion, view, signal);
    const f =
      page === 'features' && ws.features.find((item) => item.code === id);
    if (f) {
      if (
        parts.length === 2 ||
        (parts.length === 3 &&
          ['insights', 'attempts', 'replays'].includes(child))
      )
        content = analysisView(
          ws,
          f,
          child ?? 'overview',
          params,
          analysis,
          signal,
        );
      if (
        child === 'contributors' &&
        (parts.length === 3 || (parts.length === 4 && mode === 'traces'))
      ) {
        trail.push(link(featureUrl(f.code), 'crumb', f.title));
        content = contributorView(
          ws,
          f,
          mode === 'traces' ? 'trace' : 'agent',
          params,
          motion,
        );
      }
    }
    if (
      page === 'insights' &&
      (parts.length === 1 ||
        (parts.length === 2 && ['attempts', 'replays', 'impact'].includes(id)))
    )
      content = analysisView(
        ws,
        undefined,
        id ?? 'insights',
        params,
        analysis,
        signal,
        player.open,
      );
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
        link(address('impact'), 'text-link', 'Return to Criteria'),
      );
    const previousPicker = view.querySelector<HTMLElement>(
      '.picker:focus-within',
    )?.dataset.label;
    view.replaceChildren(content);
    const newLanes = view.querySelector<HTMLElement>('.lanes');
    if (newLanes) newLanes.scrollLeft = boardOffset;
    crumbs.replaceChildren(...trail);
    crumbs.hidden = !trail.length;
    const title = view.querySelector('h1')!;
    const sectionName = view.querySelector(
      '.analysis-nav [aria-current]',
    )?.textContent;
    const detail = mode === 'traces' ? 'Traces' : sectionName;
    document.title = [
      ...new Set(
        [
          detail,
          id === 'launched' ? 'Launched' : '',
          title.textContent,
          'Criteria',
        ].filter(Boolean),
      ),
    ].join(' · ');
    if (previousPicker) {
      const next = [...view.querySelectorAll<HTMLElement>('.picker')].find(
        (p) => p.dataset.label === previousPicker,
      );
      if (next) {
        next.querySelector('button')!.focus({ preventScroll: true });
        return;
      }
    }
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  render();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let transition: ViewTransition | undefined;
  let displayedPath = route();
  reduced.addEventListener('change', () => {
    if (reduced.matches) transition?.skipTransition();
  });
  installNavigation(() => {
    if (view.querySelector('.viewer-login')) return;
    const href = location.href;
    const path = route();
    const featureList = (p: string) =>
      p === 'features' || p === 'features/launched';
    const sameView =
      displayedPath === path ||
      (featureList(displayedPath) && featureList(path)) ||
      displayedPath.startsWith('traces') ||
      path.startsWith('traces') ||
      (displayedPath.startsWith('compare') && path.startsWith('compare'));
    transition?.skipTransition();
    const update = () => {
      if (href !== location.href) return;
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

function unavailable(retry: () => void) {
  const button = el('button', 'button', 'Try again');
  button.onclick = retry;
  view.replaceChildren(
    el(
      'section',
      'detail-page',
      el('h1', '', 'Could not load the workspace'),
      button,
    ),
  );
}

async function start() {
  try {
    const repos = await read<string[]>('repos');
    const settings = $('settings');
    settings.append(icon(Settings));
    settings.onclick = () => location.assign(address('settings'));
    const logout = $('logout');
    logout.append(icon(LogOut));
    logout.onclick = async () => {
      try {
        const result = await fetch(address('logout'), { method: 'POST' });
        if (!result.ok) throw new Error();
        location.reload();
      } catch {
        logout.replaceChildren(icon(RotateCcw));
        logout.title = 'Retry sign out';
        logout.setAttribute('aria-label', logout.title);
      }
    };
    $('dock').hidden = false;
    workspace(repos);
  } catch (error) {
    if (signIn(error, view)) return;
    unavailable(() => void start());
  }
}
if (route() === 'impact' && location.pathname !== address('impact'))
  history.replaceState(null, '', address('impact') + location.search);
for (const a of document.querySelectorAll<HTMLAnchorElement>('a[data-page]'))
  a.href = address(a.dataset.page!);
void start();
