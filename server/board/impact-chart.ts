import type { ImpactSummary } from '../src/viewer/impact.js';
import { priceHelp } from './impact-help.js';
import { explain } from './metric-help.js';
import { el, svg } from './ui.js';
import { costPerThousand, thousandRuns, usd } from './impact-model.js';

// The top and bottom diamonds are identical. Only the vertical edge encodes
// cost, on the same zero-based scale for both stacks.
function stack(height: number) {
  const art = svg('svg', {
    viewBox: '0 0 184 ' + (height + 64),
    'aria-hidden': 'true',
    class: 'cost-stack',
    'stroke-linejoin': 'round',
  });
  const base = svg('g', { transform: 'translate(2 2)' });
  if (height > 0) {
    base.append(
      svg('path', {
        class: 'left-face',
        d: 'M0 30l90 30v' + height + 'L0 ' + (30 + height) + 'Z',
      }),
      svg('path', {
        class: 'right-face',
        d: 'M180 30L90 60v' + height + 'l90 -30Z',
      }),
    );
    for (let y = height - 10; y >= 2; y -= 10)
      base.append(
        svg('path', { class: 'seam', d: 'M0 ' + (30 + y) + 'l90 30l90 -30' }),
      );
  }
  base.append(
    svg('path', { class: 'top-face', d: 'M0 30L90 0l90 30l-90 30Z' }),
  );
  art.append(base);
  return art;
}

export function costChart(data: ImpactSummary) {
  const before = costPerThousand(data.without)!;
  const after = costPerThousand(data.with)!;
  const max = Math.max(before, after);
  const column = (label: string, value: number, name: string) =>
    explain(
      el(
        'div',
        'cost-column ' + name,
        el('strong', '', usd(value)),
        stack(max ? (value / max) * 128 : 0),
        el('span', '', label),
      ),
      priceHelp(
        name === 'baseline' ? data.without : data.with,
        label,
        thousandRuns,
      ),
    );
  return el(
    'figure',
    'cost-chart',
    el('figcaption', 'sr-only', 'Cost per ' + thousandRuns),
    column('Without Criteria', before, 'baseline'),
    column('With Criteria', after, 'assisted'),
  );
}

// An unmeasured workspace gets the three layers of the Criteria mark, with
// no axes or amounts that could be mistaken for replay data.
export function emptyChart() {
  const mark = el('div', 'cost-mark', stack(8), stack(8), stack(8));
  mark.setAttribute('aria-hidden', 'true');
  return el('div', 'cost-chart empty-chart', mark);
}
