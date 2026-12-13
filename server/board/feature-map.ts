import { packSiblings } from 'd3-hierarchy';
import { Vector3 } from 'three';
import { Maximize, Minus, Plus } from 'lucide';
import type { Feature } from '../src/criteria/workspace.js';
import { GraphMotion } from './motion.js';
import { featureUrl } from './routes.js';
import { amount, el, icon, svg } from './ui.js';

export function positions(
  counts: number[],
  width: number,
  height: number,
  zoom = 1,
) {
  const bubbles = packSiblings(
    counts.map((count) => ({ r: Math.sqrt(Math.max(1, count)) })),
  );
  const left = Math.min(...bubbles.map((b) => b.x - b.r));
  const top = Math.min(...bubbles.map((b) => b.y - b.r));
  const w = Math.max(...bubbles.map((b) => b.x + b.r)) - left;
  const h = Math.max(...bubbles.map((b) => b.y + b.r)) - top;
  const scale = Math.min(width / w, height / h, (180 * zoom) / bubbles[0].r);
  // Spread the centers along the longer axis without distorting the circles.
  const sx = Math.min(width / w, 1.35 * scale);
  const sy = Math.min(height / h, 1.35 * scale);
  const inset = Math.min(4, scale * 0.12);
  return bubbles.map(
    (b) =>
      new Vector3(
        width / 2 + (b.x - left - w / 2) * sx,
        height / 2 + (b.y - top - h / 2) * sy,
        b.r * scale - inset,
      ),
  );
}

function label(
  feature: Feature,
  count: number,
  r: number,
  measure: CanvasRenderingContext2D,
) {
  const text = svg('text', { class: 'bubble-title' });
  const font = Math.min(18, Math.max(r < 13 ? 8 : 10, Math.round(r * 0.205)));
  const compact = r < 49;
  const showCount = r >= 35;
  measure.font = '550 ' + font + 'px "Geist Variable", sans-serif';
  const width = compact ? r * 1.65 : r * 1.52;
  const fits = (s: string) => measure.measureText(s).width <= width;
  const subject = feature.title.replace(
    /^(feat|fix|chore|refactor|test|docs)(\([^)]+\))?:\s*/i,
    '',
  );
  const words = (
    compact
      ? r < 13
        ? feature.recorded.label.replace(/^#/, '')
        : feature.recorded.label
      : subject
  )
    .trim()
    .split(/\s+/);
  const lines: string[] = [];
  const limit = compact ? 1 : r < 78 ? 2 : 3;
  while (words.length && lines.length < limit) {
    let line = words.shift()!;
    while (words.length && fits(line + ' ' + words[0]))
      line += ' ' + words.shift();
    if (!fits(line) || (words.length && lines.length === limit - 1)) {
      while (line && !fits(line + '…')) line = line.slice(0, -1);
      line += '…';
    }
    lines.push(line);
  }
  if (r < 7) return text;
  const step = font * 1.22;
  lines.forEach((line, i) =>
    text.append(
      svg(
        'tspan',
        {
          x: 0,
          y:
            (i - (lines.length - 1) / 2) * step +
            (showCount ? -step * 0.27 : font * 0.35),
          'font-size': font,
        },
        line,
      ),
    ),
  );
  if (showCount)
    text.append(
      svg(
        'tspan',
        {
          x: 0,
          y: (lines.length * step) / 2 + step * 0.46,
          class: 'bubble-count',
          'font-size': Math.min(font - 1, 12),
        },
        amount(count, 'trace'),
      ),
    );
  return text;
}

