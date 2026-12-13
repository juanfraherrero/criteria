import {
  ArrowUpRight,
  ChevronDown,
  PanelRightClose,
  PanelRightOpen,
  Route,
} from 'lucide';
import type { Workspace } from '../src/criteria/workspace.js';
import { GraphMotion, inspectMarks } from './motion.js';
import { featureTraces, traceLabel } from './model.js';
import { featureMap } from './feature-map.js';
import { featureReference } from './repository.js';
import { address, featureUrl, runUrl } from './routes.js';
import { amount, el, heading, icon, link } from './ui.js';
import './home.css';

export function homeView(
  ws: Workspace,
  launched: boolean,
  motion: GraphMotion,
  previous: HTMLElement,
  signal: AbortSignal,
) {
  const entries = ws.features
    .filter((f) => f.stage !== 'Unlinked' && (!launched || f.stage === 'Done'))
    .map((feature) => {
      const runs = featureTraces(ws, feature.code);
      return { feature, runs, count: runs.length };
    })
    .sort((a, b) => b.count - a.count);
  const unlinked = ws.features.find((f) => f.stage === 'Unlinked');
  const filter = el(
    'nav',
    'segmented',
    link(address('features'), launched ? '' : 'selected', 'All features'),
    link(address('features/launched'), launched ? 'selected' : '', 'Launched'),
  );
  filter.setAttribute('aria-label', 'Feature scope');
  filter.querySelector('.selected')!.setAttribute('aria-current', 'page');
  const totals =
    amount(entries.length, 'feature') +
    ' · ' +
    amount(
      entries.reduce((n, e) => n + e.count, 0),
      'trace',
    );
  const top = el('div', 'map-top', heading('Features', totals), filter);
  if (!entries.length) {
    const page = el(
      'article',
      'workspace-page view-stack',
      top,
      el(
        'p',
        'empty',
        launched
          ? 'No features have launched yet.'
          : 'No features recorded yet.',
      ),
    );
    if (unlinked)
      page.append(link(featureUrl(unlinked.code), 'text-link', unlinked.title));
    return page;
  }

  const { field, marks, tools } = featureMap(entries, motion, previous, signal);
  const list = el('div', 'map-list');
  const rows = entries.map(({ feature, runs, count }) => {
    const reference = featureReference(feature.repo, feature.recorded.label);
    const title = link(
      featureUrl(feature.code),
      'index-row',
      el('strong', '', feature.title),
      reference,
    );
    title.title = feature.title;
    const button = el('button', 'map-count', String(count), icon(ChevronDown));
    button.disabled = !count;
    button.setAttribute(
      'aria-label',
      amount(count, 'trace') + ' for ' + feature.title,
    );
    button.setAttribute('aria-expanded', 'false');
    const group = el('div', 'map-group');
    const row = el('div', 'map-row', title, button);
    const links = el('div', 'map-links');
    links.hidden = true;
    button.onclick = () => {
      if (!links.childElementCount)
        for (const run of runs) {
          const a = link(
            runUrl(run),
            '',
            el('span', 'code', traceLabel(run)),
            el('span', '', run.title),
            icon(ArrowUpRight),
          );
          a.title = run.title;
          links.append(a);
        }
      links.hidden = !links.hidden;
      button.setAttribute('aria-expanded', String(!links.hidden));
    };
    group.append(row, links);
    list.append(group);
    return row;
  });
  const toggle = el('button', 'panel-toggle', icon(PanelRightClose));
  const popup = el(
    'section',
    'trace-popup',
    el(
      'div',
      'popup-header',
      icon(Route),
      el('h2', '', 'Traces by feature'),
      toggle,
    ),
    list,
  );
  list.id = 'feature-list';
  toggle.setAttribute('aria-controls', list.id);
  if (unlinked)
    popup.append(
      link(
        featureUrl(unlinked.code),
        'unlinked',
        unlinked.title,
        el('span', '', String(featureTraces(ws, unlinked.code).length)),
        icon(ArrowUpRight),
      ),
    );
  const readout = el('div', 'map-readout');
  const page = el(
    'article',
    'home-page',
    top,
    field,
    el('div', 'map-bottom', tools, readout),
    popup,
  );
  function collapse(closed: boolean) {
    page.classList.toggle('list-closed', closed);
    toggle.setAttribute('aria-expanded', String(!closed));
    toggle.title = closed ? 'Show trace list' : 'Hide trace list';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.replaceChildren(icon(closed ? PanelRightOpen : PanelRightClose));
  }
  collapse(!!previous.querySelector('.list-closed'));
  toggle.onclick = () => {
    collapse(!page.classList.contains('list-closed'));
    highlight(active, true);
  };

  let active = -1;
  function highlight(i: number, fromMap: boolean) {
    if (i < 0) return;
    if (active !== i) {
      marks[active]?.classList.remove('is-active');
      rows[active]?.classList.remove('is-active');
      marks[i].classList.add('is-active');
      rows[i].classList.add('is-active');
      active = i;
      const { feature, count } = entries[i];
      const caption = link(
        featureUrl(feature.code),
        '',
        el('strong', '', feature.title),
        el('span', '', amount(count, 'trace')),
        icon(ArrowUpRight),
      );
      caption.title = feature.title;
      readout.replaceChildren(caption);
    }
    if (!fromMap && field.classList.contains('zoomed')) {
      const mark = marks[i].getBoundingClientRect();
      const viewport = field.getBoundingClientRect();
      if (
        mark.left < viewport.left ||
        mark.top < viewport.top ||
        mark.right > viewport.right ||
        mark.bottom > viewport.bottom
      )
        field.scrollBy({
          left: mark.left - viewport.left + (mark.width - viewport.width) / 2,
          top: mark.top - viewport.top + (mark.height - viewport.height) / 2,
          behavior: motion.reducedMotion ? 'instant' : 'smooth',
        });
    }
    if (fromMap && list.clientHeight) {
      const row = rows[i].getBoundingClientRect();
      const box = list.getBoundingClientRect();
      if (row.top < box.top || row.bottom > box.bottom)
        list.scrollTop += row.top - box.top - (box.height - row.height) / 2;
    }
  }
  highlight(0, false);
  inspectMarks(marks, (mark) => {
    if (mark) highlight(marks.indexOf(mark), true);
  });
  inspectMarks(rows, (row) => {
    if (row) highlight(rows.indexOf(row), false);
  });
  return page;
}
