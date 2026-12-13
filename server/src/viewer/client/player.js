export function createPlayer({ $, el, api, icon, picker, augmentation }, usd) {
  // ---- The side-by-side player: two sessions replayed on one clock ----
  let raf = null,
    playbackRequest;
  const mmss = (ms) => {
    const s = Math.floor(ms / 1000);
    return (
      String(Math.floor(s / 60)).padStart(2, '0') +
      ':' +
      String(s % 60).padStart(2, '0')
    );
  };
  const pct = (a, b) =>
    a == null || b == null || !a ? null : Math.round(((b - a) / a) * 100);
  function closePlayer() {
    playbackRequest?.abort();
    cancelAnimationFrame(raf);
    $('player').onkeydown = null;
    $('player').close();
    $('player').replaceChildren();
  }

  function openPlayer(rs) {
    const runs = {
      without: rs.filter((r) => r.side === 'without' && r.session),
      with: rs.filter((r) => r.side === 'with' && r.session),
    };
    const root = $('player');
    root.oncancel = closePlayer;
    const close = el('button', 'close-player', icon('close'));
    close.setAttribute('aria-label', 'Close replay');
    close.onclick = closePlayer;
    const title = el('span', 'replay-title', rs[0].prompt);
    title.title = rs[0].prompt;
    const ctl = el(
      'div',
      'ctl',
      el('span', 'ttl', 'Task ' + rs[0].task),
      title,
      close,
    );
    const grid = el('div', 'panes');
    const picks = {};
    const terms = {};
    const sides = ['without', 'with'];
    for (const side of sides) {
      const name = side === 'with' ? 'With Criteria' : 'Without Criteria';
      const select = picker(
        name + ' · Run',
        runs[side].map((run, i) => ({
          value: String(i),
          label: 'Run ' + run.run,
        })),
        '0',
        load,
      );
      picks[side] = select;
      const term = el('div', 'term');
      term.tabIndex = 0;
      term.setAttribute('aria-label', name + ' transcript');
      term.setAttribute('role', 'region');
      const status = el('div', 'status');
      const model = el('span', 'secondary');
      const head = el('div', 'head', el('strong', '', name), model, select);
      terms[side] = { term, status, model };
      grid.append(el('div', 'pane', head, term, status));
    }

    let speed = 1,
      playing = false,
      now = 0,
      duration = 0,
      last = null,
      panes = [];
    const speeds = el('div', 'speeds');
    for (const x of [1, 4, 16]) {
      const button = el('button', '', x + '×');
      button.setAttribute('aria-pressed', x === 1);
      button.onclick = () => {
        speed = x;
        for (const node of speeds.children)
          node.setAttribute('aria-pressed', node === button);
      };
      speeds.append(button);
    }
    const pause = el('button', 'pause');
    const again = el('button', 'restart', icon('restart'));
    again.title = 'Restart';
    again.setAttribute('aria-label', 'Restart');
    const seek = el('input', 'seek');
    seek.type = 'range';
    seek.min = '0';
    seek.step = '1';
    seek.setAttribute('aria-label', 'Replay position');
    const elapsed = el('span', 'clock');
    const sum = el('div', 'sum');
    const controls = el(
      'div',
      'player-controls',
      pause,
      again,
      seek,
      elapsed,
      speeds,
    );
    root.replaceChildren(ctl, grid, el('div', 'player-footer', sum, controls));
    root.showModal();

    function setPlaying(value) {
      cancelAnimationFrame(raf);
      playing = value;
      last = null;
      const label = playing
        ? 'Pause'
        : now >= duration && duration > 0
          ? 'Replay'
          : 'Play';
      pause.replaceChildren(icon(playing ? 'pause' : 'play'), label);
      if (playing) raf = requestAnimationFrame(frame);
    }

    function jump(time, resume) {
      if (time < now) {
        for (const p of panes) {
          p.shown = p.tools = 0;
          p.term.replaceChildren();
          p.done = false;
        }
      }
      now = time;
      setPlaying(resume);
      paint(true);
    }
    pause.onclick = () => jump(now >= duration ? 0 : now, !playing);
    again.onclick = () => jump(0, true);
    seek.onkeydown = (event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        jump(
          Math.max(
            0,
            Math.min(
              duration,
              now + (event.key === 'ArrowLeft' ? -1000 : 1000),
            ),
          ),
          false,
        );
      }
    };
    seek.oninput = () => jump(seek.valueAsNumber, false);
    root.onkeydown = (event) => {
      if (
        event.code === 'Space' &&
        !event.repeat &&
        !event.target.closest('button,summary')
      ) {
        event.preventDefault();
        pause.click();
      }
    };

    async function load() {
      playbackRequest?.abort();
      const { signal } = (playbackRequest = new AbortController());
      duration = now = 0;
      setPlaying(false);
      pause.disabled = again.disabled = seek.disabled = true;
      seek.value = '0';
      elapsed.textContent = '';
      sum.textContent = 'Loading recordings…';
      const chosen = sides.map(
        (side) => runs[side][Number(picks[side].dataset.value)],
      );
      for (const r of chosen) {
        const { term, status, model } = terms[r.side];
        term.replaceChildren();
        status.replaceChildren();
        model.textContent = r.model;
      }
      let data;
      try {
        data = await Promise.all(
          chosen.map((r) =>
            api('sessions/' + r.session.id + '/playback', { signal }),
          ),
        );
      } catch {
        if (signal.aborted) return;
        const retry = el('button', '', 'Try again');
        retry.onclick = load;
        sum.replaceChildren('Could not load both recordings.', retry);
        return;
      }
      if (signal.aborted) return;
      panes = chosen.map((r, i) => ({
        ...terms[r.side],
        r,
        pb: data[i],
        cost: data[i].costUsd ?? r.costUsd,
        shown: 0,
        tools: 0,
        second: -1,
        done: false,
      }));
      duration = Math.max(...data.map((pb) => pb.durationMs));
      seek.max = String(duration);
      pause.disabled = again.disabled = seek.disabled = !duration;
      jump(0, duration > 0);
    }

    function line(l) {
      const kind = l.kind === 'result' && l.ok === false ? 'fail' : l.kind;
      const d = el('div', 'ln k-' + kind + (l.subagent ? ' sub' : ''));
      d.append(el('span', 'ts', mmss(l.t)));
      if (kind === 'advice') {
        d.append(augmentation(l.text, l.subagent));
        return d;
      }
      const mark = {
        prompt: '❯ ',
        tool: '● ',
        result: '  ⎿ ',
        fail: '  ✗ ',
        text: '',
      }[kind];
      d.append(
        document.createTextNode((l.subagent ? '↳ ' : '') + mark + l.text),
      );
      return d;
    }

    function outcome(p) {
      const r = p.r,
        ev = r.evaluation || {};
      const box = el('div', 'outcome');
      box.append(el('div', 'h', 'Outcome'));
      const row = (label, text, cls) => {
        const d = el('div');
        d.append(document.createTextNode(label + ' '), el('span', cls, text));
        box.append(d);
      };
      row(
        'make check',
        r.checkPassed ? 'Passed' : 'Failed',
        r.checkPassed ? 'good' : 'bad',
      );
      if (ev.hiddenTotal)
        row(
          'Hidden tests',
          ev.hiddenPassed + '/' + ev.hiddenTotal,
          ev.hiddenPassed === ev.hiddenTotal ? 'good' : 'meh',
        );
      if (ev.testsRun != null)
        row(
          'Tests included in make check',
          ev.testsRun ? '✓ yes' : '✗ no',
          ev.testsRun ? 'good' : 'bad',
        );
      if (ev.judge)
        row(
          'Blind judge',
          ev.judge === 'win'
            ? '✓ preferred'
            : ev.judge === 'loss'
              ? '✗ not preferred'
              : '= tie',
          ev.judge === 'win' ? 'good' : ev.judge === 'loss' ? 'bad' : 'meh',
        );
      if (ev.judgeReason) {
        const q = el('div', 'k-result', '“' + ev.judgeReason + '”');
        box.append(q);
      }
      row(
        'Patch',
        r.patchLines + ' lines' + (ev.files ? ' · ' + ev.files.join(', ') : ''),
        '',
      );
      row('Duration', mmss(p.pb.durationMs), '');
      if (r.turns != null) row('Turns', String(r.turns), '');
      if (p.cost != null) row('Cost', usd(p.cost), '');
      return box;
    }

    function compare(label, x, y, format) {
      const delta = pct(x, y);
      const item = el(
        'span',
        '',
        el('span', 'lbl', label + ' '),
        format(x) + ' → ' + format(y),
      );
      if (delta != null && delta !== 0)
        item.append(
          el(
            'b',
            delta < 0 ? 'good' : 'bad',
            ' ' + (delta > 0 ? '+' : '') + delta + '%',
          ),
        );
      return item;
    }

    function paint(seeking = false) {
      seek.value = String(Math.round(now));
      const stamp = mmss(now) + ' / ' + mmss(duration);
      if (elapsed.textContent !== stamp) {
        elapsed.textContent = stamp;
        seek.setAttribute('aria-valuetext', stamp);
      }
      const follow = [];
      for (const p of panes) {
        const lines = p.pb.lines;
        const t = Math.min(now, p.pb.durationMs);
        const second = Math.floor(t / 1000);
        const pending = lines[p.shown];
        const finished = !p.done && t === p.pb.durationMs;
        const changed =
          p.second !== second || finished || (pending && pending.t <= now);
        if (!seeking && now < duration && !changed) continue;
        p.second = second;
        const batch = document.createDocumentFragment();
        while (p.shown < lines.length && lines[p.shown].t <= now) {
          const entry = lines[p.shown++];
          if (entry.kind === 'tool') p.tools++;
          batch.append(line(entry));
        }
        if (finished) {
          p.done = true;
          batch.append(outcome(p));
        }
        if (batch.childElementCount || now >= duration) {
          if (!seeking) batch.lastElementChild?.classList.add('arriving');
          if (
            seeking ||
            p.term.scrollHeight - p.term.scrollTop - p.term.clientHeight < 40
          )
            follow.push(p.term);
          p.term.append(batch);
        }
        const tok = p.shown ? lines[p.shown - 1].tokens : 0;
        const cost = p.done
          ? p.cost
          : p.cost != null && p.pb.tokens
            ? (p.cost * tok) / p.pb.tokens
            : null;
        const state = p.done ? 'Complete' : playing ? 'Playing' : 'Paused';
        p.status.replaceChildren(
          el('span', 'play-state ' + state.toLowerCase(), state),
          el('span', '', mmss(t)),
          el(
            'span',
            '',
            p.tools + (p.tools === 1 ? ' tool call' : ' tool calls'),
          ),
        );
        if (cost != null)
          p.status.append(el('span', '', (p.done ? '' : '≈ ') + usd(cost)));
      }
      if (now >= duration) {
        const [a, b] = panes;
        sum.replaceChildren(el('strong', '', 'Without → With Criteria'));
        if (a.cost != null && b.cost != null)
          sum.append(compare('Cost', a.cost, b.cost, usd));
        sum.append(
          compare('Time', a.pb.durationMs, b.pb.durationMs, mmss),
          compare('Tool calls', a.tools, b.tools, String),
        );
      } else if (sum.childNodes.length) sum.replaceChildren();
      // The final comparison changes the height of both transcripts.
      for (const term of follow) term.scrollTop = term.scrollHeight;
    }

    function frame(ts) {
      if (last != null) now = Math.min(duration, now + (ts - last) * speed);
      last = ts;
      if (now >= duration) setPlaying(false);
      paint();
      if (playing) raf = requestAnimationFrame(frame);
    }
    void load();
  }

  return { open: openPlayer, close: closePlayer };
}
