import { featureUrl, runUrl } from './routes.js';
import { Search, X, Route, Layers } from 'lucide';
import type { Workspace } from '../src/criteria/workspace.js';
import { searchSessions } from '../src/viewer/search.js';
import { matchingFeatures } from './model.js';
import { el, icon, link } from './ui.js';

export function workspaceSearch(ws: Workspace, input: string) {
  type Item = Pick<
    Workspace['recent'][number],
    'id' | 'agent' | 'externalId' | 'firstPrompt' | 'host'
  >;
  const recent = new Map<string, Item>(ws.recent.map((s) => [s.id, s]));
  for (const feature of ws.features)
    for (const attempt of feature.attempts) {
      for (const s of attempt.sessions) {
        if (!recent.has(s.id))
          recent.set(s.id, {
            ...s,
            host: null,
            firstPrompt: null,
          });
      }
    }
  return {
    features: matchingFeatures(ws.features, input),
    sessions: searchSessions([...recent.values()], input),
  };
}

export function installSearch(load: () => Promise<Workspace>) {
  const dialog = document.querySelector<HTMLDialogElement>('#finder')!;
  const trigger = document.querySelector<HTMLButtonElement>('#find')!;
  trigger.prepend(icon(Search));
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform)
    ? '⌘ K'
    : 'Ctrl K';
  trigger.title = 'Search workspace (' + shortcut + ')';
  const input = el('input', '');
  input.type = 'search';
  input.placeholder = 'Search features and traces…';
  input.setAttribute('aria-label', 'Search features and traces');
  const close = el('button', '', icon(X));
  close.setAttribute('aria-label', 'Close search');
  close.onclick = () => dialog.close();
  const results = el('div', 'results');
  const status = el('span', 'sr-only');
  status.setAttribute('role', 'status');
  dialog.append(
    el('div', 'find-bar', icon(Search), input, close),
    status,
    results,
  );
  let ws: Workspace | undefined;
  function draw() {
    if (!ws) return;
    const { features, sessions } = workspaceSearch(ws, input.value);
    const output = [];
    if (features.length)
      output.push(
        el('h2', '', 'Features'),
        ...features.map((f) =>
          link(
            featureUrl(f.code),
            '',
            icon(Layers),
            el('span', '', f.title),
            el('small', '', f.description),
          ),
        ),
      );
    if (sessions.length)
      output.push(
        el('h2', '', input.value ? 'Traces' : 'Recent traces'),
        ...sessions.map((s) =>
          link(
            runUrl(s),
            '',
            icon(Route),
            el('span', '', s.firstPrompt || s.externalId),
            el('small', '', s.agent + ' · ' + s.id.slice(0, 8)),
          ),
        ),
      );
    status.textContent =
      features.length + ' features, ' + sessions.length + ' traces';
    results.replaceChildren(
      ...(output.length
        ? output
        : [el('p', 'empty', 'No features or traces found.')]),
    );
    results.scrollTop = 0;
  }
  async function open() {
    if (trigger.closest('[hidden]') || document.querySelector('dialog[open]'))
      return;
    input.value = '';
    dialog.showModal();
    input.focus();
    if (!ws)
      results.replaceChildren(el('p', 'empty', 'Loading features and traces…'));
    try {
      ws = await load();
      if (dialog.open) draw();
    } catch {
      results.replaceChildren(
        el(
          'p',
          'empty',
          'Could not load search results. Close search and try again.',
        ),
      );
    }
  }
  trigger.onclick = open;
  document.addEventListener('keydown', (event) => {
    if (
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === 'k' &&
      !trigger.closest('[hidden]')
    ) {
      event.preventDefault();
      void open();
    }
  });
  dialog.onkeydown = (event) => {
    const links = [...results.querySelectorAll('a')];
    if (event.key === 'Enter' && event.target === input) {
      event.preventDefault();
      links[0]?.click();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const index = links.findIndex((a) => a === document.activeElement);
      const next = index + (event.key === 'ArrowDown' ? 1 : -1);
      (links[next] ?? input).focus();
    }
  };
  dialog.onclick = (event) => {
    if (event.target === dialog || (event.target as Element).closest('a'))
      dialog.close();
  };
  dialog.onclose = () => results.replaceChildren();
  input.oninput = draw;
}
