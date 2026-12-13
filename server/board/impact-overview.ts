import {
  ArrowRight,
  BookMarked,
  Building2,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  FlaskConical,
  Info,
  Layers,
  Repeat2,
  type IconNode,
} from 'lucide';
import type { Feature, Workspace } from '../src/criteria/workspace.js';
import {
  combine,
  type ImpactSummary,
  type RepositoryImpact,
} from '../src/viewer/impact.js';
import { coverage } from './attempts.js';
import { costChart, emptyChart } from './impact-chart.js';
import {
  changeValue,
  costPerThousand,
  costRows,
  delta,
  deltaLabel,
  impactScope,
  percent,
  thousandRuns,
  usd,
} from './impact-model.js';
import { explain, type Explanation } from './metric-help.js';
import {
  calculation,
  changeHelp,
  hiddenHelp,
  priceHelp,
  pricesHelp,
  recordedHelp,
  runsHelp,
  successHelp,
  tasksHelp,
} from './impact-help.js';
import { read } from './live.js';
import { picker } from './picker.js';
import { address, impactUrl, insightsUrl } from './routes.js';
import { amount, el, icon, link } from './ui.js';
import './impact.css';

function metric(
  shape: IconNode,
  name: string,
  value: string,
  note: string,
  help: Explanation,
) {
  return explain(
    el(
      'div',
      '',
      el('dt', '', icon(shape), name),
      el('dd', '', value),
      el('dd', 'caption', note),
    ),
    help,
  );
}

function evidence(data: ImpactSummary) {
  const { with: current, without: base, tasks, matched } = data;
  const rate = (passed: number, total: number) =>
    percent(total ? passed / total : null);
  return el(
    'dl',
    'cost-evidence',
    metric(
      Layers,
      'Tasks compared',
      String(matched),
      'of ' + amount(tasks, 'replayed task'),
      tasksHelp(data),
    ),
    metric(
      Repeat2,
      'Replay runs',
      String(current.runs + base.runs),
      current.runs + ' per side',
      runsHelp(data),
    ),
    metric(
      CircleCheck,
      'Success rate',
      rate(current.successes, current.runs),
      rate(base.successes, base.runs) + ' without Criteria',
      successHelp(data),
    ),
    metric(
      FlaskConical,
      'Hidden tests passed',
      rate(current.hiddenPassed, current.hiddenTotal),
      base.hiddenTotal
        ? rate(base.hiddenPassed, base.hiddenTotal) + ' without Criteria'
        : 'No baseline tests',
      hiddenHelp(data),
    ),
  );
}

function method(data: ImpactSummary) {
  const math = el(
    'details',
    'cost-method',
    el('summary', '', icon(Info), 'How we calculate cost', icon(ChevronDown)),
    el(
      'p',
      '',
      'We compare the same task in the same experiment, with and without Criteria. Both sides need the same number of runs and a recorded cost for every run.',
    ),
    el(
      'p',
      '',
      'We divide total replay cost, including failed runs, by the number of successes and multiply by 1,000. A run succeeds if it changes code, passes the check and passes all available hidden tests.',
    ),
  );
  for (const [label, side] of [
    ['Without Criteria', data.without],
    ['With Criteria', data.with],
  ] as const) {
    math.append(
      explain(
        el(
          'p',
          'calculation',
          el('strong', '', label),
          calculation(side, thousandRuns),
        ),
        priceHelp(side, label, thousandRuns),
      ),
    );
  }
  return math;
}

