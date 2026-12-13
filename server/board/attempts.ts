import {
  ArrowUpRight,
  ChevronRight,
  Coins,
  GitMerge,
  GitPullRequest,
  Info,
  Layers,
  MessagesSquare,
  Route,
  Terminal,
  type IconNode,
} from 'lucide';
import type { Attempt, Feature, Workspace } from '../src/criteria/workspace.js';
import { amount, el, featureUrl, icon, link } from './ui.js';
import { runUrl } from './model.js';
import './attempts.css';

const number = (v?: number | null) =>
  v == null ? '—' : v.toLocaleString('en-US');
const usd = (v?: number | null) =>
  v == null
    ? '—'
    : '$' +
      v.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: v < 1 ? 4 : 2,
      });
const elapsed = (ms?: number) => {
  if (ms == null) return '—';
  if (ms > 0 && ms < 1000) return '<1s';
  const s = Math.round(ms / 1000),
    m = Math.floor(s / 60);
  return m >= 60
    ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
    : (m ? m + 'm ' : '') + (s % 60) + 's';
};
const labels: Record<string, string> = {
  ux: 'UI / UX',
  endpoint: 'API',
  tests: 'Tests',
  data: 'Data',
  infra: 'Infrastructure',
  docs: 'Docs',
  other: 'Other',
};
const category = (a: Attempt) =>
  a.category ? (labels[a.category] ?? a.category) : 'Unclassified';
const outcome = (a: Attempt) =>
  a.outcome.charAt(0).toUpperCase() + a.outcome.slice(1).replaceAll('_', ' ');

export function coverage(attempts: Attempt[]) {
  const traces = [
    ...new Map(
      attempts.flatMap((a) => a.sessions.map((s) => [s.id, s] as const)),
    ).values(),
  ];
  function recorded(key: 'costUsd' | 'tokens') {
    const values = traces.flatMap((s) =>
      s.usage?.[key] == null ? [] : [s.usage[key]],
    );
    return {
      count: values.length,
      value: values.length ? values.reduce((sum, n) => sum + n, 0) : null,
    };
  }
  return {
    traces,
    cost: recorded('costUsd'),
    tokens: recorded('tokens'),
    samples: traces.filter((s) => s.usage?.synthetic).length,
  };
}

function stat(
  shape: IconNode,
  title: string,
  value: string,
  description: string,
) {
  return el(
    'div',
    '',
    el('dt', '', icon(shape), title),
    el('dd', '', value),
    el('dd', 'caption', description),
  );
}

function usageInfo(
  ws: Workspace,
  attempts: Attempt[],
  data: ReturnType<typeof coverage>,
) {
  const { samples, traces, cost, tokens } = data;
  const sample = samples > 0 && samples === traces.length;
  const note = sample
    ? 'Sample traces have no recorded cost or token usage.'
    : !cost.count && !tokens.count
      ? 'No cost or token usage was recorded.'
      : cost.count < traces.length || tokens.count < traces.length
        ? 'Some traces have incomplete usage.'
        : 'How usage is measured';
  const info = el(
    'details',
    'usage-info',
    el('summary', '', icon(Info), note, icon(ChevronRight)),
  );
  const explanation = el(
    'div',
    'usage-copy',
    el(
      'p',
      '',
      'Tokens include reported input, output and cache usage. Cost comes from Claude’s cost records. Codex token counts do not include a dollar cost.',
    ),
    el(
      'p',
      '',
      'To capture usage, record a live agent session with Thought and sync the repository. A missing charge stays unknown.',
    ),
    el(
      'p',
      '',
      'Each trace counts once in this summary. An attempt includes every linked trace, even if another branch shares it.',
    ),
  );
  const repo = ws.features.find((f) => f.attempts.includes(attempts[0]))?.repo;
  const other = ws.features.find(
    (f) =>
      f.repo &&
      f.repo !== repo &&
      f.attempts.some(
        (a) => a.metrics?.costUsd != null && a.metrics?.tokens?.total != null,
      ),
  );
  info.append(explanation);
  const box = el('div', 'usage-note', info);
  if (!cost.count && !tokens.count && other)
    box.append(
      link(
        '#/insights?tab=attempts&repo=' + encodeURIComponent(other.repo),
        'usage-example',
        'See recorded usage in ' + other.repo.split('/').at(-1),
        icon(ArrowUpRight),
      ),
    );
  return box;
}

