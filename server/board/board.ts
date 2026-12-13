import { featureUrl } from './routes.js';
import {
  stages,
  type Feature,
  type Stage,
  type Workspace,
} from '../src/criteria/workspace.js';
import type { GraphMotion } from './motion.js';
import { featureTraces, matchingFeatures, owners } from './model.js';
import { amount, avatar, el, heading, link, stageIcon } from './ui.js';

let searchTerm = '';

function card(ws: Workspace, feature: Feature) {
  const runs = featureTraces(ws, feature.code);
  const people = owners(ws, runs);
  const footer = el(
    'div',
    'card-footer',
    el(
      'span',
      'trace-count',
      el('i', 'trace-icon'),
      amount(runs.length, 'trace'),
    ),
    el('span', 'avatars', ...people.map((id) => avatar(ws.developers[id]))),
  );
  const anchor = link(
    featureUrl(feature.code),
    'feature-card',
    el('span', 'code', feature.recorded?.label || feature.code),
    el('h3', '', feature.title),
    footer,
  );
  anchor.draggable = false;
  anchor.dataset.feature = feature.code;
  return anchor;
}

export function boardView(ws: Workspace, motion: GraphMotion) {
  const { features, traces } = ws;
  const query = el('input', 'search');
  query.type = 'search';
  query.value = searchTerm;
  query.placeholder = 'Find a feature…';
  query.setAttribute('aria-label', 'Find a feature by name or code');

  const lanes = el('div', 'lanes');
  const columns: readonly Stage[] = (
    [...stages, 'Closed', 'Unlinked'] as const
  ).filter((stage) => features.some((feature) => feature.stage === stage));
  lanes.style.setProperty('--columns', String(columns.length));
  const results = el('div', 'board-results');
  results.setAttribute('aria-live', 'polite');
  const wrapper = el(
    'section',
    'board-page',
    el(
      'div',
      'board-heading',
      heading(
        'Board',
        amount(features.length, 'feature') +
          ' · ' +
          amount(traces.length, 'trace'),
      ),
      el('label', 'search-box', el('i', 'search-icon'), query),
    ),
    results,
    lanes,
  );

  function draw() {
    const animate = lanes.isConnected && !motion.reducedMotion;
    const before = new Map<string, DOMRect>();
    if (animate) {
      for (const item of lanes.querySelectorAll<HTMLElement>('.feature-card')) {
        before.set(item.dataset.feature!, item.getBoundingClientRect());
      }
    }
    motion.cancel(lanes);
    const term = query.value.trim();
    const visible = matchingFeatures(features, term);
    results.textContent = !features.length
      ? 'No features yet.'
      : term && !visible.length
        ? 'No features match your search.'
        : '';
    lanes.hidden = !visible.length;
    lanes.replaceChildren(
      ...columns.map((stage: Stage) => {
        const cards = visible.filter((feature) => feature.stage === stage);
        const lane = el(
          'section',
          'lane',
          el(
            'h2',
            'lane-heading',
            stageIcon(stage),
            stage,
            el('span', 'lane-count', String(cards.length)),
          ),
          el('div', 'cards', ...cards.map((feature) => card(ws, feature))),
        );
        lane.setAttribute('aria-label', stage);
        if (!cards.length)
          lane.append(
            el('p', 'empty-lane', term ? 'No matches' : 'No features'),
          );
        return lane;
      }),
    );
    if (!animate || lanes.hidden) return;
    const moves = [...lanes.querySelectorAll<HTMLElement>('.feature-card')]
      .map((item) => {
        const old = before.get(item.dataset.feature!);
        const rect = item.getBoundingClientRect();
        return {
          item,
          x: old ? old.x - rect.x : 0,
          y: old ? old.y - rect.y : 4,
          entering: !old,
        };
      })
      .filter(({ x, y, entering }) => x || y || entering);
    if (moves.length)
      motion.animate(lanes, 200, (t) => {
        for (const { item, x, y, entering } of moves) {
          item.style.transform =
            t === 1 ? '' : `translate(${x * (1 - t)}px, ${y * (1 - t)}px)`;
          if (entering) item.style.opacity = t === 1 ? '' : String(t);
        }
      });
  }
  query.oninput = () => {
    searchTerm = query.value;
    draw();
    const match = lanes
      .querySelector('.feature-card')
      ?.closest<HTMLElement>('.lane');
    lanes.scrollTo({
      left: match?.offsetLeft ?? 0,
      behavior: motion.reducedMotion ? 'instant' : 'smooth',
    });
  };
  draw();
  return wrapper;
}
