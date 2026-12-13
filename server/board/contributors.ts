import { LineCurve, MathUtils, Vector2 } from 'three';
import { GraphMotion, inspectMarks } from './motion.js';
import type { Feature, Workspace } from '../src/criteria/workspace.js';
import {
  actorIds,
  featureTraces,
  featuredTrace,
  number,
  owners,
  runUrl,
  traceLabel,
} from './model.js';
import { teamUrl } from './detail.js';
import { el, heading, link, metric, svg } from './ui.js';

interface GraphNode {
  id: string;
  kind: 'developer' | 'agent' | 'trace';
  label: string;
  x: number;
  y: number;
}
export function contributorView(
  ws: Workspace,
  f: Feature,
  params: URLSearchParams,
  motion: GraphMotion,
) {
  const runs = featureTraces(ws, f.code);
  const ids = actorIds(runs);
  const devs = owners(ws, runs);
  const mode = params.get('view') === 'trace' ? 'trace' : 'agent';
  const url = teamUrl(f);
  const selectedId = params.get('agent') ?? params.get('dev');
  const related = runs.filter((r) =>
    r.credits.some(
      (c) => c.agent === selectedId || ws.agents[c.agent].owner === selectedId,
    ),
  );
  const featured = featuredTrace(related.length ? related : runs);
  const traceButton =
    featured && link(runUrl(featured), 'button primary', 'View trace');
  const traceOption =
    featured &&
    link(url + '?view=trace', mode === 'trace' ? 'selected' : '', 'Traces');
  const switcher = el(
    'nav',
    'segmented',
    link(url, mode === 'agent' ? 'selected' : '', 'Agents'),
    ...(traceOption ? [traceOption] : []),
  );
  switcher.setAttribute('aria-label', 'Graph view');
  switcher.querySelector('.selected')?.setAttribute('aria-current', 'page');
  const dialog = el('dialog', 'metadata');
  function inspect(id: string, kind: 'developer' | 'agent') {
    const isAgent = kind === 'agent';
    const includes = (actor: string) =>
      isAgent ? actor === id : ws.agents[actor].owner === id;
    const matches = runs.filter((r) =>
      r.credits.some((c) => includes(c.agent)),
    );
    const close = el('button', 'metadata-close', 'Close');
    close.onclick = () => dialog.close();
    const title = el(
      'h2',
      '',
      isAgent ? ws.agents[id].name : ws.developers[id].name,
    );
    title.id = 'metadata-title';
    dialog.setAttribute('aria-labelledby', title.id);
    dialog.replaceChildren(
      el(
        'div',
        'metadata-heading',
        el(
          'small',
          '',
          isAgent
            ? 'Agent metadata · Owner ' +
                ws.developers[ws.agents[id].owner].name
            : 'Developer metadata · ' + ws.developers[id].name,
        ),
        title,
      ),
      el('dl', 'metadata-metrics', metric('Sessions', number(matches.length))),
      el('footer', 'metadata-footer', close),
    );
    dialog.showModal();
  }

  const delegated = new Set(
    runs.flatMap((r) => r.credits.filter((c) => c.parent).map((c) => c.agent)),
  );
  const nodes: GraphNode[] = [];
  const columns: GraphNode[][] = [[], [], []];
  function add(
    id: string,
    kind: GraphNode['kind'],
    label: string,
    col: number,
  ) {
    const n = { id, kind, label, x: 0, y: 0 };
    columns[col].push(n);
    nodes.push(n);
  }
  devs.forEach((id) => add(id, 'developer', ws.developers[id].name, 0));
  if (mode === 'trace')
    runs.forEach((r) => add(r.id, 'trace', traceLabel(r), 1));
  else
    ids.forEach((id) =>
      add(id, 'agent', ws.agents[id].name, delegated.has(id) ? 2 : 1),
    );
  const width = 644;
  const height = Math.max(423, ...columns.map((col) => col.length * 64 + 50));
  columns.forEach((col, kind) =>
    col.forEach((node, i) => {
      const t = (i + 1) / (col.length + 1);
      node.y =
        kind === 0 && col.length > 1
          ? 92 + (i * (height - 178)) / (col.length - 1)
          : t * height;
      node.x =
        kind === 0
          ? 117 + 140 * i
          : kind === 1
            ? 294 + (i % 2 === 0 ? -30 : 48)
            : 494;
    }),
  );
  const canvas = svg('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'network',
    role: 'group',
    'aria-label': 'Contributors to ' + f.title,
  });
  const edges = new Map<
    string,
    {
      from: string;
      to: string;
      curve: LineCurve;
      path: SVGPathElement;
      dot: SVGCircleElement;
      layout: () => void;
    }
  >();
  function edge(from: string, to: string, kind: string) {
    const key = JSON.stringify([from, to, kind]);
    if (edges.has(key)) return;
    const a = nodes.find((n) => n.id === from)!;
    const b = nodes.find((n) => n.id === to)!;
    const curve = new LineCurve(new Vector2(), new Vector2());
    const path = svg('path', { class: 'edge ' + kind });
    const dot = svg('circle', {
      class: 'route-dot',
      r: 3.5,
      visibility: 'hidden',
      'aria-hidden': 'true',
    });
    function layout() {
      curve.v1.set(a.x, a.y);
      curve.v2.set(b.x, b.y);
      curve.updateArcLengths();
      path.setAttribute('d', `M ${a.x} ${a.y} L ${b.x} ${b.y}`);
    }
    layout();
    edges.set(key, { from, to, curve, path, dot, layout });
    canvas.append(path, dot);
  }
  for (const run of runs)
    for (const c of run.credits) {
      edge(
        ws.agents[c.agent].owner,
        mode === 'trace' ? run.id : c.agent,
        'owns',
      );
      if (mode === 'agent' && c.parent) edge(c.parent, c.agent, 'delegates');
    }
  const marks = new Map<SVGAElement, GraphNode>();
  const selection = el('span', 'selection');
  let pinned =
    nodes.find((node) => node.id === selectedId) ??
    nodes.find((node) => node.id === featured?.credits.at(-1)?.agent) ??
    nodes[0];
  function selectNode(node: GraphNode | undefined) {
    selection.textContent = node ? 'Selected · ' + node.label : '';
    for (const edge of edges.values())
      edge.path.classList.toggle(
        'is-active',
        edge.from === node?.id || edge.to === node?.id,
      );
    for (const [mark, n] of marks)
      mark.classList.toggle('is-selected', n === node);
  }
  for (const node of nodes) {
    const href =
      node.kind === 'trace'
        ? runUrl(runs.find((r) => r.id === node.id)!)
        : url +
          '?' +
          (node.kind === 'agent' ? 'agent' : 'dev') +
          '=' +
          encodeURIComponent(node.id);
    const mark = svg('a', {
      href,
      class: 'graph-node ' + node.kind,
      transform: 'translate(' + node.x + ' ' + node.y + ')',
      'aria-label': node.kind + ' ' + node.label,
    });
    if (node.kind !== 'trace')
      mark.addEventListener('click', (event) => {
        event.preventDefault();
        const target = featuredTrace(
          runs.filter((run) =>
            run.credits.some(
              (c) =>
                c.agent === node.id || ws.agents[c.agent].owner === node.id,
            ),
          ),
        );
        if (target && traceButton && traceOption)
          traceButton.href = runUrl(target);
        pinned = node;
        selectNode(node);
        inspect(node.id, node.kind as 'agent' | 'developer');
      });
    const isDev = node.kind === 'developer';
    const child = delegated.has(node.id);
    const pillWidth = Math.max(76, node.label.length * 8 + 24);
    if (isDev) mark.append(svg('circle', { r: 36 }));
    else
      mark.append(
        svg('rect', {
          x: -pillWidth / 2,
          y: -15,
          width: pillWidth,
          height: 30,
          rx: child ? 6 : 15,
          class: child ? 'child-node' : 'parent-node',
        }),
      );
    mark.append(
      svg(
        'title',
        {},
        node.kind === 'agent'
          ? node.label +
              ' · Owner ' +
              ws.developers[ws.agents[node.id].owner].name
          : node.label,
      ),
    );
    const label = svg('text', { class: 'node-mark', y: 5 });
    if (isDev) {
      const words = node.label.split(' ');
      label.append(
        svg('tspan', { x: 0, y: words.length > 1 ? -2 : 5 }, words[0]),
      );
      if (words.length > 1)
        label.append(svg('tspan', { x: 0, y: 14 }, words.slice(1).join(' ')));
    } else label.textContent = node.label;
    mark.append(label);
    marks.set(mark, node);
    canvas.append(mark);
  }
  selectNode(pinned);
  const reset = el('button', 'reset-layout', 'Reset layout');
  reset.hidden = true;
  const initial = new Map(
    nodes.map((node) => [node, new Vector2(node.x, node.y)]),
  );
  function place(mark: SVGAElement, x: number, y: number) {
    const node = marks.get(mark)!;
    node.x = MathUtils.clamp(x, 58, width - 58);
    node.y = MathUtils.clamp(y, 26, height - 46);
    mark.setAttribute('transform', `translate(${node.x} ${node.y})`);
    for (const edge of edges.values()) {
      if (edge.from === node.id || edge.to === node.id) edge.layout();
    }
  }
  reset.onclick = () => {
    for (const [mark, node] of marks) {
      const home = initial.get(node)!;
      if (node.x === home.x && node.y === home.y) continue;
      const start = new Vector2(node.x, node.y);
      motion.animate(mark, 240, (t) => {
        place(
          mark,
          MathUtils.lerp(start.x, home.x, t),
          MathUtils.lerp(start.y, home.y, t),
        );
      });
    }
    marks.keys().next().value?.focus();
    reset.hidden = true;
  };
  for (const [mark, node] of marks) {
    mark.addEventListener('pointerdown', () => {
      if (motion.cancel(mark)) reset.hidden = false;
    });
    enableNodeDrag(canvas, mark, node, (x, y) => {
      motion.cancel(mark);
      place(mark, x, y);
      reset.hidden = false;
    });
  }
  let active: SVGAElement | undefined;
  inspectMarks([...marks.keys()], (selected) => {
    if (active === selected) return;
    active = selected;
    selectNode(selected ? marks.get(selected) : pinned);
    const id = selected && marks.get(selected)!.id;

    const routes = [...edges.values()].filter((edge) => {
      const connected = edge.from === id || edge.to === id;
      edge.dot.setAttribute('visibility', 'hidden');

      return connected;
    });

    motion.animate(canvas, 700, (t) => {
      for (const { curve, dot } of routes) {
        const point = curve.getPointAt(t);
        dot.setAttribute('cx', String(point.x));
        dot.setAttribute('cy', String(point.y));
        dot.setAttribute('visibility', t > 0 && t < 1 ? 'visible' : 'hidden');
      }
    });
  });
  const result = el(
    'article',
    'workspace-page view-stack contributor-page',
    el(
      'div',
      'page-bar',
      heading('Developers and agents', 'Connections for ' + f.title + '.'),
      ...(traceButton ? [traceButton] : []),
    ),
    el(
      'figure',
      'network-figure',
      el('div', 'network-field', canvas),
      el(
        'figcaption',
        'legend',
        el(
          'span',
          '',
          mode === 'agent'
            ? 'Lines show developer, agent, and sub-agent connections.'
            : 'Lines connect developers to their traces.',
        ),
        selection,
      ),
    ),
    el('div', 'graph-switch', el('small', '', 'View'), switcher, reset),
    dialog,
  );
  return result;
}