function comparison(data: ImpactSummary) {
  const before = costPerThousand(data.without);
  const after = costPerThousand(data.with);
  const copy = el('div', 'cost-copy', el('h2', '', 'Cost per ' + thousandRuns));
  const headline = el('div', 'cost-hero', copy);
  if (before == null || after == null) {
    const which =
      before == null && after == null
        ? 'on either side'
        : before == null
          ? 'without Criteria'
          : 'with Criteria';
    copy.append(
      el('p', 'cost-message', 'No comparison yet'),
      el(
        'p',
        'cost-explanation',
        'No run succeeded ' +
          which +
          '. Both sides need a successful run to compare costs.',
      ),
    );
    headline.append(emptyChart());
  } else {
    const change = delta(before, after)!;
    const difference = change.change;
    const lower = difference < 0;
    const direction = difference === 0 ? 'same' : lower ? 'lower' : 'higher';
    headline.classList.add(direction);
    const result = explain(
      el('p', 'cost-result'),
      changeHelp(before, after, thousandRuns),
    );
    const description = el(
      'p',
      'cost-explanation',
      'At this rate, ' + thousandRuns + ' would cost ',
    );
    if (difference) {
      result.append(
        el('strong', '', changeValue(change)),
        el('span', '', direction),
      );
      description.append(
        explain(
          el(
            'strong',
            '',
            usd(Math.abs(difference)) + (lower ? ' less' : ' more'),
          ),
          changeHelp(before, after, thousandRuns, true),
        ),
        ' with Criteria.',
      );
    } else {
      result.append(el('strong', '', 'No change'));
      description.append(
        explain(
          el('strong', '', usd(before)),
          changeHelp(before, after, thousandRuns),
        ),
        ' with or without Criteria.',
      );
    }
    copy.append(result, description);
    headline.append(costChart(data));
  }
  copy.append(method(data));
  return el('section', 'cost-panel', headline, evidence(data));
}

function recordedCost(features: Feature[], repos: string[]) {
  const attempts = features
    .filter((f) => repos.includes(f.repo))
    .flatMap((f) => f.attempts);
  return coverage(attempts).cost;
}

function unmeasured(features: Feature[], repos: string[], data: ImpactSummary) {
  const cost = recordedCost(features, repos);
  const copy = el('div', 'cost-copy');
  if (cost.value != null) {
    copy.append(
      el('h2', '', 'Recorded agent cost'),
      explain(
        el('p', 'cost-result', el('strong', '', usd(cost.value))),
        recordedHelp(cost.count),
      ),
      el(
        'p',
        'cost-explanation',
        'Across ',
        explain(
          el('span', '', amount(cost.count, 'priced trace')),
          recordedHelp(cost.count),
        ),
        '. No replay comparison yet.',
      ),
    );
  } else
    copy.append(el('h2', 'cost-message', 'Measure cost per ' + thousandRuns));
  if (data.tasks)
    copy.append(
      el(
        'p',
        'cost-explanation',
        'Each task needs equal run counts and complete costs on both sides. Check the task results below.',
      ),
    );
  else
    copy.append(
      el(
        'p',
        'cost-explanation',
        'Use ',
        el('code', '', 'criteria eval --session <id>'),
        ' to compare a task with and without Criteria. Replays use model credits.',
      ),
      link(address('traces'), 'button', 'Find a trace', icon(ArrowRight)),
    );
  return el(
    'section',
    'cost-panel',
    el('div', 'cost-hero', copy, emptyChart()),
  );
}

