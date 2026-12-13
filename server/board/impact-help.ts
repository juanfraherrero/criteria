import type { ImpactSummary, Judge } from '../src/viewer/impact.js';
import {
  costPerThousand,
  delta,
  deltaLabel,
  percent,
  thousandRuns,
  usd,
} from './impact-model.js';
import type { Explanation } from './metric-help.js';

type Side = ImpactSummary['with'];

export function tasksHelp({ matched, tasks }: ImpactSummary): Explanation {
  return [
    'Tasks compared',
    'We count each task once per experiment when both sides have the same number of runs and every run has a price.',
    matched +
      ' included · ' +
      (tasks - matched) +
      ' excluded · ' +
      tasks +
      ' total',
  ];
}

export function runsHelp(data: ImpactSummary): Explanation {
  return [
    'Replay runs',
    'We add the runs with and without Criteria for matched tasks, including failed runs.',
    data.with.runs +
      ' with + ' +
      data.without.runs +
      ' without = ' +
      (data.with.runs + data.without.runs),
  ];
}

function rate(label: string, n: number, total: number) {
  return (
    label +
    ' · ' +
    (total ? n + ' ÷ ' + total + ' ≈ ' + percent(n / total) : 'No data')
  );
}

export function successHelp(data: ImpactSummary): Explanation {
  return [
    'Success rate',
    'A successful run changes code, passes the project check and passes every available hidden test. Divide successes by all matched runs on each side.',
    rate('With', data.with.successes, data.with.runs),
    rate('Without', data.without.successes, data.without.runs),
  ];
}

export function hiddenHelp(
  data: Pick<ImpactSummary, 'with' | 'without'>,
  allRuns = false,
): Explanation {
  return [
    'Hidden tests passed',
    'We divide hidden tests passed by hidden tests run across ' +
      (allRuns ? 'all' : 'matched') +
      ' runs. Each test counts once per run.',
    rate('With', data.with.hiddenPassed, data.with.hiddenTotal),
    rate('Without', data.without.hiddenPassed, data.without.hiddenTotal),
  ];
}

type Unit = 'success' | typeof thousandRuns;

function costMethod(unit: Unit) {
  return (
    'We divide the cost of all runs, including failures, by the number of successful runs' +
    (unit === thousandRuns ? ' and multiply by 1,000.' : '.')
  );
}

export function calculation(side: Side, unit: Unit) {
  if (!side.runs) return 'No matching runs';
  if (side.totalCostUsd == null) return 'Missing price for at least one run';
  if (!side.successes) return 'No successful runs';
  return (
    usd(side.totalCostUsd) +
    ' ÷ ' +
    side.successes +
    (unit === thousandRuns
      ? ' × 1,000 ≈ ' + usd(costPerThousand(side))
      : ' ≈ ' + usd(side.costPerSuccessUsd))
  );
}

export function priceHelp(
  side: Side,
  label: string,
  unit: Unit = 'success',
): Explanation {
  return [
    label + ' · cost per ' + unit,
    costMethod(unit),
    calculation(side, unit),
  ];
}

export function pricesHelp(
  data: ImpactSummary,
  unit: Unit = 'success',
): Explanation {
  return [
    'Cost per ' + unit,
    costMethod(unit),
    'With · ' + calculation(data.with, unit),
    'Without · ' + calculation(data.without, unit),
  ];
}

export function changeHelp(
  before: number | null,
  after: number | null,
  unit: Unit = 'success',
  dollars = false,
): Explanation {
  const title = 'Change in cost per ' + unit;
  if (before == null || after == null)
    return [
      title,
      'We need complete prices and at least one successful run on each side to compare costs.',
    ];
  const difference = delta(before, after)!.change;
  if (!difference)
    return [
      title,
      'The cost per ' + unit + ' is the same with and without Criteria.',
      usd(before) + ' on both sides',
    ];
  const lower = difference < 0;
  const differenceLabel =
    usd(Math.abs(difference)) + (lower ? ' less' : ' more');
  const prices = usd(before) + ' without → ' + usd(after) + ' with';
  if (dollars || !before)
    return [
      title,
      'We subtract the lower cost per ' +
        unit +
        ' from the higher cost.' +
        (before
          ? ''
          : ' The cost without Criteria was zero, so we cannot calculate a percentage.'),
      prices,
      differenceLabel,
    ];
  return [
    lower ? 'Cost reduction' : 'Cost increase',
    'We divide the ' +
      (lower ? 'savings' : 'extra cost') +
      ' per ' +
      unit +
      ' by the cost without Criteria, then multiply by 100. We use unrounded costs.',
    prices,
    differenceLabel + ' · ' + deltaLabel(before, after),
  ];
}

export function recordedHelp(count: number): Explanation {
  return [
    'Recorded agent cost',
    'We add the reported cost of each distinct trace with a price. This total excludes estimates and does not measure savings.',
    count + (count === 1 ? ' priced trace' : ' priced traces'),
  ];
}

export function judgeHelp({ win, loss, tie }: Judge): Explanation {
  return [
    'Judge wins',
    'Each win is a comparison in which the judge preferred the solution with Criteria. Ties and losses do not count as wins.',
    win + loss + tie
      ? win + ' won · ' + loss + ' lost · ' + tie + ' tied'
      : 'No verdicts recorded',
  ];
}
