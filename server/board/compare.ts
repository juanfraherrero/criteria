import { MathUtils } from 'three';
import type { GraphMotion } from './motion.js';
import type { Feature, Workspace } from '../src/criteria/workspace.js';
import { featureTraces, money, number, owners } from './model.js';
import { el, featureUrl, heading, link } from './ui.js';

export function compareView(
  ws: Workspace,
  left: Feature,
  right: Feature,
  motion: GraphMotion,
  previous: HTMLElement,
) {
  const pair = [left, right];
  function selector(f: Feature, i: number) {
    const select = el('select', 'compare-select');
    select.setAttribute(
      'aria-label',
      i === 0 ? 'First feature' : 'Second feature',
    );
    for (const candidate of ws.features.filter((f) => f.stage !== 'Unlinked')) {
      const option = new Option(
        candidate.title,
        candidate.code,
        false,
        candidate === f,
      );
      option.disabled = candidate === pair[1 - i];
      select.append(option);
    }
    select.onchange = () => {
      location.hash =
        '#/compare/' +
        (i === 0 ? select.value : left.code) +
        '/' +
        (i === 1 ? select.value : right.code);
    };
    return select;
  }
  const cards = el(
    'div',
    'comparison-pair',
    ...pair.map((f, i) =>
      el(
        'section',
        'panel comparison-card series-' + i,
        el(
          'div',
          'meta-line',
          el('span', 'series-key'),
          link(
            featureUrl(f.code),
            'code',
            (f.recorded?.label || f.code) + ' ↗',
          ),
        ),
        selector(f, i),
        el('p', '', f.description),
        el(
          'small',
          '',
          f.stage +
            ' · ' +
            (owners(ws, featureTraces(ws, f.code))
              .map((id) => ws.developers[id].name)
              .join(', ') || 'No developers recorded'),
        ),
      ),
    ),
  );
  function chart(
    label: string,
    values: (number | null)[],
    format: (n: number) => string,
    maximum = Math.max(...values.map((v) => v ?? 0), 1),
  ) {
    return el(
      'div',
      'compare-row',
      el('strong', '', label),
      ...values.map((value, i) => {
        const mark = el('span', 'bar-fill series-' + i);
        const key = label + '-' + i;
        mark.dataset.measure = key;
        const old = previous.querySelector<HTMLElement>(
          `[data-measure="${key}"]`,
        );
        const start = old ? parseFloat(old.style.width) : 0;
        const end = value === null ? 0 : (100 * value) / maximum;
        motion.animate(mark, 360, (t) => {
          mark.style.width = MathUtils.lerp(start, end, t) + '%';
        });
        return el(
          'div',
          'chart-value',
          el('span', '', value === null ? 'No data' : format(value)),
          el('span', 'bar-track', mark),
        );
      }),
    );
  }
  const chartPanel = el(
    'section',
    'panel compare-chart',
    el(
      'div',
      'compare-row chart-head',
      el('span', '', 'Measure'),
      ...pair.map((f) => el('span', 'code', f.recorded?.label || f.code)),
    ),
    chart(
      'Tokens',
      pair.map((f) => f.recorded.tokens),
      number,
    ),
    chart(
      'Cost (USD)',
      pair.map((f) =>
        f.recorded.costUsd === null ? null : f.recorded.costUsd * 100,
      ),
      money,
    ),
    chart(
      'Tool calls',
      pair.map((f) => f.recorded.toolCalls),
      number,
    ),
    chart(
      'Sessions',
      pair.map((f) => featureTraces(ws, f.code).length),
      number,
    ),
  );
  return el(
    'article',
    'workspace-page compare-page',
    heading('Compare features', 'Compare recorded usage and cost.'),
    cards,
    chartPanel,
  );
}