function detail(
  a: Attempt,
  feature: Feature,
  recent: Map<string, Workspace['recent'][number]>,
) {
  const m = a.metrics;
  const facts = el('dl', 'attempt-facts');
  function fact(label: string, value?: string | number | null) {
    if (value != null)
      facts.append(
        el('div', '', el('dt', '', label), el('dd', '', String(value))),
      );
  }
  fact('Category source', a.categorySource ?? 'No analysis');
  fact('Model', m?.model);
  fact('Files read', m?.filesRead);
  fact('Files edited', m?.filesEdited);
  fact('Interruptions', m?.interruptions);
  fact('Subagents', m?.subagents);
  if (a.pr?.files != null)
    fact(
      'PR changes',
      amount(a.pr.files, 'file') +
        ' · +' +
        number(a.pr.additions) +
        ' / −' +
        number(a.pr.deletions),
    );
  fact('Reported cost', m?.costUsd == null ? 'Unavailable' : usd(m.costUsd));
  fact(
    'Tokens',
    m?.tokens?.total == null ? 'Unavailable' : number(m.tokens.total),
  );
  const links = el('div', 'attempt-traces');
  for (const s of a.sessions) {
    const title = recent.get(s.id)?.firstPrompt;
    const name =
      s.agent === 'claude'
        ? 'Claude Code'
        : s.agent === 'codex'
          ? 'Codex'
          : s.agent;
    const measured = [];
    if (s.usage?.tokens != null)
      measured.push(number(s.usage.tokens) + ' tokens');
    if (s.usage?.costUsd != null) measured.push(usd(s.usage.costUsd));
    const anchor = link(
      runUrl(s),
      '',
      icon(Route),
      el('span', '', title || name + ' · ' + s.externalId.slice(0, 8)),
      el('small', '', [name, s.id.slice(0, 8), ...measured].join(' · ')),
      icon(ChevronRight),
    );
    if (title) anchor.title = title;
    links.append(anchor);
  }
  return el(
    'div',
    'attempt-detail',
    el(
      'div',
      'attempt-intent',
      el('strong', '', a.branch),
      link(featureUrl(feature.code), '', 'View feature', icon(ArrowUpRight)),
    ),
    ...(a.intent ? [el('p', '', a.intent)] : []),
    facts,
    ...(a.sessions.length
      ? [el('h3', '', amount(a.sessions.length, 'trace')), links]
      : []),
  );
}

