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
#app > .hidden + main, #app > section#features { min-height: 0; }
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
nav.tabs { display: flex; gap: 4px; }
nav.tabs button { padding: 5px 12px; border: 1px solid transparent; border-radius: 6px; background: none; cursor: pointer; color: var(--muted); }
nav.tabs button.on { background: var(--sel); color: var(--accent); border-color: var(--line); font-weight: 600; }
#features { overflow: auto; padding: 16px 20px 60px; }
#features h2 { font-size: 15px; margin: 26px 0 4px; }
#features h2:first-of-type { margin-top: 8px; }
#features .sub { color: var(--muted); font-size: 13px; margin: 0 0 10px; }
#features select { padding: 5px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); }
table.grid { width: 100%; border-collapse: collapse; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; font-size: 13px; }
table.grid th, table.grid td { padding: 6px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
table.grid th { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); background: var(--bg); }
table.grid td.num { text-align: right; font-variant-numeric: tabular-nums; font-family: var(--mono); font-size: 12px; white-space: nowrap; }
table.grid tr.pr td { background: var(--bg); font-weight: 600; }
.wrap { overflow-x: auto; }
.pill { display: inline-block; font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: var(--sel); color: var(--muted); white-space: nowrap; }
.pill.merged, .pill.with, .pill.ok, .pill.injected { color: var(--user); background: color-mix(in srgb, var(--user) 12%, transparent); }
.pill.closed, .pill.fail { color: #c0392b; background: color-mix(in srgb, #c0392b 12%, transparent); }
.pill.abandoned, .pill.warn { color: var(--tool); background: color-mix(in srgb, var(--tool) 14%, transparent); }
.pill.repo { color: var(--accent); } .pill.intent { color: var(--reasoning); background: color-mix(in srgb, var(--reasoning) 12%, transparent); }
.link { color: var(--accent); cursor: pointer; text-decoration: underline; background: none; border: 0; padding: 0; font-size: 12px; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; display: grid; gap: 10px; align-content: start; }
.card h3 { margin: 0; font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
.insight { display: grid; gap: 4px; border-top: 1px solid var(--line); padding-top: 8px; }
.insight .k { font-size: 12px; color: var(--muted); }
.delta { font-weight: 700; }
.delta.good { color: var(--user); } .delta.bad { color: #c0392b; }
.runs { display: flex; flex-wrap: wrap; gap: 4px; }
#player { position: fixed; inset: 0; z-index: 10; background: #0b0d12; color: #d7dae0; display: grid; grid-template-rows: auto 1fr auto; font: 13px/1.45 var(--mono); }
#player .ctl { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 8px 12px; border-bottom: 1px solid #222734; font-family: -apple-system, "Segoe UI", Inter, system-ui, sans-serif; }
#player .ctl .ttl { font-weight: 600; margin-right: 6px; }
#player .ctl .pr { color: #8f98a8; font-size: 12px; flex: 1 1 260px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#player button, #player select { background: #161a22; color: #d7dae0; border: 1px solid #2b3240; border-radius: 5px; padding: 4px 9px; cursor: pointer; font: 12px -apple-system, system-ui, sans-serif; }
#player button.on { background: #2b3a66; border-color: #4a63b8; }
#player .panes { display: grid; grid-template-columns: 1fr 1fr; min-height: 0; }
#player .pane { display: grid; grid-template-rows: auto 1fr auto; min-height: 0; min-width: 0; border-right: 1px solid #222734; }
#player .pane:last-child { border-right: 0; }
#player .pane .head { padding: 4px 10px; background: #161a22; color: #8f98a8; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#player .pane .head b { color: #d7dae0; }
#player .pane.with .head b { color: #7ee2b8; }
#player .term { overflow: auto; padding: 8px 10px 20px; white-space: pre-wrap; overflow-wrap: anywhere; }
#player .status { display: flex; gap: 14px; flex-wrap: wrap; padding: 3px 10px; background: #1f6f43; color: #e9fff3; font-size: 12px; font-variant-numeric: tabular-nums; }
#player .pane:not(.with) .status { background: #3a3f4b; }
#player .ln { margin: 1px 0; }
#player .ln .ts { color: #59606e; margin-right: 8px; }
#player .k-prompt { color: #7ee2b8; font-weight: 600; }
#player .k-advice { color: #ffd479; background: rgba(255, 212, 121, .08); border-left: 3px solid #ffd479; padding: 4px 8px; margin: 4px 0; }
#player .k-tool { color: #7cc4ff; }
#player .k-result { color: #7b8394; }
#player .k-fail { color: #ff7b7b; }
#player .k-text { color: #e8e9ec; }
#player .sub { opacity: .75; }
#player .outcome { margin-top: 12px; border: 1px solid #2b3240; border-radius: 6px; padding: 8px 10px; display: grid; gap: 3px; background: #121620; }
#player .outcome .h { color: #8f98a8; text-transform: uppercase; font-size: 11px; letter-spacing: .05em; }
#player .good { color: #7ee2b8; } #player .bad { color: #ff7b7b; } #player .meh { color: #ffd479; }
#player .sum { display: flex; flex-wrap: wrap; gap: 18px; padding: 8px 12px; border-top: 1px solid #222734; font-size: 13px; min-height: 36px; align-items: center; }
#player .sum .lbl { color: #8f98a8; }
pre.raw { grid-column: 1 / -1; margin: 4px 0 8px; padding: 10px; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; font: 12px/1.4 var(--mono); overflow: auto; max-height: 420px; white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 760px) {
  main { grid-template-columns: 1fr; grid-template-rows: 38vh 1fr; }
  #player .panes { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; }
  #player .pane { border-right: 0; border-bottom: 1px solid #222734; }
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
    <h1>thought</h1>
    <nav class="tabs"><button type="button" id="tab-traces" class="on">Traces</button><button type="button" id="tab-features">Features</button></nav>
    <span class="live"><span class="dot" id="dot"></span><span id="live-text">live · every 3 s</span></span>
    <span class="spacer"></span>
    <button class="btn" id="logout" type="button">Sign out</button>
  </header>
  <section id="features" class="hidden"></section>
  <main id="traces">
    <nav id="sessions"></nav>
    <section id="detail">
      <div class="bar" id="bar"><span>Pick a session</span></div>
      <div id="timeline"><div class="empty">Sessions appear on the left as thought sends them.</div></div>
    </section>
  </main>
</div>
<section id="player" class="hidden" aria-label="Side-by-side replay"></section>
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

  // ---- Features: what thought learned, and whether it helps ----
  let view = 'traces', repo = null;
  function show(v) {
    view = v;
    $('tab-traces').classList.toggle('on', v === 'traces');
    $('tab-features').classList.toggle('on', v === 'features');
    $('traces').classList.toggle('hidden', v !== 'traces');
    $('features').classList.toggle('hidden', v !== 'features');
    if (v === 'features') loadFeatures().catch((err) => { if (err.message !== 'signed out') $('features').replaceChildren(el('div', 'empty', 'Could not load (' + err.message + ').')); });
  }
  $('tab-traces').addEventListener('click', () => show('traces'));
  $('tab-features').addEventListener('click', () => show('features'));

  const usd = (v) => v == null ? '–' : '$' + Number(v).toFixed(3);
  const kilo = (v) => v == null ? '–' : Math.round(v / 1000) + 'k';
  const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const pill = (text, cls) => el('span', 'pill ' + (cls || ''), text);
  const openTrace = (s) => { show('traces'); select(Object.assign({ host: null }, s)); };
  function cell(row, content, cls) { const td = el('td', cls || null); if (content instanceof Node) td.append(content); else td.textContent = content == null ? '' : String(content); row.append(td); return td; }
  function table(heads) { const t = el('table', 'grid'); const tr = el('tr'); for (const h of heads) tr.append(el('th', null, h)); const thead = el('thead'); thead.append(tr); t.append(thead, el('tbody')); return t; }
  function traceLinks(sessions) {
    const span = el('span');
    (sessions || []).forEach((s, i) => { const b = el('button', 'link', sessions.length > 1 ? 'trace ' + (i + 1) : 'trace'); b.type = 'button'; b.addEventListener('click', () => openTrace(s)); if (i) span.append(document.createTextNode(' ')); span.append(b); });
    return span;
  }

  async function loadFeatures() {
    const root = $('features');
    const repos = await api('/ui/api/repos');
    if (!repos.length) { root.replaceChildren(el('div', 'empty', 'No analysed repository yet: run POST /v1/analysis/sync first.')); return; }
    if (!repo || !repos.includes(repo)) repo = repos[0];
    const [features, insights, replays] = await Promise.all([
      api('/ui/api/features?repo=' + encodeURIComponent(repo)),
      api('/ui/api/insights?repo=' + encodeURIComponent(repo)),
      api('/ui/api/replays?repo=' + encodeURIComponent(repo)),
    ]);
    const pick = el('select');
    for (const r of repos) { const o = el('option', null, r); o.value = r; o.selected = r === repo; pick.append(o); }
    pick.addEventListener('change', () => { repo = pick.value; loadFeatures(); });
    const top = el('div', 'bar'); top.style.padding = '0 0 4px'; top.style.border = '0';
    top.append(el('span', null, 'Repository'), pick);
    root.replaceChildren(top, ...replaysSection(replays), ...insightsSection(insights), ...featuresSection(features));
  }

  function replaysSection(runs) {
    const out = [el('h2', null, 'With and without thought'), el('p', 'sub', 'The same task and prompt, from the same commit, run by the agent with the advice of thought and without it. Medians; a run that wrote no code is marked.')];
    if (!runs.length) { out.push(el('div', 'empty', 'No comparison uploaded yet (POST /v1/analysis/replays).')); return out; }
    const groups = new Map();
    for (const r of runs) { const k = r.experiment + '|' + r.task; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const t = table(['Experiment', 'Task', 'Without', 'With', 'Cost', 'Runs']);
    for (const rs of groups.values()) {
      const side = (s) => rs.filter((r) => r.side === s);
      const summary = (xs) => { const ok = xs.filter((r) => r.patchLines > 0); return { cost: median(ok.map((r) => r.costUsd)), turns: median(ok.map((r) => r.turns)), passed: xs.filter((r) => r.checkPassed && r.patchLines > 0).length, n: xs.length }; };
      const wo = summary(side('without')), wi = summary(side('with'));
      const tr = el('tr');
      cell(tr, rs[0].experiment + ' · ' + rs[0].model);
      const task = el('div'); task.append(el('div', null, '#' + rs[0].task), el('div', 'k', rs[0].prompt)); task.lastChild.style.color = 'var(--muted)'; task.lastChild.style.fontSize = '12px';
      if (side('without').some((r) => r.session) && side('with').some((r) => r.session)) {
        const play = el('button', 'btn', '▶ Side by side'); play.type = 'button'; play.style.marginTop = '6px'; play.style.fontSize = '12px';
        play.addEventListener('click', () => openPlayer(rs));
        task.append(play);
      }
      cell(tr, task);
      cell(tr, usd(wo.cost) + ' · ' + (wo.turns ?? '–') + ' turns · ' + wo.passed + '/' + wo.n + ' done', 'num');
      cell(tr, usd(wi.cost) + ' · ' + (wi.turns ?? '–') + ' turns · ' + wi.passed + '/' + wi.n + ' done', 'num');
      const d = wo.cost && wi.cost != null ? Math.round((wi.cost - wo.cost) / wo.cost * 100) : null;
      cell(tr, el('span', 'delta ' + (d == null ? '' : d < 0 ? 'good' : 'bad'), d == null ? '–' : (d > 0 ? '+' : '') + d + '%'), 'num');
      const chips = el('div', 'runs');
      for (const r of rs) {
        const label = (r.side === 'with' ? 'with' : 'w/o') + ' ' + r.run + ' ' + usd(r.costUsd) + (r.patchLines === 0 ? ' · no code' : r.checkPassed ? '' : ' · check failed');
        const b = el('button', 'pill ' + (r.patchLines === 0 ? 'warn' : !r.checkPassed ? 'fail' : r.side === 'with' ? 'with' : ''), label);
        b.type = 'button'; b.style.cursor = r.session ? 'pointer' : 'default'; b.style.border = '0';
        if (r.side === 'with' && r.advice) b.title = 'advice: ' + r.advice;
        if (r.session) b.addEventListener('click', () => openTrace(r.session));
        chips.append(b);
      }
      cell(tr, chips);
      t.tBodies[0].append(tr);
    }
    const w = el('div', 'wrap'); w.append(t); out.push(w);
    return out;
  }

  function insightsSection(insights) {
    const out = [el('h2', null, 'What thought learned'), el('p', 'sub', 'Per category: what is there when attempts are cheap and missing when they are expensive. repo = a fact the agent is told; intent = something to ask the developer.')];
    if (!insights.length) { out.push(el('div', 'empty', 'No insights yet (POST /v1/analysis/insights).')); return out; }
    const by = new Map();
    for (const i of insights) { if (!by.has(i.category)) by.set(i.category, []); by.get(i.category).push(i); }
    const cards = el('div', 'cards');
    for (const [cat, list] of by) {
      const card = el('div', 'card'); card.append(el('h3', null, cat + ' · ' + list.length));
      for (const i of list) {
        const box = el('div', 'insight');
        const head = el('div'); head.append(pill(i.kind, i.kind), document.createTextNode(' ' + i.text));
        box.append(head, el('div', 'k', 'When: ' + i.appliesWhen), el('div', 'k', 'Saves: ' + i.savings));
        const ev = el('div', 'runs');
        for (const e of (i.evidence || [])) { const p = pill(e.attempt); p.title = e.detail; ev.append(p); }
        box.append(ev);
        card.append(box);
      }
      cards.append(card);
    }
    out.push(cards);
    return out;
  }

  function featuresSection(attempts) {
    const out = [el('h2', null, 'Features and their attempts'), el('p', 'sub', 'Each pull request and every attempt at it (the sessions on one branch). Cost is what Claude reported.')];
    if (!attempts.length) { out.push(el('div', 'empty', 'No attempts yet.')); return out; }
    const t = table(['Attempt', 'Outcome', 'Category', 'Cost', 'Tokens', 'Tools (failed)', 'Prompts', '']);
    let last;
    for (const a of attempts) {
      const key = a.pr ? a.pr.number : 'none';
      if (key !== last) {
        last = key;
        const tr = el('tr', 'pr');
        const td = el('td', null, a.pr ? 'PR #' + a.pr.number + ' · ' + (a.pr.title || '') : 'No pull request');
        td.colSpan = 8; tr.append(td); t.tBodies[0].append(tr);
      }
      const m = a.metrics || {};
      const tr = el('tr');
      const name = el('div'); name.append(el('div', null, a.branch)); if (a.intent) { const i = el('div', null, a.intent); i.style.color = 'var(--muted)'; i.style.fontSize = '12px'; name.append(i); }
      cell(tr, name);
      cell(tr, pill(a.outcome.replace('_', ' '), a.outcome));
      cell(tr, a.category || '–');
      cell(tr, usd(m.costUsd), 'num');
      cell(tr, kilo(m.tokens && m.tokens.total), 'num');
      cell(tr, m.toolCalls == null ? '–' : m.toolCalls + ' (' + m.failedToolCalls + ')', 'num');
      cell(tr, m.prompts ?? '–', 'num');
      cell(tr, traceLinks(a.sessions));
      t.tBodies[0].append(tr);
    }
    const w = el('div', 'wrap'); w.append(t); out.push(w);
    return out;
  }

  // ---- The side-by-side player: two sessions replayed on one clock ----
  let raf = null;
  const mmss = (ms) => { const s = Math.floor(ms / 1000); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  const pct = (a, b) => a == null || b == null || !a ? null : Math.round((b - a) / a * 100);
  function closePlayer() { if (raf) cancelAnimationFrame(raf); raf = null; $('player').classList.add('hidden'); $('player').replaceChildren(); }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('player').classList.contains('hidden')) closePlayer(); });

  function openPlayer(rs) {
    const runs = { without: rs.filter((r) => r.side === 'without' && r.session), with: rs.filter((r) => r.side === 'with' && r.session) };
    const root = $('player');
    root.classList.remove('hidden');
    const ctl = el('div', 'ctl');
    ctl.append(el('span', 'ttl', '#' + rs[0].task), el('span', 'pr', rs[0].prompt));
    const picks = {};
    for (const side of ['without', 'with']) {
      const s = el('select'); s.title = side === 'with' ? 'Run with thought' : 'Run without thought';
      for (const r of runs[side]) { const o = el('option', null, (side === 'with' ? 'with ' : 'w/o ') + r.run); o.value = String(r.run); s.append(o); }
      s.addEventListener('change', load);
      picks[side] = s; ctl.append(s);
    }
    let speed = 1, playing = true, now = 0, last = null, panes = [];
    const speedBtns = [1, 4, 16].map((x) => { const b = el('button', x === 1 ? 'on' : '', x + '×'); b.type = 'button'; b.addEventListener('click', () => { speed = x; speedBtns.forEach((y) => y.classList.toggle('on', y === b)); }); return b; });
    const pause = el('button', null, 'Pause'); pause.type = 'button';
    pause.addEventListener('click', () => { playing = !playing; pause.textContent = playing ? 'Pause' : 'Play'; last = null; });
    const again = el('button', null, 'Restart'); again.type = 'button'; again.addEventListener('click', () => { now = 0; panes.forEach(reset); playing = true; pause.textContent = 'Pause'; });
    const close = el('button', null, 'Close ✕'); close.type = 'button'; close.addEventListener('click', closePlayer);
    ctl.append(...speedBtns, pause, again, close);
    const grid = el('div', 'panes');
    const sum = el('div', 'sum', 'Loading the two sessions…');
    root.replaceChildren(ctl, grid, sum);

    function reset(p) { p.shown = 0; p.term.replaceChildren(); p.done = false; }
    async function load() {
      if (raf) cancelAnimationFrame(raf);
      grid.replaceChildren(); sum.textContent = 'Loading the two sessions…';
      const chosen = ['without', 'with'].map((side) => runs[side].find((r) => String(r.run) === picks[side].value) || runs[side][0]);
      let data;
      try { data = await Promise.all(chosen.map((r) => api('/ui/api/sessions/' + r.session.id + '/playback'))); }
      catch (err) { sum.textContent = 'Could not load a session (' + err.message + ').'; return; }
      panes = chosen.map((r, i) => {
        const pb = data[i];
        const pane = el('div', 'pane ' + r.side);
        const head = el('div', 'head');
        head.append(el('b', null, r.side === 'with' ? 'with thought' : 'without thought'), document.createTextNode(' · run ' + r.run + ' · ' + r.model));
        const term = el('div', 'term'), status = el('div', 'status');
        pane.append(head, term, status); grid.append(pane);
        const cost = pb.costUsd ?? r.costUsd;
        return { r, pb, term, status, cost, shown: 0, done: false };
      });
      now = 0; last = null; playing = true; pause.textContent = 'Pause';
      raf = requestAnimationFrame(frame);
    }

    function line(p, l) {
      const kind = l.kind === 'result' && l.ok === false ? 'fail' : l.kind;
      const d = el('div', 'ln k-' + kind + (l.subagent ? ' sub' : ''));
      d.append(el('span', 'ts', mmss(l.t)));
      const mark = { prompt: '❯ ', advice: '', tool: '● ', result: '  ⎿ ', fail: '  ✗ ', text: '' }[kind];
      d.append(document.createTextNode((l.subagent ? '↳ ' : '') + mark + l.text));
      return d;
    }

    function outcome(p) {
      const r = p.r, ev = r.evaluation || {};
      const box = el('div', 'outcome');
      box.append(el('div', 'h', 'Outcome'));
      const row = (label, text, cls) => { const d = el('div'); d.append(document.createTextNode(label + ' '), el('span', cls, text)); box.append(d); };
      row('make check', r.checkPassed ? '✓ passed' : '✗ failed', r.checkPassed ? 'good' : 'bad');
      if (ev.hiddenTotal) row('hidden acceptance tests', ev.hiddenPassed + '/' + ev.hiddenTotal, ev.hiddenPassed === ev.hiddenTotal ? 'good' : 'meh');
      if (ev.testsRun != null) row('its tests run in make check', ev.testsRun ? '✓ yes' : '✗ no (written where make check never looks)', ev.testsRun ? 'good' : 'bad');
      if (ev.judge) row('blind judge', ev.judge === 'win' ? '✓ preferred' : ev.judge === 'loss' ? '✗ not preferred' : '= tie', ev.judge === 'win' ? 'good' : ev.judge === 'loss' ? 'bad' : 'meh');
      if (ev.judgeReason) { const q = el('div', 'k-result', '“' + ev.judgeReason + '”'); box.append(q); }
      row('patch', r.patchLines + ' lines' + (ev.files ? ' · ' + ev.files.join(', ') : ''), '');
      row('cost · time · turns', usd(p.cost) + ' · ' + mmss(p.pb.durationMs) + ' · ' + (r.turns ?? '–'), '');
      return box;
    }

    function frame(ts) {
      if (last != null && playing) now += (ts - last) * speed;
      last = ts;
      for (const p of panes) {
        const lines = p.pb.lines;
        let added = false;
        while (p.shown < lines.length && lines[p.shown].t <= now) { p.term.append(line(p, lines[p.shown])); p.shown++; added = true; }
        const t = Math.min(now, p.pb.durationMs);
        const tok = p.shown ? lines[p.shown - 1].tokens : 0;
        const est = p.cost != null && p.pb.tokens ? p.cost * tok / p.pb.tokens : null;
        if (!p.done && now >= p.pb.durationMs) { p.done = true; p.term.append(outcome(p)); added = true; }
        const tools = lines.slice(0, p.shown).filter((l) => l.kind === 'tool').length;
        p.status.replaceChildren(el('span', null, '⏱ ' + mmss(t)), el('span', null, tools + ' tool calls'), el('span', null, (p.done ? '' : '≈ ') + usd(p.done ? p.cost : est)), el('span', null, p.done ? '✓ done' : '● running'));
        if (added) p.term.scrollTop = p.term.scrollHeight;
      }
      const [a, b] = panes;
      if (a && b) {
        sum.replaceChildren();
        const item = (label, x, y, fmt) => { const d = pct(x, y); const s = el('span'); s.append(el('span', 'lbl', label + ' '), document.createTextNode(fmt(x) + ' → ' + fmt(y) + ' '), el('b', d == null ? '' : d <= 0 ? 'good' : 'bad', d == null ? '' : (d > 0 ? '+' : '') + d + '%')); return s; };
        if (a.done && b.done) {
          const ta = a.pb.lines.filter((l) => l.kind === 'tool').length, tb = b.pb.lines.filter((l) => l.kind === 'tool').length;
          sum.append(el('span', 'lbl', 'without → with thought:'), item('cost', a.cost, b.cost, usd), item('time', a.pb.durationMs, b.pb.durationMs, mmss), item('tool calls', ta, tb, String));
        } else sum.append(el('span', 'lbl', 'Replaying at ' + speed + '× · ' + mmss(now)));
      }
      if (!(panes.every((p) => p.done) && now > Math.max(...panes.map((p) => p.pb.durationMs)) + 500)) raf = requestAnimationFrame(frame);
      else raf = requestAnimationFrame(idle);
    }
    // Finished: wait for Restart (which sets now back to 0) without busy work.
    function idle(ts) { last = ts; if (now === 0) raf = requestAnimationFrame(frame); else raf = requestAnimationFrame(idle); }
    load();
  }

  async function tick() {
    if (view !== 'traces') return;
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
