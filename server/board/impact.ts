import { Play } from 'lucide';
import type { Bucket, Impact } from '../src/viewer/impact.js';
import {
  comparable,
  deltaLabel,
  judgeLabel,
  percent,
  usd,
} from './impact-model.js';
import { el, icon, metric } from './ui.js';
import './groups.css';

export interface ImpactRun {
  experiment: string;
  task: string;
  side: string;
  session: unknown;
}

// Headline numbers for the repository, then one row per task with a link to
// the side-by-side player. Every value goes in as text.
export function impactView<R extends ImpactRun>(
  data: Impact,
  replays: R[],
  open: (runs: R[]) => void,
) {
  if (!data.with.runs && !data.without.runs)
    return [
      el(
        'p',
        'empty',
        'No runs yet. Run `thought eval` to compare tasks with and without Thought.',
      ),
    ];
  const stat = (label: string, value: string, note: string) => {
    const box = metric(label, value);
    box.append(el('small', '', note));
    return box;
  };
  const sides = (pick: (b: Bucket['with']) => string) =>
    pick(data.without) + ' without · ' + pick(data.with) + ' with';
  const headline = el(
    'dl',
    'impact-stats',
    stat(
      'Cost per success',
      usd(data.with.costPerSuccessUsd),
      usd(data.without.costPerSuccessUsd) +
        ' without · ' +
        deltaLabel(data.without.costPerSuccessUsd, data.with.costPerSuccessUsd),
    ),
    stat(
      'Hidden tests passed',
      percent(data.with.hiddenPassRate),
      sides((s) => percent(s.hiddenPassRate)),
    ),
    stat(
      'Tests that run',
      percent(data.with.testsRunRate),
      sides((s) => percent(s.testsRunRate)),
    ),
    stat('Judge wins', String(data.with.judge.win), judgeLabel(data.with)),
  );
  const note = el(
    'p',
    'sub',
    'Cost per success is the total cost of all runs divided by the runs that wrote code and passed the check and the hidden tests. Headline values are with Thought.',
  );

  const table = el('table', 'impact-table');
  table.createCaption().textContent = 'Impact per task';
  table.caption!.className = 'sr-only';
  const head = table.createTHead().insertRow();
  for (const h of [
    'Task',
    'Runs',
    'Cost per success, without',
    'Cost per success, with',
    'Change',
    'Hidden tests, with',
    'Judge, with',
    '',
  ])
    head.append(el('th', '', h));
  const body = table.createTBody();
  for (const exp of data.experiments)
    for (const t of exp.tasks) {
      const runs = replays.filter(
        (r) => r.experiment === exp.experiment && r.task === t.task,
      );
      const row = body.insertRow();
      const name = el('td', 'impact-task', el('strong', '', 'Task ' + t.task));
      name.append(el('small', '', exp.experiment), el('p', '', t.prompt));
      row.append(
        name,
        el('td', '', t.without.runs + ' / ' + t.with.runs),
        el('td', '', usd(t.without.costPerSuccessUsd)),
        el('td', '', usd(t.with.costPerSuccessUsd)),
        el(
          'td',
          '',
          deltaLabel(t.without.costPerSuccessUsd, t.with.costPerSuccessUsd),
        ),
        el(
          'td',
          '',
          t.with.hiddenTotal
            ? t.with.hiddenPassed + '/' + t.with.hiddenTotal
            : '–',
        ),
        el('td', '', judgeLabel(t.with)),
      );
      const cell = el('td', '');
      if (comparable(runs)) {
        const play = el(
          'button',
          'button primary compare-runs',
          icon(Play),
          'Compare runs',
        );
        play.onclick = () => open(runs);
        cell.append(play);
      }
      row.append(cell);
    }
  return [headline, note, el('div', 'impact-scroll', table)];
}
