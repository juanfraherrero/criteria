import type { traceTurns } from '../src/viewer/graph.js';
import type { Feature, Trace, Workspace } from '../src/criteria/workspace.js';

export function matchingFeatures(features: Feature[], search: string) {
  const query = search.trim().toLowerCase();
  return features.filter((feature) =>
    [
      feature.title,
      feature.code,
      feature.description,
      feature.recorded.label,
      ...feature.attempts.map((a) => a.branch),
    ].some((value) => value?.toLowerCase().includes(query)),
  );
}

export const featureTraces = (ws: Workspace, code: string) =>
  ws.traces.filter((run) => run.featureCode === code);
// The run with the most credited agents shows the most contributor relationships.
export function featuredTrace(runs: Trace[]) {
  return runs.reduce<Trace | undefined>(
    (best, run) =>
      !best || run.credits.length > best.credits.length ? run : best,
    undefined,
  );
}
export const actorIds = (runs: Trace[]) => [
  ...new Set(runs.flatMap((run) => run.credits.map((c) => c.agent))),
];
export const owners = (ws: Workspace, runs: Trace[]) => [
  ...new Set(actorIds(runs).map((id) => ws.agents[id].owner)),
];
export function byline(ws: Workspace, id: string) {
  const agent = ws.agents[id];
  return agent.name + ' via ' + ws.developers[agent.owner].name;
}

export const traceLabel = (run: Trace) => run.id.slice(0, 8);
export type Turn = ReturnType<typeof traceTurns>[number];
// Polling appends events. Reuse unchanged turns so focus and activity playback survive.
export function sameTurn(a: Turn, b: Turn) {
  return (
    a.prompt === b.prompt &&
    a.advice === b.advice &&
    a.response === b.response &&
    a.steps.length === b.steps.length &&
    a.steps.every((event, index) => event === b.steps[index])
  );
}

export function activityCounts(steps: Turn['steps']) {
  return {
    calls: steps.filter((event) => event.role === 'tool').length,
    subagents: steps.filter((event) => event.type === 'SubagentStart').length,
  };
}
export const money = (cents: number) => '$' + (cents / 100).toFixed(2);
export const number = (n: number) => n.toLocaleString('en-US');
export function relatedFeatures(ws: Workspace, id: string) {
  const codes = new Set(
    ws.traces.filter((t) => t.id === id).map((t) => t.featureCode),
  );
  return ws.features.filter((f) => f.stage !== 'Unlinked' && codes.has(f.code));
}

const categories: Record<string, string> = {
  ux: 'UI / UX',
  endpoint: 'API',
  tests: 'Tests',
  data: 'Data',
  infra: 'Infrastructure',
  docs: 'Docs',
  other: 'Other',
};
export const categoryLabel = (value?: string | null) =>
  value ? (categories[value] ?? value) : 'Unclassified';

export interface Insight {
  evidence: { attempt: string; detail: string }[];
}
export interface Replay {
  experiment: string;
  task: string;
  session: { id: string } | null;
}
// Scope analysis to one repository before following branch or session links.
export function forFeature(
  feature: Feature,
  repo: string,
  insights: Insight[],
  replays: Replay[],
) {
  const attempts = feature.repo === repo ? feature.attempts : [];
  const branches = new Set(attempts.map((a) => a.branch));
  const ids = new Set(attempts.flatMap((a) => a.sessions.map((s) => s.id)));
  const key = (r: Replay) => JSON.stringify([r.experiment, r.task]);
  const groups = new Set(
    replays.filter((r) => r.session && ids.has(r.session.id)).map(key),
  );
  return {
    insights: insights.filter((i) =>
      i.evidence.some((e) => branches.has(e.attempt)),
    ),
    replays: replays.filter((r) => groups.has(key(r))),
  };
}
