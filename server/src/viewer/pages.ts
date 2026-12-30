// Small standalone pages next to the workspace: approving a `criteria login`
// (device), the organization's settings, and plain messages. Each is one HTML
// document with a nonce'd style and script; data is fetched from /ui/api and
// rendered as text only (textContent, never innerHTML). URLs are relative, so
// the pages work under a path prefix (the Criteria proxy serves /ui at /criteria/).

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

const STYLE = `
:root{color-scheme:light dark;--bg:#fafafa;--fg:#171717;--muted:#737373;--line:#e5e5e5;--card:#fff;--accent:#171717;--accent-fg:#fafafa;--bad:#b91c1c;--ok:#15803d}
@media(prefers-color-scheme:dark){:root{--bg:#0a0a0a;--fg:#fafafa;--muted:#a3a3a3;--line:#262626;--card:#141414;--accent:#fafafa;--accent-fg:#0a0a0a;--bad:#f87171;--ok:#4ade80}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:48px 20px 80px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:0 0 12px}
p{margin:0 0 12px}.muted{color:var(--muted)}.bad{color:var(--bad)}.ok{color:var(--ok)}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:20px;margin:16px 0}
label{display:block;font-weight:500;margin:10px 0 4px}
input,select{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:7px 10px;min-width:0}
input[type=text],input[type=password]{width:100%}
button,.button{font:inherit;cursor:pointer;border-radius:6px;padding:7px 14px;border:1px solid var(--line);background:var(--card);color:var(--fg);text-decoration:none;display:inline-block}
button.primary,.button.primary{background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}
button:disabled{opacity:.5;cursor:default}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.row>input[type=text]{flex:1;width:auto}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:8px 6px;border-top:1px solid var(--line);vertical-align:middle}th{font-weight:500;color:var(--muted);border-top:0}
code,pre{font:13px ui-monospace,SFMono-Regular,Menlo,monospace}
pre{background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:10px 12px;overflow-x:auto;white-space:pre-wrap;word-break:break-all}
.code{font:600 28px ui-monospace,monospace;letter-spacing:.1em}
header{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap}
`;

// Shared by both pages' scripts: an element builder and a JSON fetch.
const HELPERS = `
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, String(v));
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid instanceof Node ? kid : String(kid));
  return e;
};
const call = async (path, method = 'GET', body) => {
  const r = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) { const err = new Error((data && (Array.isArray(data.message) ? data.message.join(', ') : data.message)) || ('HTTP ' + r.status)); err.status = r.status; throw err; }
  return data;
};
const root = document.getElementById('root');
// Sections that don't apply are null: leave them out (replaceChildren would print "null").
const show = (...kids) => root.replaceChildren(...kids.filter((k) => k != null && k !== false));
const signInForm = async (title, after, next) => {
  const providers = await call('auth/providers').catch(() => ({ github: false, password: true }));
  const status = h('p', { class: 'bad', role: 'alert' });
  const secret = h('input', { type: 'password', id: 'secret', autocomplete: 'current-password', required: true });
  const form = h('form', { onsubmit: async (ev) => {
    ev.preventDefault(); status.textContent = '';
    try { await call('login', 'POST', { password: secret.value, rememberMe: true }); after(); }
    catch (e) { status.textContent = e.status === 429 ? 'Too many attempts. Try again in 15 minutes.' : 'Wrong password or token.'; }
  } },
    h('label', { for: 'secret' }, providers.password ? 'Personal token or master password' : 'Personal token'),
    secret, status, h('button', { class: 'primary', type: 'submit' }, 'Sign in'));
  show(h('h1', {}, title),
    providers.github ? h('section', {}, h('p', {}, 'Members of your GitHub organization can sign in with GitHub.'),
      h('a', { class: 'button primary', href: 'auth/github' + (next || '') }, 'Continue with GitHub')) : null,
    h('section', {}, form));
};
`;