function enableNodeDrag(
  canvas: SVGSVGElement,
  mark: SVGAElement,
  node: GraphNode,
  place: (x: number, y: number) => void,
) {
  let drag:
    { id: number; screen: Vector2; origin: Vector2; at: DOMPoint } | undefined;
  let moved = false;
  const graphPoint = (event: PointerEvent) =>
    new DOMPoint(event.clientX, event.clientY).matrixTransform(
      canvas.getScreenCTM()!.inverse(),
    );

  mark.addEventListener('dragstart', (event) => event.preventDefault());
  mark.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    moved = false;
    drag = {
      id: event.pointerId,
      screen: new Vector2(event.clientX, event.clientY),
      origin: new Vector2(node.x, node.y),
      at: graphPoint(event),
    };
    mark.setPointerCapture(event.pointerId);
  });
  mark.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    if (
      !moved &&
      drag.screen.distanceTo(new Vector2(event.clientX, event.clientY)) < 5
    )
      return;
    moved = true;
    const point = graphPoint(event);
    place(
      drag.origin.x + point.x - drag.at.x,
      drag.origin.y + point.y - drag.at.y,
    );
  });
  mark.addEventListener('lostpointercapture', () => {
    drag = undefined;
  });
  mark.addEventListener(
    'click',
    (event) => {
      if (moved && event.detail !== 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      moved = false;
    },
    true,
  );
  mark.addEventListener('keydown', (event) => {
    const offsets: Record<string, [number, number]> = {
      ArrowUp: [0, -12],
      ArrowDown: [0, 12],
      ArrowLeft: [-12, 0],
      ArrowRight: [12, 0],
    };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    place(node.x + offset[0], node.y + offset[1]);
  });
}
