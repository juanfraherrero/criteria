export function createPlayer({ $, el, api }, usd) {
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
    const ctl = el('div', 'ctl');
    ctl.append(
      el('span', 'ttl', '#' + rs[0].task),
      el('span', 'pr', rs[0].prompt),
    );
    const picks = {};
    for (const side of ['without', 'with']) {
      const s = el('select');
      s.title = side === 'with' ? 'Run with Thought' : 'Run without Thought';
      for (const r of runs[side]) {
        const o = el(
          'option',
          null,
          (side === 'with' ? 'With ' : 'Without ') + r.run,
        );
        o.value = String(r.run);
        s.append(o);
      }
      s.setAttribute('aria-label', s.title);
      s.addEventListener('change', load);
      picks[side] = s;
      ctl.append(s);
    }
    let speed = 1,
      playing = true,
      now = 0,
      last = null,
      panes = [];
    const speedBtns = [1, 4, 16].map((x) => {
      const b = el('button', '', x + '×');
      b.setAttribute('aria-pressed', x === 1);
      b.type = 'button';
      b.addEventListener('click', () => {
        speed = x;
        speedBtns.forEach((y) => y.setAttribute('aria-pressed', y === b));
      });
      return b;
    });
    const pause = el('button', null, 'Pause');
    pause.type = 'button';
    pause.addEventListener('click', () => {
      playing = !playing;
      pause.textContent = playing ? 'Pause' : 'Play';
      last = null;
      if (playing) raf = requestAnimationFrame(frame);
      else {
        cancelAnimationFrame(raf);
        sum.textContent = 'Paused at ' + mmss(now);
      }
    });
    const again = el('button', null, 'Restart');
    again.type = 'button';
    again.addEventListener('click', () => {
      cancelAnimationFrame(raf);
      now = 0;
      last = null;
      panes.forEach(reset);
      playing = true;
      pause.disabled = false;
      pause.textContent = 'Pause';
      raf = requestAnimationFrame(frame);
    });
    const close = el('button', null, 'Close');
    close.type = 'button';
    close.addEventListener('click', closePlayer);
    ctl.append(...speedBtns, pause, again, close);
    const grid = el('div', 'panes');
    const sum = el('div', 'sum', 'Loading the two sessions…');
    root.replaceChildren(ctl, grid, sum);
    root.showModal();

    function reset(p) {
      p.shown = 0;
      p.tools = 0;
      p.second = -1;
      p.term.replaceChildren();
      p.done = false;
    }
    async function load() {
      cancelAnimationFrame(raf);
      playbackRequest?.abort();
      const { signal } = (playbackRequest = new AbortController());
      pause.disabled = again.disabled = true;
      grid.replaceChildren();
      sum.textContent = 'Loading the two sessions…';
      const chosen = ['without', 'with'].map(
        (side) =>
          runs[side].find((r) => String(r.run) === picks[side].value) ||
          runs[side][0],
      );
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
        sum.replaceChildren('Could not load a session.', retry);
        return;
      }
      if (signal.aborted) return;
      pause.disabled = again.disabled = false;
      panes = chosen.map((r, i) => {
        const pb = data[i];
        const pane = el('div', 'pane ' + r.side);
        const head = el('div', 'head');
        head.append(
          el('b', null, r.side === 'with' ? 'With Thought' : 'Without Thought'),
          document.createTextNode(' · run ' + r.run + ' · ' + r.model),
        );
        const term = el('div', 'term'),
          status = el('div', 'status');
        pane.append(head, term, status);
        grid.append(pane);
        const cost = pb.costUsd ?? r.costUsd;
        return {
          r,
          pb,
          term,
          status,
          cost,
          shown: 0,
          tools: 0,
          second: -1,
          done: false,
        };
      });
      now = 0;
      last = null;
      playing = true;
      pause.textContent = 'Pause';
      raf = requestAnimationFrame(frame);
    }

    function line(l) {
      const kind = l.kind === 'result' && l.ok === false ? 'fail' : l.kind;
      const d = el('div', 'ln k-' + kind + (l.subagent ? ' sub' : ''));
      d.append(el('span', 'ts', mmss(l.t)));
      const mark = {
        prompt: '❯ ',
        advice: '',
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
        r.checkPassed ? '✓ passed' : '✗ failed',
        r.checkPassed ? 'good' : 'bad',
      );
      if (ev.hiddenTotal)
        row(
          'hidden acceptance tests',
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
          'blind judge',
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
        'patch',
        r.patchLines + ' lines' + (ev.files ? ' · ' + ev.files.join(', ') : ''),
        '',
      );
      row(
        'cost · time · turns',
        usd(p.cost) + ' · ' + mmss(p.pb.durationMs) + ' · ' + (r.turns ?? '–'),
        '',
      );
      return box;
    }

    function frame(ts) {
      if (last != null && playing) now += (ts - last) * speed;
      last = ts;
      for (const p of panes) {
        const lines = p.pb.lines;
        let added = false;
        while (p.shown < lines.length && lines[p.shown].t <= now) {
          const entry = lines[p.shown];
          if (entry.kind === 'tool') p.tools++;
          p.term.append(line(entry));
          p.shown++;
          added = true;
        }
        const t = Math.min(now, p.pb.durationMs);
        const tok = p.shown ? lines[p.shown - 1].tokens : 0;
        const est =
          p.cost != null && p.pb.tokens ? (p.cost * tok) / p.pb.tokens : null;
        if (!p.done && now >= p.pb.durationMs) {
          p.done = true;
          p.term.append(outcome(p));
          added = true;
        }
        const second = Math.floor(t / 1000);
        if (!added && p.second === second) continue;
        p.second = second;
        p.status.replaceChildren(
          el('span', null, mmss(t)),
          el(
            'span',
            null,
            p.tools + (p.tools === 1 ? ' tool call' : ' tool calls'),
          ),
          el('span', null, (p.done ? '' : '≈ ') + usd(p.done ? p.cost : est)),
          el('span', null, p.done ? '✓ done' : '● running'),
        );
        if (added) p.term.scrollTop = p.term.scrollHeight;
      }
      const [a, b] = panes;
      if (a && b) {
        const item = (label, x, y, fmt) => {
          const d = pct(x, y);
          const s = el('span');
          s.append(
            el('span', 'lbl', label + ' '),
            document.createTextNode(fmt(x) + ' → ' + fmt(y) + ' '),
            el(
              'b',
              d == null ? '' : d <= 0 ? 'good' : 'bad',
              d == null ? '' : (d > 0 ? '+' : '') + d + '%',
            ),
          );
          return s;
        };
        if (a.done && b.done) {
          sum.replaceChildren(
            el('span', 'lbl', 'Without → With Thought'),
            item('cost', a.cost, b.cost, usd),
            item('time', a.pb.durationMs, b.pb.durationMs, mmss),
            item('tool calls', a.tools, b.tools, String),
          );
        } else {
          const progress = 'Replaying at ' + speed + '× · ' + mmss(now);
          if (sum.textContent !== progress) sum.textContent = progress;
        }
      }
      if (!panes.every((p) => p.done)) raf = requestAnimationFrame(frame);
      else {
        pause.disabled = true;
        pause.textContent = 'Done';
      }
    }
    void load();
  }

  return { open: openPlayer, close: closePlayer };
}