function shell(nonce: string, title: string, script: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(title)} · Criteria</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body><main id="root"><p class="muted">Loading…</p></main>
<script nonce="${nonce}" type="module">${HELPERS}${script}</script>
</body>
</html>`;
}

export function messagePage(
  nonce: string,
  title: string,
  message: string,
): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · Criteria</title><style nonce="${nonce}">${STYLE}</style></head><body><main><h1>${esc(title)}</h1><section><p>${esc(message)}</p><p><a class="button" href="../../">Back to Criteria</a></p></section></main></body></html>`;
}

export function redirectPage(nonce: string, target: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${esc(target)}"><title>Signing in · Criteria</title><style nonce="${nonce}">${STYLE}</style></head><body><main><p class="muted">Signing in… <a href="${esc(target)}">continue</a></p></main></body></html>`;
}

// `criteria login` prints a code and opens /ui/device?code=…: the person signs
// in (if needed), checks the code and the machine's name, and approves.
export function devicePage(nonce: string): string {
  return shell(
    nonce,
    'Authorize a device',
    `
const params = new URLSearchParams(location.search);
const initial = (params.get('code') || '').toUpperCase();
const next = '?next=device' + (initial ? '&code=' + encodeURIComponent(initial) : '');

async function main() {
  let me;
  try { me = await call('api/me'); }
  catch (e) { if (e.status === 401) return signInForm('Sign in to authorize a device', main, next); throw e; }
  const code = h('input', { type: 'text', id: 'code', value: initial, autocomplete: 'off', spellcheck: 'false', placeholder: 'ABCD-EFGH' });
  const forLogin = h('input', { type: 'text', id: 'login', placeholder: 'GitHub login of the developer' });
  const status = h('p', { role: 'status' });
  const device = h('p', { class: 'muted' });
  const orgSelect = me.organizations.length > 1 ? h('select', { id: 'org', onchange: async (ev) => {
    await call('api/session/organization', 'POST', { organizationId: ev.target.value }); location.reload();
  } }, me.organizations.map((o) => h('option', { value: o.id, selected: o.id === me.organization.id }, o.name + ' (' + o.slug + ')'))) : null;
  const look = async () => {
    device.textContent = ''; status.textContent = '';
    if (!code.value.trim()) return;
    try { const d = await call('api/device/' + encodeURIComponent(code.value.trim())); device.textContent = 'Machine: ' + d.clientName; }
    catch { device.textContent = 'That code is unknown, used or expired.'; }
  };
  code.addEventListener('change', look);
  const decide = (approve) => async () => {
    status.className = ''; status.textContent = '…';
    try {
      const r = await call('api/device/decide', 'POST', { code: code.value.trim(), approve, login: me.user ? undefined : forLogin.value.trim() || undefined });
      status.className = approve ? 'ok' : 'muted';
      status.textContent = approve ? 'Approved. ' + r.clientName + ' now sends sessions to ' + me.organization.name + ' as ' + r.login + '. You can close this page.' : 'Denied.';
      buttons.remove();
    } catch (e) { status.className = 'bad'; status.textContent = e.message; }
  };
  const buttons = h('div', { class: 'row' },
    h('button', { class: 'primary', onclick: decide(true) }, 'Approve'),
    h('button', { onclick: decide(false) }, 'Deny'));
  show(
    h('header', {}, h('h1', {}, 'Authorize a device'), h('a', { href: './' }, 'Open Criteria')),
    h('p', { class: 'muted' }, 'A terminal ran ', h('code', {}, 'criteria login'), '. Approve it only if you started it and the code matches.'),
    h('section', {},
      h('p', {}, 'Signed in as ', h('strong', {}, me.user ? me.user.login : 'administrator (master password)'), ' in ', h('strong', {}, me.organization.name), '.'),
      orgSelect ? h('div', {}, h('label', { for: 'org' }, 'Organization'), orgSelect) : null,
      h('label', { for: 'code' }, 'Code shown in the terminal'), code, device,
      me.user ? null : h('div', {}, h('label', { for: 'login' }, 'This device belongs to'), forLogin),
      h('p', { class: 'muted' }, 'The device gets a personal token: its sessions are recorded under that user, in this organization.'),
      buttons, status));
  look();
}
main().catch((e) => show(h('h1', {}, 'Something failed'), h('p', { class: 'bad' }, e.message)));
`,
  );
}

