import { featureUrl, insightsUrl } from './routes.js';
import { featureHeading, repositoryPicker } from './repository.js';
import type { Attempt, Feature, Workspace } from '../src/criteria/workspace.js';
import { el, link } from './ui.js';
import { forFeature, type Insight, type Replay } from './model.js';
import { attemptsView } from './attempts.js';
import { groupsView } from './groups.js';
import { impactView } from './impact.js';
import type { CategoryTree } from '../src/viewer/groups.js';
import type { Impact } from '../src/viewer/impact.js';
import { read } from './live.js';
import { featureView } from './detail.js';
import type { createAnalysis } from '../src/viewer/client/features.js';

type PlayerRun = Replay & { side: string };

export function analysisView(
  ws: Workspace,
  feature: Feature | undefined,
  tab: string,
  params: URLSearchParams,
  sections: ReturnType<typeof createAnalysis>,
  signal: AbortSignal,
  openPlayer: (runs: PlayerRun[]) => void = () => undefined,
) {
  const repo =
    feature?.repo ??
    ws.repos.find((r) => r === params.get('repo')) ??
    ws.repos[0];
  const names = feature
    ? ['overview', 'attempts', 'insights', 'replays']
    : ['insights', 'groups', 'impact', 'attempts', 'replays'];
  function href(key: string, value: string) {
    if (!feature) return insightsUrl(key, value);
    return featureUrl(feature.code) + (key === 'overview' ? '' : '/' + key);
  }
  const tabs = el('nav', 'analysis-nav');
  tabs.setAttribute(
    'aria-label',
    feature ? 'Feature details' : 'Repository analysis',
  );
  for (const key of names) {
    const a = link(href(key, repo), '', key[0].toUpperCase() + key.slice(1));
    if (key === tab) a.setAttribute('aria-current', 'page');
    tabs.append(a);
  }
  if (feature && (tab === 'overview' || !repo)) {
    const overview = featureView(ws, feature);
    if (repo) overview.querySelector('.page-heading')!.after(tabs);
    return overview;
  }
  const title = feature ? featureHeading(feature) : el('h1', '', 'Insights');
  const top = el('div', 'page-bar', title);
  const page = el('article', 'workspace-page view-stack analysis', top);
  if (!repo) {
    page.append(el('p', 'empty', 'No repositories have been analyzed yet.'));
    return page;
  }
  if (!feature) {
    top.append(repositoryPicker(ws.repos, repo, (value) => href(tab, value)));
  }
  const panel = el('section', '');
  panel.setAttribute('aria-live', 'polite');
  page.append(tabs, panel);
  const attempts: Attempt[] = feature
    ? feature.attempts
    : ws.features.filter((f) => f.repo === repo).flatMap((f) => f.attempts);
  async function load() {
    panel.replaceChildren(el('p', 'empty', 'Loading…'));
    try {
      if (tab === 'attempts') {
        panel.replaceChildren(attemptsView(ws, attempts, feature));
        return;
      }
      const query = '?repo=' + encodeURIComponent(repo);
      if (tab === 'groups') {
        const trees = await read<CategoryTree[]>('groups' + query, signal);
        if (!signal.aborted)
          panel.replaceChildren(...groupsView(trees, params));
        return;
      }
      if (tab === 'impact') {
        const [data, runs] = await Promise.all([
          read<Impact>('impact' + query, signal),
          read<PlayerRun[]>('replays' + query, signal),
        ]);
        if (!signal.aborted)
          panel.replaceChildren(...impactView(data, runs, openPlayer));
        return;
      }
      const key = tab === 'replays' ? 'replays' : 'insights';
      const path = key + '?repo=' + encodeURIComponent(repo);
      const insights =
        key === 'insights' ? await read<Insight[]>(path, signal) : [];
      const replays =
        key === 'replays' ? await read<Replay[]>(path, signal) : [];
      if (signal.aborted) return;
      const data = feature
        ? forFeature(feature, repo, insights, replays)
        : { insights, replays };
      if (feature && !data[key].length) {
        const more = link(
          insightsUrl(key, repo),
          'text-link',
          'View repository ' + key,
        );
        panel.replaceChildren(
          el('p', 'empty', 'No ' + key + ' linked to this feature. ', more),
        );
      } else panel.replaceChildren(...sections[key](data[key]));
    } catch {
      if (signal.aborted) return;
      const retry = el('button', 'btn', 'Try again');
      retry.onclick = () => void load();
      panel.replaceChildren(
        el('p', 'empty', 'Could not load this section. ', retry),
      );
    }
  }
  void load();
  return page;
}