function breakdown(
  { byOrg, groups }: ReturnType<typeof impactScope>,
  results: RepositoryImpact[],
  features: Feature[],
) {
  const list = el('div', 'repo-costs');
  const labels = [
    byOrg ? 'Organization' : 'Repository',
    'Tasks compared',
    'Without Criteria',
    'With Criteria',
    'Change',
  ];
  if (results.length) {
    const head = el(
      'div',
      'cost-row cost-head',
      ...labels.map((label) => el('span', '', label)),
    );
    head.setAttribute('aria-hidden', 'true');
    list.append(head);
  }
  function cell(label: string, value: string, help: Explanation, cls = '') {
    return explain(
      el('span', cls, el('span', 'cell-label', label + ' '), value),
      help,
      true,
    );
  }

  for (const result of costRows(groups, results)) {
    const { name, repos, tasks } = result;
    const [owner, repo] = name.split('/');
    const count =
      repos.length === 1 ? '1 repository' : repos.length + ' repositories';
    const row = link(
      byOrg
        ? impactUrl(name)
        : insightsUrl(tasks ? 'impact' : 'attempts', name),
      'cost-row',
      el(
        'span',
        'cost-repo',
        icon(byOrg ? Building2 : BookMarked),
        byOrg
          ? el(
              'span',
              '',
              el('strong', '', name),
              ' · ',
              explain(
                el('span', '', count),
                [
                  'Repositories',
                  'The number of distinct repositories in this organization, including repositories with no replays.',
                ],
                true,
              ),
            )
          : el('span', '', owner + ' / ', el('strong', '', repo)),
      ),
    );
    if (tasks) {
      const before = costPerThousand(result.without);
      const after = costPerThousand(result.with);
      const change = delta(before, after);
      explain(row, pricesHelp(result, thousandRuns));
      row.append(
        cell(
          labels[1],
          result.matched + ' of ' + result.tasks,
          tasksHelp(result),
          'task-count',
        ),
        cell(
          labels[2],
          usd(before),
          priceHelp(result.without, labels[2], thousandRuns),
        ),
        cell(
          labels[3],
          usd(after),
          priceHelp(result.with, labels[3], thousandRuns),
          'with-price',
        ),
        cell(
          labels[4],
          deltaLabel(before, after),
          changeHelp(before, after, thousandRuns),
          'row-change ' +
            (!change?.change ? '' : change.change < 0 ? 'lower' : 'higher'),
        ),
      );
    } else {
      const cost = recordedCost(features, repos);
      if (cost.value != null) explain(row, recordedHelp(cost.count));
      row.append(
        el(
          'span',
          'no-runs',
          cost.value == null
            ? 'No replays'
            : explain(
                el('span', '', usd(cost.value) + ' recorded'),
                recordedHelp(cost.count),
                true,
              ),
          byOrg ? ' · View repositories' : ' · View attempts',
        ),
      );
    }
    row.append(icon(ChevronRight));
    list.append(row);
  }
  return el(
    'section',
    'cost-breakdown',
    el(
      'h2',
      '',
      byOrg ? 'Organizations' : 'Repositories',
      results.length ? el('span', 'caption', 'Cost per ' + thousandRuns) : '',
    ),
    list,
  );
}

export function impactOverview(
  repositories: string[],
  params: URLSearchParams,
  signal: AbortSignal,
  loadWorkspace: () => Promise<Workspace>,
) {
  const org = params.get('org') ?? '';
  const scope = impactScope(repositories, org);
  const { repos, owners } = scope;
  const top = el('div', 'page-bar', el('h1', '', 'Criteria'));
  if (org && !repos.length)
    return el(
      'article',
      'workspace-page view-stack cost-page',
      top,
      el(
        'p',
        'empty',
        'No repositories found for ' + org + '. ',
        link(impactUrl(), 'text-link', 'View all organizations'),
      ),
    );
  if (owners.length > 1) {
    const options = ['', ...owners].map((value) => ({
      label: value || 'All organizations',
      value,
      href: impactUrl(value),
    }));
    top.append(
      picker('Organization', options, org, undefined, (label) =>
        el('span', 'picker-label', icon(Building2), label),
      ),
    );
  } else if (owners.length)
    top.append(el('span', 'picker-label', icon(Building2), owners[0]));
  const content = el('div', 'cost-content');
  content.setAttribute('aria-live', 'polite');
  async function load() {
    content.replaceChildren(el('p', 'empty', 'Loading cost comparisons…'));
    try {
      const data = await read<RepositoryImpact[]>('impact/summary', signal);
      if (signal.aborted) return;
      const results = data.filter((r) => repos.includes(r.repo));
      const total = combine(results);
      const features =
        !total.matched && repos.length ? (await loadWorkspace()).features : [];
      if (signal.aborted) return;
      content.replaceChildren(
        total.matched ? comparison(total) : unmeasured(features, repos, total),
      );
      if (repos.length) content.append(breakdown(scope, results, features));
    } catch {
      if (signal.aborted) return;
      const retry = el('button', 'btn', 'Try again');
      retry.onclick = () => void load();
      content.replaceChildren(
        el('p', 'empty', 'Could not load cost comparisons. ', retry),
      );
    }
  }
  void load();
  return el('article', 'workspace-page view-stack cost-page', top, content);
}