// The organization's settings: connect a machine, personal tokens, and for
// owners and admins members, repositories and GitHub owners.
export function settingsPage(nonce: string): string {
  return shell(
    nonce,
    'Settings',
    `
const when = (v) => v ? new Date(v).toLocaleString() : '—';
const errorLine = () => h('p', { class: 'bad', role: 'alert' });
const fail = (line) => (e) => { line.textContent = e.message; };

async function main() {
  let me;
  try { me = await call('api/me'); }
  catch (e) { if (e.status === 401) return signInForm('Sign in to Criteria', main); throw e; }
  const org = await call('api/org');
  const manage = me.role === 'owner' || me.role === 'admin';
  const sections = [];

  const switcher = me.organizations.length > 1 ? h('select', { 'aria-label': 'Organization', onchange: async (ev) => {
    await call('api/session/organization', 'POST', { organizationId: ev.target.value }); location.reload();
  } }, me.organizations.map((o) => h('option', { value: o.id, selected: o.id === me.organization.id }, o.name))) : null;

  sections.push(h('section', {}, h('h2', {}, 'Connect a machine'),
    h('p', {}, 'Install the CLI, then sign in. A browser opens to approve the machine; it gets its own token.'),
    h('pre', {}, 'curl -fsSL https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.sh | sh\\ncriteria login --server ' + me.serverUrl),
    h('p', { class: 'muted' }, 'Or create a token below and run: criteria install --server ' + me.serverUrl + ' --token <token>')));

  // Tokens: yours, or everyone's for owners and admins.
  const tokenErr = errorLine();
  const created = h('div');
  const tokenName = h('input', { type: 'text', placeholder: 'Name, e.g. laptop or ci', 'aria-label': 'Token name' });
  const tokenFor = manage ? h('input', { type: 'text', placeholder: 'for login (optional)', 'aria-label': 'Token for login' }) : null;
  const tokenRows = (await call('api/org/tokens')).map((t) => h('tr', {},
    h('td', {}, t.name), h('td', {}, h('code', {}, t.prefix + '…')), h('td', {}, t.login),
    h('td', {}, when(t.lastUsedAt)),
    h('td', {}, t.revokedAt ? h('span', { class: 'muted' }, 'revoked') :
      h('button', { onclick: () => call('api/org/tokens/' + t.id, 'DELETE').then(() => location.reload(), fail(tokenErr)) }, 'Revoke'))));
  sections.push(h('section', {}, h('h2', {}, manage ? 'API tokens' : 'Your API tokens'),
    h('form', { class: 'row', onsubmit: async (ev) => {
      ev.preventDefault(); tokenErr.textContent = '';
      try {
        const r = await call('api/org/tokens', 'POST', { name: tokenName.value.trim() || 'token', login: tokenFor && tokenFor.value.trim() || undefined });
        created.replaceChildren(h('p', { class: 'ok' }, 'Copy it now: it is not shown again.'), h('pre', {}, r.token));
      } catch (e) { tokenErr.textContent = e.message; }
    } }, tokenName, tokenFor, h('button', { class: 'primary', type: 'submit' }, 'Create token')),
    created, tokenErr,
    tokenRows.length ? h('table', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Token'), h('th', {}, 'User'), h('th', {}, 'Last used'), h('th', {})), tokenRows) : h('p', { class: 'muted' }, 'No tokens yet.')));

  // Repositories.
  const repoErr = errorLine();
  const repoName = h('input', { type: 'text', placeholder: 'owner/name', 'aria-label': 'Repository' });
  sections.push(h('section', {}, h('h2', {}, 'Repositories'),
    h('p', { class: 'muted' }, 'A repository joins when a member records a session in it and its owner is listed below (or nothing is listed). One repository belongs to one organization.'),
    org.repositories.length ? h('table', {}, org.repositories.map((r) => h('tr', {}, h('td', {}, h('code', {}, r.fullName)), h('td', { class: 'muted' }, r.source),
      manage ? h('td', {}, h('button', { onclick: () => call('api/org/repositories?repo=' + encodeURIComponent(r.fullName), 'DELETE').then(() => location.reload(), fail(repoErr)) }, 'Remove')) : null))) : h('p', { class: 'muted' }, 'None yet.'),
    manage ? h('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); call('api/org/repositories', 'POST', { repo: repoName.value.trim() }).then(() => location.reload(), fail(repoErr)); } },
      repoName, h('button', { type: 'submit' }, 'Add repository')) : null, repoErr));

  if (manage) {
    const ownersErr = errorLine();
    const owners = h('input', { type: 'text', value: org.githubOwners.join(', '), placeholder: 'acme, acme-labs', 'aria-label': 'GitHub owners' });
    sections.push(h('section', {}, h('h2', {}, 'GitHub owners'),
      h('p', { class: 'muted' }, 'GitHub organizations (or users) whose repositories belong here. People in these GitHub organizations join this one when they sign in with GitHub.'),
      h('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); call('api/org/github-owners', 'PUT', { owners: owners.value.split(',').map((s) => s.trim()).filter(Boolean) }).then(() => location.reload(), fail(ownersErr)); } },
        owners, h('button', { type: 'submit' }, 'Save')), ownersErr));

    const memberErr = errorLine();
    const login = h('input', { type: 'text', placeholder: 'GitHub login', 'aria-label': 'Login' });
    const role = h('select', { 'aria-label': 'Role' }, ['member', 'admin', 'owner'].map((r) => h('option', { value: r }, r)));
    sections.push(h('section', {}, h('h2', {}, 'Members'),
      h('table', {}, org.members.map((m) => h('tr', {}, h('td', {}, m.login), h('td', { class: 'muted' }, m.name || ''),
        h('td', {}, h('select', { 'aria-label': 'Role of ' + m.login, onchange: (ev) => call('api/org/members/' + m.userId, 'PATCH', { role: ev.target.value }).then(() => location.reload(), fail(memberErr)) },
          ['member', 'admin', 'owner'].map((r) => h('option', { value: r, selected: r === m.role }, r)))),
        h('td', {}, h('button', { onclick: () => call('api/org/members/' + m.userId, 'DELETE').then(() => location.reload(), fail(memberErr)) }, 'Remove'))))),
      h('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); call('api/org/members', 'POST', { login: login.value.trim(), role: role.value }).then(() => location.reload(), fail(memberErr)); } },
        login, role, h('button', { type: 'submit' }, 'Add member')), memberErr));
  }

  if (me.superadmin) {
    const err = errorLine();
    const name = h('input', { type: 'text', placeholder: 'Acme', 'aria-label': 'Name' });
    const owners = h('input', { type: 'text', placeholder: 'GitHub owners: acme', 'aria-label': 'GitHub owners' });
    sections.push(h('section', {}, h('h2', {}, 'New organization'),
      h('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); call('api/organizations', 'POST', { name: name.value.trim(), githubOwners: owners.value.split(',').map((s) => s.trim()).filter(Boolean) }).then(() => location.reload(), fail(err)); } },
        name, owners, h('button', { type: 'submit' }, 'Create')), err));
  }

  show(
    h('header', {}, h('h1', {}, org.name), h('div', { class: 'row' }, switcher, h('a', { href: './' }, 'Open Criteria'),
      h('button', { onclick: () => call('logout', 'POST').then(() => location.reload()) }, 'Sign out'))),
    h('p', { class: 'muted' }, (me.user ? me.user.login : 'administrator') + ' · ' + me.role + ' · ' + org.slug),
    ...sections);
}
main().catch((e) => show(h('h1', {}, 'Something failed'), h('p', { class: 'bad' }, e.message)));
`,
  );
}
