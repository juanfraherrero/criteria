import { createElement, type IconNode } from 'lucide';
import {
  stages,
  type Developer,
  type Stage,
} from '../src/criteria/workspace.js';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  ...children: (string | Node)[]
) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((child) => child != null));
  return node;
}

// Keep the recorded context separate from the user's own words.
export function augmentation(text: string, subagent = false) {
  const panel = el(
    'details',
    'augmentation',
    el(
      'summary',
      '',
      subagent ? 'Subagent prompt augmented' : 'Prompt augmented',
    ),
    el('div', '', text),
  );
  panel.open = true;
  return panel;
}

export function link(
  href: string,
  className: string,
  ...children: (string | Node)[]
) {
  const anchor = el('a', className, ...children);
  anchor.href = href;
  return anchor;
}

export function stageIcon(stage: Stage) {
  const index = (stages as readonly Stage[]).indexOf(stage);
  const icon = el('i', 'status-icon stage-' + (index < 0 ? 'other' : index));
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

export function avatar(dev: Developer) {
  const badge = el('span', 'avatar ' + dev.color, dev.initials);
  badge.title = dev.name;
  badge.setAttribute('aria-label', dev.name);
  return badge;
}

export function amount(n: number, label: string) {
  return n + ' ' + label + (n === 1 ? '' : 's');
}

export function heading(title: string, subtitle: string) {
  return el(
    'div',
    'page-heading',
    el('h1', '', title),
    el('p', 'subtitle', subtitle),
  );
}

export function metric(label: string, value: string) {
  return el('div', 'metric', el('dt', '', label), el('dd', '', value));
}
export function icon(shape: IconNode) {
  return createElement(shape, {
    class: 'ui-icon',
    'aria-hidden': 'true',
    focusable: 'false',
  });
}
export function section(title: string, content: Node, shape?: IconNode) {
  const label = el('h2', '', title);
  if (shape) label.prepend(icon(shape));
  return el('section', '', label, content);
}
export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  text?: string,
) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs))
    node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}
