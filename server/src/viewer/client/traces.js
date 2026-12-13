export const traceModes = new Map([
  ['turns', 'Turns'],
  ['conversation', 'Conversation'],
  ['events', 'All events'],
]);

export function createTraces(
  {
    $,
    el,
    icon,
    api,
    context,
    runUrl,
    turns,
    traceTurns,
    augmentation,
    update,
  },
  conversationEvents,
  searchSessions,
) {
  let sessions = [],
    active,
    polling,
    timer,
    mode;
  const mobile = matchMedia('(max-width: 760px)');
  const agentName = (s) =>
    ({ claude: 'Claude Code', codex: 'Codex' })[s.agent] || s.agent;
  const count = (n, label) =>
    n.toLocaleString() + ' ' + label + (n === 1 ? '' : 's');
  const time = (iso) => new Date(iso).toLocaleTimeString([], { hour12: false });
  function ago(iso) {
    if (!iso) return '';
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return 'Now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return new Date(iso).toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
    });
  }

  function clearTraces() {
    clearInterval(timer);
    polling?.abort();
    polling = undefined;
    active?.request.abort();
    active = null;
    sessions = [];
    $('traces').classList.remove('reading');
    $('filter').value = '';
    $('live').textContent = 'Connecting';
    $('live').classList.remove('online');
    for (const id of ['bar', 'timeline', 'sessions', 'total'])
      $(id).replaceChildren();
  }

  function listSessions() {
    const nav = $('sessions');
    const query = $('filter').value.trim();
    const matches = searchSessions(sessions, query);
    $('total').textContent = matches.length;
    if (!matches.length) {
      nav.replaceChildren(
        el('p', 'empty', query ? 'No matching sessions.' : 'No sessions yet.'),
      );
      return;
    }
    // Keep button identity, focus and scroll position across live updates.
    const items = new Map(
      [...nav.children].map((node) => [node.dataset.id, node]),
    );
    for (const [index, s] of matches.entries()) {
      const item = items.get(s.id) ?? el('a', 'session');
      items.delete(s.id);
      item.dataset.id = s.id;
      item.title = [
        s.externalId,
        count(s.events, 'event'),
        s.subagents && count(s.subagents, 'subagent'),
      ]
        .filter(Boolean)
        .join(' · ');
      const top = el('span', 'session-top');
      top.append(
        el('strong', '', agentName(s)),
        el('span', 'host', s.host),
        el('time', '', ago(s.lastAt)),
      );
      item.replaceChildren(
        top,
        el('span', 'session-prompt', s.firstPrompt || s.externalId),
      );
      if (s.injected) item.append(el('span', 'injection', 'Prompt augmented'));
      if (active?.session.id === s.id)
        item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
      item.href = runUrl(s, mode);
      if (nav.children[index] !== item)
        nav.insertBefore(item, nav.children[index] || null);
    }
    for (const item of items.values()) item.remove();
  }
  function loadSession(s) {
    active?.request.abort();
    active = {
      request: new AbortController(),
      session: s,
      events: [],
      after: 0,
      rows: new Map(),
    };
    $('timeline').replaceChildren(el('p', 'empty', 'Loading events…'));
    sessionHeader();
    listSessions();
    void loadEvents(active);
  }
  function select(s) {
    if (active?.session.id !== s.id) loadSession(s);
    $('traces').classList.add('reading');
    if (mobile.matches) $('back').focus();
  }
  function metadata(s) {
    return [
      s.host,
      new Date(s.startedAt).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }),
      s.events != null && count(s.events, 'event'),
      s.subagents && count(s.subagents, 'subagent'),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  function sessionHeader() {
    const s = active.session;
    const info = el('div', 'session-info');
    const heading = el('h2', '', agentName(s));
    const showId = el(
      'button',
      'picker-trigger',
      s.externalId.slice(0, 8),
      icon('picker'),
    );
    showId.setAttribute('aria-label', 'Show session ID');
    const sessionId = el(
      'div',
      'picker-menu',
      el('p', '', 'Session ID'),
      el('code', '', s.externalId),
    );
    sessionId.popover = 'auto';
    showId.popoverTargetElement = sessionId;
    const id = el('div', 'picker session-id', showId, sessionId);
    const title = el('div', 'title');
    title.append(heading, id);
    info.append(title, el('p', 'caption', metadata(s)));
    info.append(context(s.id));
    const modes = el('div', 'segmented');
    for (const [key, label] of traceModes) {
      const tab = el('a', mode === key ? 'selected' : '', label);
      tab.href = runUrl(s, key);
      if (mode === key) tab.setAttribute('aria-current', 'page');
      modes.append(tab);
    }
    $('bar').replaceChildren(info, modes);
  }

  async function loadEvents(state) {
    if (!state || state.loading) return;
    state.loading = true;
    try {
      const events = [];
      let after = state.after,
        got;
      do {
        got = await api(
          'sessions/' +
            state.session.id +
            '/events?after=' +
            after +
            '&limit=1000',
          { signal: state.request.signal },
        );
        if (state !== active) return;
        if (got.length) after = got.at(-1).seq;
        events.push(...got);
      } while (got.length === 1000);
      if (events.length || !state.ready) {
        state.events.push(...events);
        state.after = after;
        renderEvents(state, !state.ready);
        state.ready = true;
      }
      state.failed = false;
    } catch {
      state.failed = true;
      if (state === active && !state.ready)
        $('timeline').replaceChildren(
          el('p', 'empty', 'Could not load events. Retrying…'),
        );
    } finally {
      state.loading = false;
    }
  }

  function eventRow(e) {
    const row = el('article', 'ev ' + e.role);
    const badge = el('span', 'badge');
    badge.append(
      icon(['user', 'assistant', 'tool'].includes(e.role) ? e.role : 'event'),
    );
    const body = el('div', 'message');
    const line = el('div', 'byline');
    const role =
      e.role === 'advice'
        ? 'Criteria'
        : e.role[0].toUpperCase() + e.role.slice(1);
    line.append(el('strong', '', role), el('time', '', time(e.capturedAt)));
    if (e.subagentId)
      line.append(el('span', 'pill', 'Subagent ' + e.subagentId.slice(0, 8)));
    const toggle = el('button', 'raw-toggle', 'JSON');
    toggle.setAttribute('aria-label', 'Raw JSON for event ' + e.seq);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.append(icon('next'));
    line.append(toggle);
    const details = el('div', 'raw');
    details.hidden = true;
    toggle.onclick = async () => {
      details.hidden = !details.hidden;
      toggle.setAttribute('aria-expanded', !details.hidden);
      if (details.hidden || details.childElementCount) return;
      const pre = el('pre', '', 'Loading…');
      details.append(
        el(
          'div',
          'caption',
          [e.source, e.type, e.callId, '#' + e.seq].filter(Boolean).join(' · '),
        ),
        pre,
      );
      try {
        pre.textContent = JSON.stringify(
          await api('events/' + e.installationId + '/' + e.seq),
          null,
          2,
        );
      } catch {
        details.textContent = 'Could not load this event. Reopen to retry.';
      }
    };
    body.append(
      line,
      e.role === 'advice'
        ? augmentation(e.text, !!e.subagentId)
        : el('p', 'txt', e.text || e.type),
    );
    if (e.advice) body.append(augmentation(e.advice));
    body.append(details);
    row.append(badge, body);
    return row;
  }

  function renderEvents(state, reset) {
    const tl = $('timeline');
    const follow =
      !reset && tl.scrollHeight - tl.scrollTop - tl.clientHeight < 60;
    const messages = conversationEvents(state.events);
    const grouped = traceTurns(state.events, messages);
    if (mode === 'turns') {
      if (reset || !state.thread) {
        state.thread = turns();
        tl.replaceChildren(state.thread.element);
      }
      state.thread.update(grouped);
      if (reset) tl.scrollTop = 0;
      else if (follow) tl.scrollTop = tl.scrollHeight;
      return;
    }
    state.thread = null;
    const shown = (
      mode === 'conversation' ? messages : state.events.slice()
    ).sort((a, b) => a.capturedAt.localeCompare(b.capturedAt) || a.seq - b.seq);
    if (!shown.length) {
      tl.replaceChildren(
        el(
          'p',
          'empty',
          state.events.length
            ? 'No messages yet. Select All events to see session activity.'
            : 'No events yet.',
        ),
      );
      return;
    }
    if (reset || !tl.querySelector('.ev')) tl.replaceChildren();
    for (const [index, e] of shown.entries()) {
      if (!state.rows.has(e)) state.rows.set(e, eventRow(e));
      const row = state.rows.get(e);
      if (tl.children[index] !== row)
        tl.insertBefore(row, tl.children[index] || null);
    }
    // The transcript can arrive on a later poll. Keep the raw hook row and
    // show its logged context only until that turn has the actual attachment.
    for (const { prompt, steps } of grouped) {
      if (!prompt?.advice) continue;
      const panel = state.rows.get(prompt)?.querySelector('.augmentation');
      if (panel)
        panel.hidden = steps.some((e) => e.role === 'advice' && !e.subagentId);
    }
    if (reset) tl.scrollTop = 0;
    else if (follow) tl.scrollTop = tl.scrollHeight;
  }

  async function tick() {
    if (polling) return;
    const request = new AbortController();
    polling = request;
    const live = $('live');
    try {
      const recent = await api('sessions?limit=200', {
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      sessions = recent;
      update(sessions);
      listSessions();
      const latest = active && sessions.find((s) => s.id === active.session.id);
      // The first prompt can reach the viewer before the advice request finishes.
      // Refresh that prompt even if no further events have arrived.
      if (latest && latest.injected !== active.session.injected)
        loadSession(latest);
      else if (latest && latest.events !== active.session.events) {
        active.session = latest;
        $('bar').querySelector('.caption').textContent = metadata(latest);
      }
      if (!active && sessions.length && !mobile.matches) select(sessions[0]);
      if (!active)
        $('timeline').replaceChildren(
          el('p', 'empty', 'New sessions will appear here.'),
        );
      await loadEvents(active);
      if (request.signal.aborted) return;
      if (active?.failed) throw new Error();
      live.textContent = 'Live';
    } catch {
      if (request.signal.aborted) return;
      live.textContent = 'Retrying';
      if (!sessions.length)
        $('sessions').replaceChildren(
          el('p', 'empty', 'Could not load sessions. Retrying…'),
        );
    } finally {
      live.classList.toggle('online', live.textContent === 'Live');
      if (polling === request) polling = undefined;
    }
  }

  const toggle = $('toggle-sessions');
  toggle.onclick = () => {
    const hidden = $('traces').classList.toggle('sessions-hidden');
    toggle.setAttribute('aria-expanded', String(!hidden));
    toggle.title = hidden ? 'Show sessions' : 'Hide sessions';
    toggle.setAttribute('aria-label', toggle.title);
  };
  $('filter').oninput = listSessions;
  return {
    clear: clearTraces,
    show(recent, session, section) {
      sessions = recent;
      mode = section;
      listSessions();
      if (session || (!mobile.matches && sessions.length)) {
        const chosen = session ?? sessions[0];
        if (active?.session.id === chosen.id) {
          sessionHeader();
          renderEvents(active, true);
        }
        select(chosen);
      } else if (mobile.matches) {
        $('traces').classList.remove('reading');
        ($('sessions').querySelector('[aria-current]') || $('filter')).focus();
      } else if (!sessions.length)
        $('timeline').replaceChildren(
          el('p', 'empty', 'New sessions will appear here.'),
        );
      clearInterval(timer);
      timer = setInterval(tick, 3000);
      $('live').textContent = 'Live';
      $('live').classList.add('online');
    },
  };
}
