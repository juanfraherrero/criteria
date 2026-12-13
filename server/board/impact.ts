import { Play } from 'lucide';
import {
  matchedTask,
  summarizeImpact,
  type Impact,
  type SideImpact,
} from '../src/viewer/impact.js';
import {
  comparable,
  deltaLabel,
  judgeLabel,
  percent,
  usd,
} from './impact-model.js';
import { el, icon, metric } from './ui.js';
import './impact.css';

interface ImpactRun {
  experiment: string;
  task: string;
  side: string;
  session: unknown;
}

function summary(data: Impact) {
  const total = summarizeImpact(data);
  const stat = (label: string, value: string, note: string) => {
    const box = metric(label, value);
    box.append(el('dd', 'caption', note));
    return box;
  };
  const before = total.without.costPerSuccessUsd;
  const after = total.with.costPerSuccessUsd;
  const headline = el(
    'dl',
    'cost-evidence task-impact',
    stat('Cost per success', usd(after), usd(before) + ' without Thought'),
    stat(
      'Hidden tests passed',
      percent(data.with.hiddenPassRate),
      percent(data.without.hiddenPassRate) + ' without Thought',
    ),
    stat(
      'Tests run',
      percent(data.with.testsRunRate),
      percent(data.without.testsRunRate) + ' without Thought',
    ),
    stat('Judge wins', String(data.with.judge.win), judgeLabel(data.with)),
  );
  const change = deltaLabel(before, after);
  const note = el(
    'p',
    'sub task-summary',
    change !== '–'
      ? el(
          'strong',
          '',
          change === 'Same cost'
            ? 'Cost per success stayed the same. '
            : 'Cost per success was ' + change + ' with Thought. ',
        )
      : '',
    'We compared ' +
      total.matched +
      ' of ' +
      total.tasks +
      (total.tasks === 1 ? ' task' : ' tasks') +
      ' with complete costs and equal run counts. ',
    'Costs include failed runs. Test and judge results include all runs.',
  );
  return [headline, note];
}

function price(side: SideImpact) {
  return el(
    'td',
    '',
    el('strong', '', usd(side.costPerSuccessUsd)),
    el('small', '', side.successes + ' of ' + side.runs + ' succeeded'),
  );
}

// Show incomplete tasks too, so the user can see why the total excludes them.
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
        'No runs yet. Use ',
        el('code', '', 'thought eval'),
        ' to compare a task with and without Thought.',
      ),
    ];

  const table = el('table', 'task-costs');
  table.createCaption().textContent =
    'Cost per successful task and test results with Thought';
  table.caption!.className = 'sr-only';
  const head = table.createTHead().insertRow();
  for (const h of [
    'Task',
    'Without Thought',
    'With Thought',
    'Change',
    'Results with Thought',
    'Replays',
  ])
    head.append(el('th', '', h));
  const body = table.createTBody();
  for (const exp of data.experiments)
    for (const t of exp.tasks) {
      const runs = replays.filter(
        (r) => r.experiment === exp.experiment && r.task === t.task,
      );
      const row = body.insertRow();
      const name = el(
        'th',
        '',
        el('strong', '', 'Task ' + t.task),
        el('small', '', exp.experiment),
        el('p', '', t.prompt),
      );
      name.scope = 'row';
      const before = t.without.costPerSuccessUsd;
      const after = t.with.costPerSuccessUsd;
      const change = matchedTask(t)
        ? deltaLabel(before, after)
        : t.without.runs !== t.with.runs
          ? 'Unequal runs'
          : 'Missing cost';
      const results = t.with.hiddenTotal
        ? t.with.hiddenPassed +
          '/' +
          t.with.hiddenTotal +
          ' hidden tests passed'
        : 'No hidden tests';
      const judge = t.with.judge;
      const cell = el('td', '');
      if (comparable(runs)) {
        const play = el(
          'button',
          'button primary compare-runs',
          icon(Play),
          'Compare runs',
        );
        play.setAttribute('aria-label', 'Compare runs for task ' + t.task);
        play.onclick = () => open(runs);
        cell.append(play);
      }
      row.append(
        name,
        price(t.without),
        price(t.with),
        el('td', '', change),
        el(
          'td',
          '',
          results,
          el(
            'small',
            '',
            judge.win + judge.loss + judge.tie
              ? judgeLabel(t.with)
              : 'No judge verdict',
          ),
        ),
        cell,
      );
      for (const item of row.cells)
        item.dataset.label = head.cells[item.cellIndex].textContent;
    }
  return [...summary(data), el('div', 'task-table', table)];
}
