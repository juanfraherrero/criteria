import { readFileSync } from 'node:fs';
import { searchSessions } from './search.js';
import { conversationEvents } from './conversation.js';

// Serve the entire viewer from one response. Only static assets are inlined.
// Session data always enters the page as text, never as markup.
function asset(name: string) {
  return readFileSync(new URL('./client/' + name, import.meta.url), 'utf8');
}

function font(name: string) {
  const file = import.meta.resolve(
    '@fontsource-variable/' +
      name +
      '/files/' +
      name +
      '-latin-wght-normal.woff2',
  );
  return readFileSync(new URL(file)).toString('base64');
}

const styles = `
@font-face { font-family: Geist; font-weight: 100 900; src: url(data:font/woff2;base64,${font('geist')}) format('woff2'); }
@font-face { font-family: Geist Mono; font-weight: 100 900; src: url(data:font/woff2;base64,${font('geist-mono')}) format('woff2'); }
${asset('styles.css')}`;

const script = `
${conversationEvents.toString()}
${searchSessions.toString()}
${asset('traces.js')}
${asset('features.js')}
${asset('player.js')}
${asset('app.js')}`;

const mark =
  '<svg class="brand-mark" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1 24 7 12 13 0 7zM0 12l3.1-1.55L12 14.9l8.9-4.45L24 12l-12 6zM0 17l3.1-1.55L12 19.9l8.9-4.45L24 17l-12 6z"/></svg>';

export function page(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,">
<title>Thought</title>
<style nonce="${nonce}">${styles}</style>
</head>
<body>
<main id="login" hidden>
  <form id="login-form" class="viewer-login">
    ${mark}
    <h1>Sign in to Thought</h1>
    <label for="password">Viewer password</label>
    <div class="password-field">
      <input id="password" type="password" name="password" autocomplete="current-password" required aria-describedby="login-err">
      <button type="button" aria-label="Show password" id="reveal"></button>
    </div>
    <p role="alert" id="login-err"></p>
    <button class="primary" type="submit">Sign in</button>
  </form>
</main>
<div id="app" hidden>
  <header class="topbar">
    <span class="brand">${mark}Thought</span>
    <nav aria-label="Workspace">
      <button id="tab-traces" aria-current="page">Traces</button>
      <button id="tab-features">Features</button>
    </nav>
    <span id="live" role="status" title="Sessions refresh every 3 seconds">Connecting</span>
    <button id="logout" aria-label="Sign out"><span>Sign out</span></button>
  </header>
  <main id="features" hidden></main>
  <main id="traces">
    <aside>
      <h1>Sessions <span id="total"></span></h1>
      <label class="search"><input id="filter" type="search" aria-label="Search sessions" placeholder="Search sessions…"></label>
      <nav id="sessions" aria-label="Recent sessions"></nav>
    </aside>
    <section id="detail" aria-label="Session">
      <button id="back">Sessions</button>
      <div id="bar"></div>
      <div id="timeline" tabindex="0" aria-label="Session events"></div>
    </section>
  </main>
</div>
<dialog id="player" aria-label="Side-by-side replay"></dialog>
<script nonce="${nonce}" type="module">${script}</script>
</body>
</html>`;
}
