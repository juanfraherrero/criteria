import { readFileSync } from 'node:fs';

// Only the local, static bundle enters the HTML. All viewer data is fetched
// after sign-in and rendered as text.
function asset(name: string) {
  return readFileSync(
    new URL('../../.workspace/' + name, import.meta.url),
    'utf8',
  );
}
let styles: string, script: string;
const layers =
  'M12 1 24 7 12 13 0 7zM0 12l3.1-1.55L12 14.9l8.9-4.45L24 12l-12 6zM0 17l3.1-1.55L12 19.9l8.9-4.45L24 17l-12 6z';
const favicon = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><style>path{fill:#171717}@media(prefers-color-scheme:dark){path{fill:#fafafa}}</style><path d="${layers}"/></svg>`,
);
const description =
  'Compare costs per 1,000 successful runs with and without Criteria, then inspect the replays, insights and traces.';

export function page(nonce: string): string {
  styles ??= asset('workspace.css');
  script ??= asset('workspace.js');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#fafafa" media="(prefers-color-scheme: light)">
    <meta name="theme-color" content="#0a0a0a" media="(prefers-color-scheme: dark)">
    <meta name="color-scheme" content="light dark">
    <link rel="icon" type="image/svg+xml" sizes="any" href="data:image/svg+xml,${favicon}">
    <meta name="application-name" content="Criteria">
    <meta name="description" content="${description}">
    <meta name="robots" content="noindex, nofollow, noarchive">
    <meta name="referrer" content="no-referrer">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="Criteria">
    <meta property="og:title" content="Criteria">
    <meta property="og:description" content="${description}">
    <meta name="apple-mobile-web-app-title" content="Criteria">
    <style nonce="${nonce}">${styles}</style>
    <title>Criteria</title>
  </head>
  <body>
    <footer id="dock" hidden>
      <a class="brand" data-page="impact" aria-label="Criteria home" title="Criteria home">
        <svg class="brand-mark" width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${layers}"/></svg>
      </a>
      <nav aria-label="Workspace">
        <a data-page="impact" id="impact">Criteria</a>
        <a data-page="insights" id="insights">Insights</a>
        <a data-page="traces" id="tab-traces">Traces</a>
      </nav>
      <button id="find" aria-label="Search workspace" aria-keyshortcuts="Meta+k Control+k"></button>
      <button id="settings" aria-label="Organization settings" title="Organization settings"></button>
      <button id="logout" aria-label="Sign out" title="Sign out"></button>
    </footer>
    <nav aria-label="Breadcrumb" id="crumbs"></nav>
    <main id="view"><p class="caption">Loading workspace…</p></main>
    <dialog id="finder" aria-label="Search workspace"></dialog>
    <main id="traces" hidden>
    <aside id="session-sidebar">
      <h1>Sessions <span id="total"></span><span id="live" role="status" title="Updates every 3 seconds">Connecting</span></h1>
      <label class="trace-search"><input id="filter" type="search" aria-label="Search sessions" placeholder="Search sessions…"></label>
      <nav id="sessions" aria-label="Recent sessions"></nav>
    </aside>
    <section id="detail" aria-label="Session">
      <a id="back" data-page="traces">Sessions</a>
      <header class="session-header">
        <button id="toggle-sessions" aria-controls="session-sidebar" aria-expanded="true" aria-label="Hide sessions" title="Hide sessions"></button>
        <div id="bar"></div>
      </header>
      <div id="timeline" tabindex="0" aria-label="Session events"></div>
    </section>
  </main>
<dialog id="player" aria-label="Side-by-side replay"></dialog>
<script nonce="${nonce}" type="module">${script}</script>
  </body>
</html>`;
}