export function featureMap(
  entries: { feature: Feature; count: number }[],
  motion: GraphMotion,
  previous: HTMLElement,
  signal: AbortSignal,
) {
  const field = el('div', 'map-field');
  const map = svg('svg', {
    class: 'feature-map',
    role: 'group',
    'aria-label': 'Features sized by trace count',
  });
  field.append(map);
  const old = new Map(
    Array.from(
      previous.querySelectorAll<SVGAElement>('.bubble[transform]'),
      (node) => {
        const { e, f, a } = node.transform.baseVal.consolidate()!.matrix;
        return [
          node.getAttribute('href'),
          new Vector3(e, f, a * node.querySelector('circle')!.r.baseVal.value),
        ];
      },
    ),
  );
  const marks = entries.map(({ feature, count }) => {
    const name = feature.title + ' · ' + amount(count, 'trace');
    const a = svg('a', {
      href: featureUrl(feature.code),
      class: 'bubble',
      'aria-label': name,
    });
    const body = svg('g', {});
    a.append(body);
    a.classList.toggle('empty-bubble', !count);
    map.append(a);
    return a;
  });
  const measure = document.createElement('canvas').getContext('2d')!;
  let zoom = 1;
  // Use native scrolling on touch screens. Let a mouse drag the enlarged map.
  field.onpointerdown = (event) => {
    if (zoom === 1 || event.pointerType !== 'mouse' || event.button !== 0)
      return;
    const x = event.clientX,
      y = event.clientY,
      left = field.scrollLeft,
      top = field.scrollTop;
    field.onpointermove = (move) => {
      if (!move.buttons) {
        field.onpointermove = null;
        return;
      }
      const dx = move.clientX - x,
        dy = move.clientY - y;
      if (!field.hasPointerCapture(move.pointerId)) {
        if (Math.hypot(dx, dy) < 5) return;
        field.setPointerCapture(move.pointerId);
        field.classList.add('panning');
      }
      field.scrollTo(left - dx, top - dy);
    };
  };
  field.ondragstart = () => false;
  field.onlostpointercapture = () => {
    field.onpointermove = null;
    field.classList.remove('panning');
  };
  const smaller = el('button', '', icon(Minus));
  const larger = el('button', '', icon(Plus));
  const reset = el('button', '', icon(Maximize));
  const tools = el('div', 'map-tools', smaller, reset, larger);
  function setZoom(value: number) {
    const x = (field.scrollLeft + field.clientWidth / 2) / zoom;
    const y = (field.scrollTop + field.clientHeight / 2) / zoom;
    zoom = value;
    field.classList.toggle('zoomed', zoom > 1);
    layout();
    field.scrollTo(
      x * zoom - field.clientWidth / 2,
      y * zoom - field.clientHeight / 2,
    );
  }
  for (const [button, name, change] of [
    [smaller, 'Zoom out', -0.5],
    [reset, 'Fit to view', 0],
    [larger, 'Zoom in', 0.5],
  ] as const) {
    button.title = name;
    button.setAttribute('aria-label', name);
    button.onclick = () => setZoom(change ? zoom + change : 1);
  }
  function layout() {
    const w = field.clientWidth * zoom,
      h = field.clientHeight * zoom;
    if (!w || !h) return;
    smaller.disabled = reset.disabled = zoom === 1;
    larger.disabled = zoom === 3;
    map.setAttribute('width', String(w));
    map.setAttribute('height', String(h));
    const inset = Math.min(20, w * 0.035, h * 0.035);
    const points = positions(
      entries.map((e) => e.count),
      w - inset * 2,
      h - inset * 2,
      zoom,
    );
    for (const [i, mark] of marks.entries()) {
      const target = points[i];
      target.x += inset;
      target.y += inset;
      const radius = target.z;
      const { feature, count } = entries[i];
      const body = mark.firstElementChild!;
      const matrix = mark.transform.baseVal.consolidate()?.matrix;
      const start = matrix
        ? new Vector3(
            matrix.e,
            matrix.f,
            matrix.a * mark.querySelector('circle')!.r.baseVal.value,
          )
        : (old.get(mark.getAttribute('href')) ??
          new Vector3(
            (target.x - w / 2) * 0.88 + w / 2,
            (target.y - h / 2) * 0.88 + h / 2,
            radius * 0.6,
          ));
      body.replaceChildren(
        svg('circle', { r: radius }),
        label(feature, count, radius, measure),
      );
      const at = new Vector3();
      motion.animate(
        mark,
        matrix ? 240 : 410 + Math.min(190, i * 8),
        (progress) => {
          at.lerpVectors(start, target, progress);
          mark.setAttribute(
            'transform',
            'translate(' + at.x + ' ' + at.y + ') scale(' + at.z / radius + ')',
          );
        },
      );
    }
  }
  const observer = new ResizeObserver(layout);
  observer.observe(field);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  return { field, marks, tools };
}
