import { hierarchy, pack } from 'd3-hierarchy';
import { Vector3 } from 'three';
import type { Workspace } from '../src/criteria/workspace.js';
import { GraphMotion, inspectMarks } from './motion.js';
import { featureTraces, owners } from './model.js';
import { ArrowUpRight, ChevronRight, Columns3, GitCompare } from 'lucide';
import { amount, el, featureUrl, heading, icon, link, svg } from './ui.js';

export function homeView(
  ws: Workspace,
  launched: boolean,
  motion: GraphMotion,
  previous: HTMLElement,
) {
  const oldBubbles = new Map<string, Vector3>();
  for (const mark of previous.querySelectorAll<SVGAElement>('.bubble')) {
    const matrix = mark.transform.baseVal.consolidate()!.matrix;
    oldBubbles.set(
      mark.getAttribute('href')!,
      new Vector3(
        matrix.e,
        matrix.f,
        mark.querySelector('circle')!.r.baseVal.value * matrix.a,
      ),
    );
  }
  const entries = ws.features
    .filter((f) => f.stage !== 'Unlinked')
    .filter((f) => !launched || f.stage === 'Done')
    .map((f) => {
      const runs = featureTraces(ws, f.code);
      return {
        code: f.code,
        title: f.title,
        label: f.recorded?.label || f.title,
        count: runs.length,
        reference: f.recorded?.label ?? f.code,
        people: owners(ws, runs).map((id) => ws.developers[id].name),
      };
    })
    .sort((a, b) => b.count - a.count);
  type Entry = (typeof entries)[number];
  type Tree = { children: Entry[] } | Entry;
  const root = hierarchy<Tree>({ children: entries }, (d) =>
    'children' in d ? d.children : null,
  ).sum((d) => ('count' in d ? Math.max(0.65, d.count) : 0));
  const filter = el(
    'nav',
    'segmented',
    link('#/', launched ? '' : 'selected', 'All features'),
    link('#/?scope=launched', launched ? 'selected' : '', 'Launched'),
  );
  filter.setAttribute('aria-label', 'Feature scope');
  filter.querySelector('.selected')!.setAttribute('aria-current', 'page');
  const actions = el(
    'div',
    'home-actions',
    link('#/board', 'button', icon(Columns3), 'Board'),
    ...(ws.features.filter((f) => f.stage !== 'Unlinked').length > 1
      ? [link('#/compare', 'button', icon(GitCompare), 'Compare')]
      : []),
    filter,
  );
  if (!entries.length) {
    return el(
      'article',
      'workspace-page view-stack',
      el(
        'div',
        'page-bar',
        heading(
          'Features',
          launched
            ? 'No features have launched yet.'
            : 'No features recorded yet.',
        ),
        actions,
      ),
      ...ws.features
        .filter((f) => f.stage === 'Unlinked')
        .map((f) => link(featureUrl(f.code), 'text-link', f.title)),
    );
  }
  const map = svg('svg', {
    class: 'feature-map',
    role: 'group',
    'aria-label': 'Features sized by trace count',
  });
  const bubbles = pack<Tree>().size([480, 350]).padding(5)(root).leaves();
  // Pack fits an enclosing circle. Fit the visible leaves to the rectangular map.
  const left = Math.min(...bubbles.map((b) => b.x - b.r));
  const top = Math.min(...bubbles.map((b) => b.y - b.r));
  const width = Math.max(...bubbles.map((b) => b.x + b.r)) - left;
  const height = Math.max(...bubbles.map((b) => b.y + b.r)) - top;
  const scale = Math.min(456 / width, 326 / height);
  const plotWidth = width * scale + 24;
  map.setAttribute(
    'viewBox',
    [240 - plotWidth / 2, 0, plotWidth, 350].join(' '),
  );
  for (const bubble of bubbles) {
    const f = bubble.data;
    if (!('code' in f)) continue;
    const radius = bubble.r * scale;
    const x = 240 + (bubble.x - left - width / 2) * scale;
    const y = 175 + (bubble.y - top - height / 2) * scale;
    const href = featureUrl(f.code);
    const a = svg('a', {
      href,
      class: f.count ? 'bubble' : 'bubble empty-bubble',
      'aria-label': f.title,
    });
    a.classList.toggle('compact', radius < 40);
    const label = (
      f.label.length > 24 ? f.label.slice(0, 21) + '…' : f.label
    ).split(' ');
    const lines: string[] = [];
    const fontSize = radius < 40 ? 11 : 13;
    const leading = fontSize + 2;
    const maxChars = Math.max(
      8,
      Math.round((radius * 1.76) / (fontSize * 0.5)),
    );
    for (const word of label) {
      const last = lines.length - 1;
      if (last >= 0 && lines[last].length + word.length + 1 <= maxChars)
        lines[last] += ' ' + word;
      else lines.push(word);
    }
    if (
      radius < 30 ||
      lines.length > 3 ||
      lines.length * leading > radius * 1.25
    ) {
      lines.splice(
        0,
        lines.length,
        f.reference.length > maxChars
          ? f.reference.slice(0, maxChars - 1) + '…'
          : f.reference,
      );
    }
    const compact = radius < 30;
    const title = svg('text', { class: 'bubble-title' });
    title.style.fontSize = fontSize + 'px';
    lines.forEach((line, i) => {
      const baseline = compact ? 4 : (i - lines.length / 2) * leading + 3;
      const maxWidth =
        1.85 *
        Math.sqrt(Math.max(0, radius ** 2 - (baseline - fontSize / 2) ** 2));
      const attrs: Record<string, number | string> = {
        x: 0,
        y: baseline,
      };
      if (line.length * fontSize * 0.53 > maxWidth) {
        attrs.textLength = maxWidth;
        attrs.lengthAdjust = 'spacingAndGlyphs';
      }
      title.append(svg('tspan', attrs, line));
    });
    a.append(
      svg('title', {}, f.title + ' · ' + amount(f.count, 'trace')),
      svg('circle', { r: radius }),
      ...(radius >= 14 ? [title] : []),
      ...(!compact
        ? [
            svg(
              'text',
              { class: 'bubble-count', y: (lines.length * leading) / 2 + 6 },
              amount(f.count, 'trace'),
            ),
          ]
        : []),
    );
    const target = new Vector3(x, y, radius);
    const start = oldBubbles.get(href) ?? new Vector3(x, y, radius * 0.84);
    const point = new Vector3();
    motion.animate(a, 440, (t) => {
      point.lerpVectors(start, target, t);
      a.setAttribute(
        'transform',
        `translate(${point.x} ${point.y}) scale(${point.z / radius})`,
      );
    });
    map.append(a);
  }
  const table = el(
    'table',
    'feature-table',
    el(
      'thead',
      '',
      el(
        'tr',
        '',
        ...['Feature', 'Developers', 'Traces'].map((name) =>
          el('th', '', name),
        ),
      ),
    ),
    el(
      'tbody',
      '',
      ...entries.map((f) =>
        el(
          'tr',
          '',
          el(
            'td',
            '',
            link(
              featureUrl(f.code),
              'index-row',
              el('span', '', f.title),
              el('small', 'code', f.reference),
            ),
          ),
          el('td', 'people', f.people.join(', ') || '—'),
          el(
            'td',
            '',
            el('span', 'row-count', String(f.count), icon(ChevronRight)),
          ),
        ),
      ),
    ),
  );
  const marks = [...map.querySelectorAll('a'), ...table.querySelectorAll('a')];
  const current = el('figcaption', 'map-caption');
  function highlight(mark?: Element) {
    const selected = mark?.getAttribute('href') ?? featureUrl(entries[0].code);
    const entry = entries.find((item) => featureUrl(item.code) === selected)!;
    current.replaceChildren(
      link(
        selected,
        'map-link',
        el('strong', '', entry.title),
        el('span', '', amount(entry.count, 'trace')),
        icon(ArrowUpRight),
      ),
    );
    marks.forEach((item) =>
      item.classList.toggle(
        'is-active',
        item.getAttribute('href') === selected,
      ),
    );
  }
  highlight();
  inspectMarks(marks, highlight);
  const unlinked = ws.features.find((f) => f.stage === 'Unlinked');
  return el(
    'article',
    'workspace-page home-page',
    el(
      'div',
      'page-bar',
      heading(
        'Features',
        amount(entries.length, 'feature') +
          ' · ' +
          amount(
            entries.reduce((total, entry) => total + entry.count, 0),
            'trace',
          ),
      ),
      actions,
    ),
    el(
      'div',
      'overview',
      el(
        'div',
        'feature-index',
        table,
        ...(unlinked
          ? [
              link(
                featureUrl(unlinked.code),
                'unlinked',
                unlinked.title,
                el('span', '', String(featureTraces(ws, unlinked.code).length)),
                icon(ChevronRight),
              ),
            ]
          : []),
      ),
      el(
        'figure',
        'map-figure',
        el(
          'div',
          'map-heading',
          el('h2', '', 'Trace distribution'),
          el('p', 'subtitle', 'Larger circles represent more traces.'),
        ),
        el('div', 'map-field', map),
        current,
      ),
    ),
  );
}
