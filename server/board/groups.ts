import { ChevronRight, TriangleAlert } from 'lucide';
import type {
  CategoryTree,
  GroupNode,
  InsightView,
} from '../src/viewer/groups.js';
import {
  insightSections,
  selection,
  sourceLabel,
  unsureLabel,
  visibleRows,
} from './groups-model.js';
import { categoryLabel } from './model.js';
import { el, icon } from './ui.js';
import './groups.css';

// A node's insights as one block per kind, in the style of the insights page.
export function insightBlocks(insights: InsightView[]) {
  const out: Node[] = [];
  for (const { label, items } of insightSections(insights)) {
    const block = el('section', 'group-kind', el('h3', '', label));
    const list = el('div', 'insight-list');
    for (const i of items) {
      const body = el('div', 'insight-body', el('p', '', i.text));
      if (i.steps.length) {
        const steps = el('ol', 'group-steps');
        for (const s of i.steps) steps.append(el('li', '', s));
        body.append(steps);
      }
      const meta = el(
        'div',
        'insight-meta',
        el('span', '', sourceLabel(i.source)),
        el(
          'small',
          '',
          i.evidenceCount + (i.evidenceCount === 1 ? ' attempt' : ' attempts'),
        ),
      );
      if (i.savingUsd != null)
        meta.append(el('small', '', 'Saves $' + i.savingUsd.toFixed(2)));
      list.append(el('article', 'insight-row', meta, body));
    }
    block.append(list);
    out.push(block);
  }
  return out;
}

// The tree per category and the insights of the node you select. Every value
// goes in as text.
export function groupsView(trees: CategoryTree[], params: URLSearchParams) {
  if (!trees.length)
    return [
      el(
        'div',
        'empty',
        el('p', '', 'No groups yet.'),
        el(
          'p',
          'sub',
          'Groups are built from analysed attempts. Fill them with ',
          el('code', '', 'POST /v1/analysis/pipeline'),
          ' and the repository as ',
          el('code', '', '{"repo":"owner/name"}'),
          ', then reload this page.',
        ),
      ),
    ];
  const collapsed = new Set<string>();
  let selected = selection(trees, params.get('node'))!;
  const treeBox = el('div', 'group-trees');
  const detail = el('section', 'group-detail');
  detail.setAttribute('aria-live', 'polite');

  function select(node: GroupNode, tree: CategoryTree) {
    selected = { node, tree };
    const url = new URL(location.href);
    url.searchParams.set('node', node.id);
    history.replaceState(null, '', url);
    draw();
  }

  function treeCard(tree: CategoryTree) {
    const head = el(
      'div',
      'group-category',
      el('h2', '', categoryLabel(tree.category)),
      el('small', '', tree.root.members + ' attempts'),
    );
    const card = el('section', 'group-tree', head);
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
      card.append(alarm);
    }
    const list = el('ul', 'group-rows');
    for (const { node, expanded, hasChildren } of visibleRows(
      tree.root,
      collapsed,
    )) {
      const row = el('li', 'group-row');
      row.style.paddingLeft = node.depth * 18 + 'px';
      const toggle = el('button', 'group-toggle', icon(ChevronRight));
      toggle.type = 'button';
      toggle.disabled = !hasChildren;
      toggle.setAttribute(
        'aria-label',
        (expanded ? 'Collapse ' : 'Expand ') + node.name,
      );
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.onclick = () => {
        if (expanded) collapsed.add(node.id);
        else collapsed.delete(node.id);
        draw();
      };
      const name = el(
        'button',
        'group-name',
        el('span', '', node.name),
        el('small', '', node.members + ' · depth ' + node.depth),
      );
      name.type = 'button';
      if (node.id === selected.node.id)
        name.setAttribute('aria-current', 'true');
      name.onclick = () => select(node, tree);
      row.append(toggle, name);
      if (node.noFit.length) {
        const badge = el(
          'span',
          'group-badge',
          node.noFit.length + ' doesn’t fit',
        );
        badge.title =
          node.noFit.length + ' attempts fit none of this node’s children';
        row.append(badge);
      }
      list.append(row);
    }
    card.append(list);
    return card;
  }

  function insightsPanel() {
    const { node, tree } = selected;
    const title = el('h2', '', node.name);
    const meta = el(
      'p',
      'sub',
      categoryLabel(tree.category) +
        ' · ' +
        node.members +
        (node.members === 1 ? ' attempt' : ' attempts') +
        ' · depth ' +
        node.depth,
    );
    const out: Node[] = [title, meta];
    if (node.noFit.length)
      out.push(
        el(
          'p',
          'group-alarm',
          icon(TriangleAlert),
          node.noFit.length +
            (node.noFit.length === 1 ? ' attempt fits' : ' attempts fit') +
            ' none of this node’s children: ' +
            node.noFit.join(', '),
        ),
      );
    const sections = insightSections(node.insights);
    if (!sections.length)
      out.push(
        el(
          'p',
          'empty',
          'No insights for this node yet. Extraction fills them.',
        ),
      );
    out.push(...insightBlocks(node.insights));
    return out;
  }

  function draw() {
    treeBox.replaceChildren(...trees.map(treeCard));
    detail.replaceChildren(...insightsPanel());
  }
  draw();
  return [el('div', 'group-layout', treeBox, detail)];
}
