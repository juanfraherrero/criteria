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
import {
  changeHelp,
  hiddenHelp,
  priceHelp,
  pricesHelp,
  judgeHelp,
  tasksHelp,
} from './impact-help.js';
import { explain, type Explanation } from './metric-help.js';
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
  const stat = (
    label: string,
    value: string,
    note: string,
    help: Explanation,
  ) => {
    const box = metric(label, value);
    box.append(el('dd', 'caption', note));
    return explain(box, help);
  };
  const before = total.without.costPerSuccessUsd;
  const after = total.with.costPerSuccessUsd;
  const headline = el(
    'dl',
    'cost-evidence task-impact',
    stat(
      'Cost per success',
      usd(after),
      usd(before) + ' without Criteria',
      pricesHelp(total),
    ),
    stat(
      'Hidden tests passed',
      percent(data.with.hiddenPassRate),
      percent(data.without.hiddenPassRate) + ' without Criteria',
      hiddenHelp(data, true),
    ),
    stat(
      'Test files changed',
      percent(data.with.testsRunRate),
      percent(data.without.testsRunRate) + ' without Criteria',
      [
        'Test files changed',
        'We divide runs that changed a test file by all runs that reported this information. This measure does not confirm test execution.',
      ],
    ),
    stat(
      'Judge wins',
      String(data.with.judge.win),
      judgeLabel(data.with),
      judgeHelp(data.with.judge),
    ),
  );
  const change = deltaLabel(before, after);
  const note = el(
    'p',
    'sub task-summary',
    change !== '–'
      ? explain(
          el(
            'strong',
            '',
            change === 'Same cost'
              ? 'Cost per success stayed the same. '
              : 'Cost per success was ' + change + ' with Criteria. ',
          ),
          changeHelp(before, after),
        )
      : '',
    'We compared ',
    explain(
      el(
        'span',
        '',
        total.matched +
          ' of ' +
          total.tasks +
          (total.tasks === 1 ? ' task' : ' tasks'),
      ),
      tasksHelp(total),
    ),
    ' with complete costs and equal run counts. ',
    'Costs include failed runs. Test and judge results include all runs.',
  );
  return [headline, note];
}

function price(side: SideImpact, label: string) {
  return explain(
    el(
      'td',
      '',
      el('strong', '', usd(side.costPerSuccessUsd)),
      el('small', '', side.successes + ' of ' + side.runs + ' succeeded'),
    ),
    priceHelp(side, label),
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
        el('code', '', 'criteria eval'),
        ' to compare a task with and without Criteria.',
      ),
    ];

  const table = el('table', 'task-costs');
  table.createCaption().textContent =
    'Cost per successful task and test results with Criteria';
  table.caption!.className = 'sr-only';
  const head = table.createTHead().insertRow();
  for (const h of [
    'Task',
    'Without Criteria',
    'With Criteria',
    'Change',
    'Results with Criteria',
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
        price(t.without, 'Without Criteria'),
        price(t.with, 'With Criteria'),
        explain(
          el('td', '', change),
          matchedTask(t)
            ? changeHelp(before, after)
            : [
                change,
                'We can compare a task only when both sides have equal run counts and a price for every run.',
                t.with.runs + ' with · ' + t.without.runs + ' without',
              ],
        ),
        el(
          'td',
          '',
          explain(el('span', '', results), hiddenHelp(t, true)),
          explain(
            el(
              'small',
              '',
              judge.win + judge.loss + judge.tie
                ? judgeLabel(t.with)
                : 'No judge verdict',
            ),
            judgeHelp(judge),
          ),
        ),
        cell,
      );
      for (const item of row.cells)
        item.dataset.label = head.cells[item.cellIndex].textContent;
    }
  return [...summary(data), el('div', 'task-table', table)];
}
