import type { Attempt, Feature, Workspace } from '../src/criteria/workspace.js';
import { el, featureUrl, link, heading } from './ui.js';
import { forFeature, type Insight, type Replay } from './model.js';
import { attemptsView } from './attempts.js';
import { read } from './live.js';
import { featureView } from './detail.js';
import type { createAnalysis } from '../src/viewer/client/features.js';

export function analysisView(
  ws: Workspace,
  feature: Feature | undefined,
  params: URLSearchParams,
  sections: ReturnType<typeof createAnalysis>,
  signal: AbortSignal,
) {
  const target = feature ? featureUrl(feature.code) : '#/insights';
  const repo =
    feature?.repo ??
    ws.repos.find((r) => r === params.get('repo')) ??
    ws.repos[0];
  const tab = params.get('tab') ?? (feature ? 'overview' : 'insights');
  const names = feature
    ? ['overview', 'attempts', 'insights', 'replays']
    : ['insights', 'attempts', 'replays'];
  function href(key: string, value: string) {
    const query = new URLSearchParams();
    if (key !== names[0]) query.set('tab', key);
    if (!feature) query.set('repo', value);
    return target + (query.size ? '?' + query.toString() : '');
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
  const title = feature
    ? heading(feature.title, feature.description)
    : el('h1', '', 'Insights');
  const top = el('div', 'page-bar', title);
  const page = el('article', 'workspace-page view-stack analysis', top);
  if (!repo) {
    page.append(el('p', 'empty', 'No repositories have been analyzed yet.'));
    return page;
  }
  if (!feature) {
    const pick = el('select', '');
    pick.setAttribute('aria-label', 'Repository');
    for (const name of ws.repos)
      pick.add(new Option(name, name, false, name === repo));
    pick.onchange = () => {
      location.hash = href(tab, pick.value);
    };
    top.append(pick);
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
          '#/insights?repo=' + encodeURIComponent(repo) + '&tab=' + key,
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