function row(a: Attempt, max: number, cost: boolean, tokens: boolean) {
  const m = a.metrics;
  const identity = el(
    'span',
    'attempt-name',
    el('strong', '', a.pr?.title || a.branch),
    el(
      'small',
      '',
      icon(a.outcome === 'merged' ? GitMerge : GitPullRequest),
      [
        a.pr && '#' + a.pr.number,
        outcome(a),
        amount(a.sessions.length, 'trace'),
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  const badge = el('span', 'attempt-category', el('span', '', category(a)));
  if (a.categorySource) badge.title = a.categorySource;
  if (a.categorySource?.startsWith('Inferred'))
    badge.append(el('small', '', 'Inferred'));
  function cell(label: string, value: string) {
    return el('span', 'attempt-value', el('small', '', label), value);
  }
  const calls = m?.toolCalls,
    failures = m?.failedToolCalls;
  const track = el('span', 'call-track');
  track.setAttribute('aria-hidden', 'true');
  const fill = el('span', 'call-fill'),
    errors = el('span', 'call-errors');
  fill.style.width = (100 * (calls ?? 0)) / max + '%';
  errors.style.width = (100 * (failures ?? 0)) / Math.max(1, calls ?? 0) + '%';
  fill.append(errors);
  track.append(fill);
  const tools = el(
    'span',
    'attempt-tools',
    el(
      'span',
      '',
      el('small', 'calls-label', 'Tool calls'),
      number(calls),
      el('small', '', failures == null ? '' : amount(failures, 'error')),
    ),
    track,
  );
  return el(
    'summary',
    'attempt-grid',
    identity,
    badge,
    cell('Duration', elapsed(m?.durationMs)),
    cell('Prompts', number(m?.prompts)),
    tools,
    ...(cost ? [cell('Cost', usd(m?.costUsd))] : []),
    ...(tokens ? [cell('Tokens', number(m?.tokens?.total))] : []),
    icon(ChevronRight),
  );
}

export function attemptsView(
  ws: Workspace,
  attempts: Attempt[],
  current?: Feature,
) {
  if (!attempts.length)
    return el('p', 'empty', 'No attempts recorded for this repository.');
  const page = el('div', 'attempts');
  const data = coverage(attempts);
  const { traces, cost, tokens } = data;
  const agents = [
    ...new Set(
      traces.map((s) =>
        s.agent === 'claude'
          ? 'Claude Code'
          : s.agent === 'codex'
            ? 'Codex'
            : s.agent,
      ),
    ),
  ].sort();
  const total = (
    key: 'toolCalls' | 'prompts' | 'failedToolCalls' | 'interruptions',
  ) => {
    if (attempts.some((a) => a.metrics?.[key] == null)) return null;
    return attempts.reduce((n, a) => n + a.metrics![key]!, 0);
  };
  const from = (n: number) => n + ' of ' + traces.length + ' traces';
  const tools = stat(
    Terminal,
    'Tool calls',
    number(total('toolCalls')),
    total('failedToolCalls') == null
      ? ''
      : number(total('failedToolCalls')) + ' errors',
  );
  const stats = el(
    'dl',
    'attempt-stats',
    stat(
      GitPullRequest,
      'Attempts',
      number(attempts.length),
      attempts.filter((a) => a.outcome === 'merged').length + ' merged',
    ),
    stat(Route, 'Unique traces', number(traces.length), agents.join(' · ')),
    cost.count
      ? stat(Coins, 'Reported cost', usd(cost.value), from(cost.count))
      : stat(
          MessagesSquare,
          'Prompts',
          number(total('prompts')),
          total('interruptions') == null
            ? ''
            : number(total('interruptions')) + ' interruptions',
        ),
    tokens.count
      ? stat(
          Layers,
          'Recorded tokens',
          number(tokens.value),
          from(tokens.count),
        )
      : tools,
  );
  if (!current || attempts.length > 1) page.append(stats);
  page.append(usageInfo(ws, attempts, data));
  const sort = el('select', '');
  sort.setAttribute('aria-label', 'Sort attempts');
  const sorts = new Map<string, (a: Attempt) => number>([
    ['Pull request', (a) => -(a.pr?.number ?? Infinity)],
    ['Most tool calls', (a) => a.metrics?.toolCalls ?? -1],
    ['Most errors', (a) => a.metrics?.failedToolCalls ?? -1],
    ['Longest duration', (a) => a.metrics?.durationMs ?? -1],
    ['Most prompts', (a) => a.metrics?.prompts ?? -1],
  ]);
  if (cost.count) sorts.set('Highest cost', (a) => a.metrics?.costUsd ?? -1);
  if (tokens.count)
    sorts.set('Most tokens', (a) => a.metrics?.tokens?.total ?? -1);
  for (const key of sorts.keys()) sort.add(new Option(key, key));
  const filter = el('select', '');
  filter.setAttribute('aria-label', 'Filter by category');
  filter.add(new Option('All categories', ''));
  for (const label of [...new Set(attempts.map(category))].sort())
    filter.add(new Option(label, label));
  const title = el('h2', '', 'Attempts');
  const controls = el('div', 'attempt-controls', title);
  if (filter.options.length > 2) controls.append(filter);
  if (attempts.length > 1) controls.append(sort);
  const list = el('div', 'attempt-list');
  list.classList.toggle('has-cost', !!cost.count);
  list.classList.toggle('has-tokens', !!tokens.count);
  const max = Math.max(1, ...attempts.map((a) => a.metrics?.toolCalls ?? 0));
  const recent = new Map(ws.recent.map((s) => [s.id, s]));
  const entries = attempts.map((a) => {
    const related = current ?? ws.features.find((f) => f.attempts.includes(a))!;
    const details = el(
      'details',
      'attempt-item',
      row(a, max, !!cost.count, !!tokens.count),
    );
    if (current && attempts.length === 1) details.open = true;
    details.ontoggle = () => {
      if (details.open && details.childElementCount === 1)
        details.append(detail(a, related, recent));
    };
    return { a, details };
  });
  const head = el(
    'div',
    'attempt-grid attempt-head',
    ...[
      'Feature',
      'Category',
      'Duration',
      'Prompts',
      'Tool calls',
      ...(cost.count ? ['Cost'] : []),
      ...(tokens.count ? ['Tokens'] : []),
    ].map((label) => el('span', '', label)),
  );
  function draw() {
    const by = sorts.get(sort.value)!;
    const matches = entries
      .filter(({ a }) => !filter.value || category(a) === filter.value)
      .sort((l, r) => by(r.a) - by(l.a));
    title.textContent =
      'Attempts' +
      (filter.value ? ' · ' + matches.length + ' of ' + attempts.length : '');
    list.replaceChildren(head, ...matches.map((m) => m.details));
  }
  filter.onchange = sort.onchange = draw;
  draw();
  if (!current || attempts.length > 1) page.append(controls);
  page.append(list);
  return page;
}
