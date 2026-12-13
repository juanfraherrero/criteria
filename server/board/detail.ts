import { featureUrl, runUrl } from './routes.js';
import { featureHeading } from './repository.js';
import {
  ArrowUpRight,
  Bot,
  ChartColumn,
  Route,
  Target,
  UsersRound,
} from 'lucide';
import type { Feature, Workspace } from '../src/criteria/workspace.js';
import {
  actorIds,
  featureTraces,
  featuredTrace,
  money,
  number,
  owners,
  traceLabel,
} from './model.js';
import { amount, avatar, el, icon, link, metric, section } from './ui.js';

export const teamUrl = (feature: Feature) =>
  featureUrl(feature.code) + '/contributors';

export function featureView(ws: Workspace, f: Feature) {
  const runs = featureTraces(ws, f.code);
  const agents = actorIds(runs);
  const featured = featuredTrace(runs);
  const primaryAgent = featured?.credits.at(-1)?.agent;
  const traces = el(
    'div',
    'trace-tiles',
    ...runs.map((run) =>
      link(
        runUrl(run),
        'tile trace-row',
        el('strong', 'tile-title', traceLabel(run), icon(ArrowUpRight)),
        el('span', 'trace-preview', run.title),
        ...(run.session
          ? [
              el(
                'small',
                'trace-byline',
                ws.agents[run.credits[0].agent].harness,
                ' · ',
                new Date(run.session.startedAt).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                }),
              ),
            ]
          : []),
      ),
    ),
  );
  const agentList = el(
    'div',
    'agent-list',
    ...agents.map((id) => {
      const agent = ws.agents[id];
      const owner = ws.developers[agent.owner];
      return link(
        teamUrl(f) + '?agent=' + encodeURIComponent(id),
        'tile agent-row' + (id === primaryAgent ? ' is-selected' : ''),
        el(
          'span',
          'agent-heading',
          el('strong', '', agent.name),
          icon(ArrowUpRight),
        ),
        el('span', 'agent-owner', avatar(owner), owner.name),
      );
    }),
  );
  const people = el(
    'div',
    'developer-tiles',
    ...owners(ws, runs).map((id) => {
      const profiles = agents
        .map((key) => ws.agents[key])
        .filter((a) => a.owner === id);
      const systems = [...new Set(profiles.map((a) => a.harness))];
      const developer = ws.developers[id];
      return link(
        teamUrl(f) + '?dev=' + encodeURIComponent(id),
        'tile person-row',
        avatar(developer),
        el(
          'div',
          'person-info',
          el('strong', 'tile-title', developer.name, icon(ArrowUpRight)),
          el('span', '', systems.join(' / ')),
          el(
            'span',
            '',
            amount(
              runs.filter((run) =>
                run.credits.some(
                  (credit) => ws.agents[credit.agent].owner === id,
                ),
              ).length,
              'trace',
            ),
          ),
        ),
      );
    }),
  );
  if (!runs.length) {
    traces.append(el('p', 'empty', 'No traces for this feature yet.'));
    agentList.append(el('p', 'empty', 'No agents recorded.'));
    people.append(el('p', 'empty', 'No developers recorded.'));
  }
  return el(
    'article',
    'workspace-page view-stack feature-page',
    featureHeading(f),
    section(
      'Metrics',
      el(
        'dl',
        'feature-metrics',
        metric('Sessions', number(runs.length)),
        metric(
          'Tokens',
          f.recorded.tokens === null ? '—' : number(f.recorded.tokens),
        ),
        metric(
          'Cost',
          f.recorded.costUsd === null ? '—' : money(f.recorded.costUsd * 100),
        ),
        metric(
          'Tool calls',
          f.recorded.toolCalls === null ? '—' : number(f.recorded.toolCalls),
        ),
        metric(
          'Models used',
          f.recorded.models.length ? String(f.recorded.models.length) : '—',
        ),
      ),
      ChartColumn,
    ),
    section('Traces', traces, Route),
    section('Agents', agentList, Bot),
    section('Developers', people, UsersRound),
    ...(f.finding
      ? [section('Recorded intent', el('p', '', f.finding), Target)]
      : []),
  );
}
