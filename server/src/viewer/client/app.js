const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

const paths = {
  search: 'M20 20l-4.5-4.5 M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0',
  back: 'M19 12H5m6-6-6 6 6 6',
  next: 'm9 6 6 6-6 6',
  logout: 'M10 4H4v16h6m4-13 5 5-5 5m5-5H9',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hidden:
    'm3 3 18 18M9.5 5.5Q17 4 22 12l-2.5 3M5 7l-3 5q5 8 14 6M10 10q-2 5 4 4',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM5 20v-1q0-4 7-4t7 4v1',
  assistant:
    'M12 3v4m-9 5H1m20 0h2M8.5 12v2m7-2v2M6 7h12q3 0 3 3v7q0 3-3 3H6q-3 0-3-3v-7q0-3 3-3Z',
  tool: 'm4 6 6 6-6 6m9 0h7',
  event: 'M3 6h18M3 12h18M3 18h12',
  play: 'M6 3 20 12 6 21Z',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}

let timer, auth;
const usd = (v) => (v == null ? '–' : '$' + Number(v).toFixed(3));
const ui = { $, el, icon, api };
const player = createPlayer(ui, usd);
const traces = createTraces(ui, conversationEvents, searchSessions);
const features = createFeatures(ui, usd, player.open, (session) => {
  show('traces');
  traces.open(session);
});
async function api(path, { signal } = {}) {
  const res = await fetch('/ui/api/' + path, {
    signal: signal ? AbortSignal.any([auth.signal, signal]) : auth.signal,
  });
  if (res.status === 401) showLogin();
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

function reveal(visible) {
  $('password').type = visible ? 'text' : 'password';
  $('reveal').setAttribute(
    'aria-label',
    visible ? 'Hide password' : 'Show password',
  );
  $('reveal').replaceChildren(icon(visible ? 'hidden' : 'eye'));
}
$('reveal').onclick = () => reveal($('password').type === 'password');
$('logout').append(icon('logout'));
$('back').prepend(icon('back'));
document.querySelector('.search').prepend(icon('search'));

function showLogin() {
  auth.abort();
  clearInterval(timer);
  player.close();
  traces.clear();
  features.clear();
  $('app').hidden = true;
  $('login').hidden = false;
  document.title = 'Sign in to Thought';
  reveal(false);
  $('password').focus();
}

$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const button = e.currentTarget.querySelector('.primary');
  button.disabled = true;
  button.textContent = 'Signing in…';
  const error = $('login-err');
  error.textContent = '';
  try {
    const response = await fetch('/ui/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('password').value }),
    });
    if (response.ok) {
      $('password').value = '';
      start();
      return;
    }
    error.textContent =
      response.status === 429
        ? 'Too many attempts. Try again in 15 minutes.'
        : response.status === 401
          ? 'Incorrect password. Try again.'
          : 'Sign-in failed. Try again.';
    $('password').select();
  } catch {
    error.textContent = 'Connection failed. Try again.';
  } finally {
    button.disabled = false;
    button.textContent = 'Sign in';
  }
};
$('logout').onclick = async () => {
  try {
    const res = await fetch('/ui/logout', { method: 'POST' });
    if (!res.ok) throw new Error();
    showLogin();
  } catch {
    $('logout').querySelector('span').textContent = 'Retry sign out';
    $('logout').setAttribute('aria-label', 'Retry sign out');
  }
};

function show(next) {
  clearInterval(timer);
  const isTraces = next === 'traces';
  $('traces').hidden = $('live').hidden = !isTraces;
  $('features').hidden = isTraces;
  $('tab-' + next).setAttribute('aria-current', 'page');
  $('tab-' + (isTraces ? 'features' : 'traces')).removeAttribute(
    'aria-current',
  );
  document.title = (isTraces ? 'Traces' : 'Features') + ' · Thought';
  if (isTraces) {
    void traces.tick().then(() => {
      if (!auth.signal.aborted) $('app').hidden = false;
    });
    timer = setInterval(() => void traces.tick(), 3000);
  } else void features.load();
}
function start() {
  auth = new AbortController();
  $('login').hidden = true;
  show('traces');
}
$('tab-traces').onclick = () => show('traces');
$('tab-features').onclick = () => show('features');
start();
