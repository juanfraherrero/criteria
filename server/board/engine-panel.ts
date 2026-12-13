import {
  ArrowUpRight,
  ChevronRight,
  CircleCheck,
  CircleMinus,
  CircleX,
  GitBranch,
  type IconNode,
} from 'lucide';
import type {
  AttemptChip,
  EngineNode,
  EngineTree,
  InsightView,
} from '../src/viewer/groups.js';
import { breadcrumb, groupAttempts, outcomeLabel } from './engine-model.js';
import { insightSections } from './groups-model.js';
import { insightRow } from './groups.js';
import { categoryLabel } from './model.js';
import { runUrl } from './routes.js';
import { amount, el, icon, link } from './ui.js';

function insightList(
  label: string,
  items: InsightView[],
  description?: string,
) {
  const list = el(
    'details',
    'engine-kind group-kind',
    el('summary', '', icon(ChevronRight), label),
  );
  list.open = !description;
  if (description) list.append(el('p', 'secondary', description));
  list.append(el('div', 'insight-list', ...items.map(insightRow)));
  return list;
}

export function engineEmpty(
  title: string,
  message: string,
  heading: 'h2' | 'h3' = 'h3',
) {
  return el(
    'div',
    'engine-empty',
    el(heading, '', title),
    el('p', '', message),
  );
}

function insights(node: EngineNode, tree: EngineTree) {
  const sections: HTMLElement[] = insightSections(node.insights).map(
    ({ kind, label, items }) =>
      insightList(kind === 'ask' ? 'Questions' : label, items),
  );
  if (!sections.length)
    sections.push(
      engineEmpty(
        'No group insights yet',
        'Run the pipeline to look for patterns in these attempts.',
      ),
    );
  if (tree.legacyInsights.length)
    sections.push(
      insightList(
        'Earlier category insights (' + tree.legacyInsights.length + ')',
        tree.legacyInsights,
        'These insights apply to the whole ' +
          categoryLabel(tree.category) +
          ' category.',
      ),
    );
  return sections;
}

const outcomeIcons: Record<string, IconNode> = {
  merged: CircleCheck,
  closed: CircleX,
};

function attemptRow(a: AttemptChip) {
  const name = el(
    'div',
    'engine-intent',
    el('strong', '', a.intent || a.branch),
  );
  if (a.intent) name.append(el('small', '', icon(GitBranch), a.branch));
  const status = el(
    'span',
    'engine-outcome',
    icon(outcomeIcons[a.outcome] ?? CircleMinus),
    outcomeLabel(a.outcome),
  );
  status.dataset.outcome = a.outcome;
  const cost = el(
    'span',
    'engine-cost',
    a.costUsd == null
      ? 'Cost unknown'
      : (a.costSource === 'estimated' ? 'Est. $' : '$') + a.costUsd.toFixed(2),
  );
  const session = a.sessions[0];
  return el(
    'li',
    '',
    session
      ? link(
          runUrl(session),
          'engine-attempt',
          name,
          status,
          cost,
          icon(ArrowUpRight),
          el('span', 'sr-only', 'Open trace'),
        )
      : el(
          'div',
          'engine-attempt',
          name,
          status,
          cost,
          el('small', '', 'No trace'),
        ),
  );
}

export function groupPanel(
  node: EngineNode,
  tree: EngineTree,
  choose: (id: string) => void,
) {
  const path = el('nav', 'engine-path');
  path.setAttribute('aria-label', 'Group path');
  const crumbs = breadcrumb(tree, node.id);
  path.append(categoryLabel(tree.category));
  for (const c of crumbs.slice(0, -1)) {
    const button = el('button', '', c.name);
    button.title = c.level;
    button.onclick = () => choose(c.id);
    path.append(icon(ChevronRight), button);
  }
  if (node.noFit.length) {
    const note = el('span', '', amount(node.noFit.length, 'unmatched attempt'));
    note.title = 'These attempts did not match any subgroup.';
    path.append(' · ', note);
  }
  const tabs = el('div', 'segmented engine-tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Group details');
  const head = el(
    'header',
    'engine-detail-head',
    el('div', 'engine-title', el('h2', '', node.name), path),
    tabs,
  );
  const content = el('div', 'engine-content');
  const attempts = groupAttempts(node);
  const tab = (label: string, count: number) =>
    el('button', '', label, el('span', '', String(count)));
  const notes = tab('Insights', node.insights.length);
  const runs = tab('Attempts', attempts.length);
  tabs.append(notes, runs);
  function showAttempts(show: boolean) {
    notes.setAttribute('aria-pressed', String(!show));
    runs.setAttribute('aria-pressed', String(show));
    if (!show) content.replaceChildren(...insights(node, tree));
    else if (attempts.length)
      content.replaceChildren(
        el('ul', 'engine-attempts', ...attempts.map(attemptRow)),
      );
    else
      content.replaceChildren(
        engineEmpty(
          'No attempts available',
          'This group has no recorded attempts.',
        ),
      );
  }
  notes.onclick = () => showAttempts(false);
  runs.onclick = () => showAttempts(true);
  showAttempts(
    !node.insights.length && !tree.legacyInsights.length && attempts.length > 0,
  );
  const panel = el('section', 'engine-detail', head, content);
  panel.setAttribute('aria-label', 'Selected group');
  return panel;
}
