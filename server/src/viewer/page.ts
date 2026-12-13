import { conversationEvents } from './conversation.js';

// The trace viewer: one page, no build, no third-party code. Every value from
// the database goes through textContent, never innerHTML. The CSP allows only
// this page's own script and style (by nonce) and calls to this origin.
export function page(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>thought traces</title>
<style nonce="${nonce}">
:root {
  --bg: #f5f6f8; --panel: #ffffff; --fg: #1c2230; --muted: #667085; --line: #e3e6ec;
  --accent: #3156d3; --user: #0f7b55; --assistant: #3156d3; --tool: #9a5b00; --result: #7a6400;
  --reasoning: #7b3fb8; --subagent: #b8336a; --system: #8a93a3; --sel: #eef2fd;
  --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f1218; --panel: #161a22; --fg: #e4e7ee; --muted: #8f98a8; --line: #262c38;
    --accent: #8aa6ff; --user: #4cc79a; --assistant: #8aa6ff; --tool: #e0a54a; --result: #c9b35a;
    --reasoning: #c39af0; --subagent: #f07aa6; --system: #6f7888; --sel: #1d2433;
    color-scheme: dark;
  }
}
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
body { background: var(--bg); color: var(--fg); font: 14px/1.45 -apple-system, "Segoe UI", Inter, system-ui, sans-serif; }
button, input { font: inherit; color: inherit; }
.hidden { display: none !important; }
#login { height: 100%; display: grid; place-items: center; padding: 16px; }
#login form { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 24px; width: min(360px, 100%); display: grid; gap: 12px; }
#login h1 { margin: 0; font-size: 18px; }
#login input { padding: 9px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); }
#login button, .btn { padding: 8px 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); cursor: pointer; }
#login button { background: var(--accent); color: #fff; border-color: var(--accent); }
#login .err { color: #c0392b; min-height: 1.2em; margin: 0; font-size: 13px; }
#app { height: 100%; display: grid; grid-template-rows: auto 1fr; }
header { display: flex; align-items: center; gap: 12px; padding: 10px 16px; border-bottom: 1px solid var(--line); background: var(--panel); }
header h1 { font-size: 15px; margin: 0; }
.live { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--user); }
.dot.off { background: #c0392b; }
header .spacer { flex: 1; }
main { display: grid; grid-template-columns: minmax(260px, 340px) 1fr; min-height: 0; }
#sessions { border-right: 1px solid var(--line); overflow: auto; background: var(--panel); }
.session { padding: 10px 14px; border-bottom: 1px solid var(--line); cursor: pointer; display: grid; gap: 4px; }
.session:hover { background: var(--sel); }
.session.sel { background: var(--sel); box-shadow: inset 3px 0 0 var(--accent); }
.session .top { display: flex; gap: 6px; align-items: center; font-size: 12px; color: var(--muted); }
.session .prompt { overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.agent { font-size: 11px; font-weight: 600; padding: 1px 6px; border-radius: 4px; background: var(--sel); color: var(--accent); text-transform: uppercase; letter-spacing: .03em; }
#detail { display: grid; grid-template-rows: auto 1fr; min-height: 0; min-width: 0; }
.bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 10px 16px; border-bottom: 1px solid var(--line); font-size: 13px; color: var(--muted); }
.bar code { font-family: var(--mono); font-size: 12px; color: var(--fg); }
.bar label { display: inline-flex; gap: 6px; align-items: center; color: var(--fg); cursor: pointer; }
#timeline { overflow: auto; padding: 8px 0 40px; }
.empty { color: var(--muted); padding: 40px 16px; text-align: center; }
.ev { display: grid; grid-template-columns: 72px 92px 78px 1fr; gap: 10px; padding: 5px 16px; align-items: start; cursor: pointer; border-left: 3px solid transparent; }
.ev:hover { background: var(--sel); }
.ev.sub { border-left-color: var(--subagent); background: color-mix(in srgb, var(--subagent) 5%, transparent); }
.ev .t { font-family: var(--mono); font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
.ev .lane { font-family: var(--mono); font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ev .role { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .03em; }
.ev .txt { min-width: 0; overflow-wrap: anywhere; }
.ev .meta { display: block; font-size: 11px; color: var(--muted); font-family: var(--mono); }
.r-user { color: var(--user); } .r-assistant { color: var(--assistant); } .r-tool { color: var(--tool); }
.r-result { color: var(--result); } .r-reasoning { color: var(--reasoning); } .r-subagent { color: var(--subagent); }
.r-system { color: var(--system); }
pre.raw { grid-column: 1 / -1; margin: 4px 0 8px; padding: 10px; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; font: 12px/1.4 var(--mono); overflow: auto; max-height: 420px; white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 760px) {
  main { grid-template-columns: 1fr; grid-template-rows: 38vh 1fr; }
  #sessions { border-right: 0; border-bottom: 1px solid var(--line); }
  .ev { grid-template-columns: 64px 1fr; }
  .ev .lane, .ev .role { display: none; }
}
</style>
</head>
<body>
<div id="login" class="hidden">
  <form id="login-form">
    <h1>thought traces</h1>
    <input id="password" type="password" autocomplete="current-password" placeholder="Master password" required>
    <button type="submit">Sign in</button>
    <p class="err" id="login-err"></p>
  </form>
</div>
<div id="app" class="hidden">
  <header>
    <h1>thought traces</h1>
    <span class="live"><span class="dot" id="dot"></span><span id="live-text">live · every 3 s</span></span>
    <span class="spacer"></span>
    <button class="btn" id="logout" type="button">Sign out</button>
  </header>
  <main>
    <nav id="sessions"></nav>
    <section id="detail">
      <div class="bar" id="bar"><span>Pick a session</span></div>
      <div id="timeline"><div class="empty">Sessions appear on the left as thought sends them.</div></div>
    </section>
  </main>
</div>
<script nonce="${nonce}">
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let selected = null, events = [], lastSeq = 0, onlyConversation = true, timer = null, loadingEvents = false;
  const open = new Set();

  async function api(path, opts) {
    const res = await fetch(path, Object.assign({ credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } }, opts));
    if (res.status === 401) { showLogin(); throw new Error('signed out'); }
    if (!res.ok) throw new Error(res.status + '');
    return res.status === 204 ? null : res.json();
  }

  function showLogin() { stop(); $('app').classList.add('hidden'); $('login').classList.remove('hidden'); $('password').focus(); }
  function showApp() { $('login').classList.add('hidden'); $('app').classList.remove('hidden'); start(); }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('login-err').textContent = '';
    const res = await fetch('/ui/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('password').value }) });
    if (res.status === 204) { $('password').value = ''; showApp(); return; }
    $('login-err').textContent = res.status === 429 ? 'Too many attempts: wait 15 minutes.' : 'Wrong password.';
  });
  $('logout').addEventListener('click', async () => { await fetch('/ui/logout', { method: 'POST', credentials: 'same-origin' }); showLogin(); });

  const time = (iso) => new Date(iso).toLocaleTimeString([], { hour12: false });
  const ago = (iso) => {
    if (!iso) return '';
    const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
    return s < 60 ? Math.round(s) + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : s < 86400 ? Math.round(s / 3600) + 'h ago' : new Date(iso).toLocaleDateString();
  };

  async function loadSessions() {
    const list = await api('/ui/api/sessions?limit=100');
    const nav = $('sessions');
    nav.replaceChildren();
    if (!list.length) nav.append(el('div', 'empty', 'No sessions yet.'));
    for (const s of list) {
      const item = el('div', 'session' + (selected && selected.id === s.id ? ' sel' : ''));
      const top = el('div', 'top');
      top.append(el('span', 'agent', s.agent), el('span', null, [s.host || '', ago(s.lastAt)].filter(Boolean).join(' · ')));
      item.append(top, el('div', 'prompt', s.firstPrompt || s.externalId));
      item.append(el('div', 'top', s.events + ' events' + (s.subagents ? ' · ' + s.subagents + ' subagent' + (s.subagents > 1 ? 's' : '') : '')));
      item.addEventListener('click', () => select(s));
      nav.append(item);
    }
  }

  function select(s) {
    selected = s; events = []; lastSeq = 0; open.clear();
    const bar = $('bar');
    bar.replaceChildren();
    const id = el('span'); id.append(el('span', 'agent', s.agent), document.createTextNode(' '), el('code', null, s.externalId));
    const toggle = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = onlyConversation;
    cb.addEventListener('change', () => { onlyConversation = cb.checked; render(); });
    toggle.append(cb, document.createTextNode('Conversation only'));
    bar.append(id, el('span', null, (s.host || '') + ' · started ' + new Date(s.startedAt).toLocaleString()), toggle);
    $('timeline').replaceChildren(el('div', 'empty', 'Loading…'));
    loadSessions().catch(() => {});
    loadEvents();
  }

  async function loadEvents() {
    if (!selected || loadingEvents) return;
    loadingEvents = true;
    try {
      let got;
      const before = lastSeq;
      do {
        got = await api('/ui/api/sessions/' + selected.id + '/events?after=' + lastSeq + '&limit=1000');
        if (got.length) { events.push(...got); lastSeq = got[got.length - 1].seq; }
      } while (got.length === 1000);
      if (lastSeq !== before || !$('timeline').querySelector('.ev')) render();
    } finally { loadingEvents = false; }
  }

  ${conversationEvents.toString()}

  function render() {
    const tl = $('timeline');
    const atBottom = tl.scrollHeight - tl.scrollTop - tl.clientHeight < 60;
    const shown = (onlyConversation ? conversationEvents(events) : events.slice())
      .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt) || a.seq - b.seq);
    tl.replaceChildren();
    if (!shown.length) { tl.append(el('div', 'empty', events.length ? 'Nothing in the conversation yet: untick "Conversation only" to see every event.' : 'No events yet.')); return; }
    for (const e of shown) {
      const key = e.installationId + ':' + e.seq;
      const row = el('div', 'ev' + (e.subagentId ? ' sub' : ''));
      const txt = el('div', 'txt', e.text || e.type);
      txt.append(el('span', 'meta', e.source + ' · ' + e.type + (e.callId ? ' · ' + e.callId : '') + ' · #' + e.seq));
      row.append(el('div', 't', time(e.capturedAt)), el('div', 'lane', e.subagentId ? 'sub ' + e.subagentId.slice(0, 8) : 'main'), el('div', 'role r-' + e.role, e.role), txt);
      row.addEventListener('click', () => toggleRaw(row, e, key));
      tl.append(row);
      if (open.has(key)) showRaw(row, e);
    }
    if (atBottom) tl.scrollTop = tl.scrollHeight;
  }

  async function showRaw(row, e) {
    const pre = el('pre', 'raw', 'Loading…');
    row.append(pre);
    try { pre.textContent = JSON.stringify(await api('/ui/api/events/' + e.installationId + '/' + e.seq), null, 2); }
    catch (err) { pre.textContent = 'Could not load this event (' + err.message + ').'; }
  }
  function toggleRaw(row, e, key) {
    const pre = row.querySelector('pre.raw');
    if (pre) { pre.remove(); open.delete(key); } else { open.add(key); showRaw(row, e); }
  }

  async function tick() {
    try { await loadSessions(); await loadEvents(); $('dot').classList.remove('off'); $('live-text').textContent = 'live · every 3 s'; }
    catch (err) { if (err.message !== 'signed out') { $('dot').classList.add('off'); $('live-text').textContent = 'offline, retrying'; } }
  }
  function start() { stop(); tick(); timer = setInterval(tick, 3000); }
  function stop() { if (timer) clearInterval(timer); timer = null; }

  api('/ui/api/sessions?limit=1').then(showApp, () => {});
})();
</script>
</body>
</html>`;
}
