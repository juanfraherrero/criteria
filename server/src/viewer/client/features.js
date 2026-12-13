export function createAnalysis({ el, icon }, usd, openPlayer, runUrl) {
  const median = (xs) => {
    const s = xs.filter((x) => x != null).sort((a, b) => a - b);
    if (!s.length) return null;
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const pill = (text, cls) => el('span', 'pill ' + (cls || ''), text);
  function cell(row, content, cls) {
    const td = el('td', cls || null);
    if (content instanceof Node) td.append(content);
    else td.textContent = content == null ? '' : String(content);
    row.append(td);
    return td;
  }
  function table(heads) {
    const t = el('table', 'grid');
    const tr = el('tr');
    for (const h of heads) tr.append(el('th', null, h));
    const thead = el('thead');
    thead.append(tr);
    t.append(thead, el('tbody'));
    return t;
  }
  function responsiveTable(t) {
    const heads = [...t.tHead.rows[0].cells];
    for (const row of t.tBodies[0].rows) {
      for (const td of row.cells)
        td.dataset.label = heads[td.cellIndex].textContent;
    }
    const wrap = el('div', 'wrap');
    wrap.append(t);
    return wrap;
  }
  function replaysSection(runs) {
    const out = [
      el('h2', null, 'With and without Thought'),
      el(
        'p',
        'sub',
        'Compare the same task with and without advice. Median costs and turns exclude runs with no code changes.',
      ),
    ];
    if (!runs.length) {
      out.push(el('div', 'empty', 'No replays yet.'));
      return out;
    }
    const groups = new Map();
    for (const r of runs) {
      const k = JSON.stringify([r.experiment, r.task]);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    const t = table([
      'Experiment',
      'Task',
      'Without advice',
      'With advice',
      'Cost change',
      'Runs',
    ]);
    for (const rs of groups.values()) {
      const side = (s) => rs.filter((r) => r.side === s);
      const summary = (xs) => {
        const ok = xs.filter((r) => r.patchLines > 0);
        return {
          cost: median(ok.map((r) => r.costUsd)),
          turns: median(ok.map((r) => r.turns)),
          passed: xs.filter((r) => r.checkPassed && r.patchLines > 0).length,
          n: xs.length,
        };
      };
      const wo = summary(side('without')),
        wi = summary(side('with'));
      const tr = el('tr');
      cell(tr, rs[0].experiment + ' · ' + rs[0].model);
      const task = el('div');
      task.append(el('div', null, rs[0].task), el('div', 'k', rs[0].prompt));
      if (
        side('without').some((r) => r.session) &&
        side('with').some((r) => r.session)
      ) {
        const play = el('button', 'btn play', 'Compare runs');
        play.type = 'button';
        play.prepend(icon('play'));
        play.addEventListener('click', () => openPlayer(rs));
        task.append(play);
      }
      cell(tr, task);
      cell(
        tr,
        usd(wo.cost) +
          '\n' +
          (wo.turns ?? '–') +
          ' turns\n' +
          wo.passed +
          '/' +
          wo.n +
          ' done',
        'num',
      );
      cell(
        tr,
        usd(wi.cost) +
          '\n' +
          (wi.turns ?? '–') +
          ' turns\n' +
          wi.passed +
          '/' +
          wi.n +
          ' done',
        'num',
      );
      const d =
        wo.cost && wi.cost != null
          ? Math.round(((wi.cost - wo.cost) / wo.cost) * 100)
          : null;
      cell(
        tr,
        el(
          'span',
          'delta ' + (!d ? '' : d < 0 ? 'good' : 'bad'),
          d == null ? '–' : (d > 0 ? '+' : '') + d + '%',
        ),
        'num',
      );
      const chips = el('div', 'runs');
      for (const r of rs) {
        const label =
          (r.side === 'with' ? 'With' : 'Without') +
          ' ' +
          r.run +
          ' ' +
          usd(r.costUsd) +
          (r.patchLines === 0
            ? ' · no code'
            : r.checkPassed
              ? ''
              : ' · check failed');
        const b = el(
          r.session ? 'a' : 'span',
          'pill ' +
            (r.patchLines === 0
              ? 'warn'
              : !r.checkPassed
                ? 'fail'
                : r.side === 'with'
                  ? 'with'
                  : ''),
          label,
        );

        if (r.side === 'with' && r.advice) b.title = 'advice: ' + r.advice;
        if (r.session) b.href = runUrl(r.session);
        chips.append(b);
      }
      cell(tr, chips);
      t.tBodies[0].append(tr);
    }
    out.push(responsiveTable(t));
    return out;
  }

  function insightsSection(insights) {
    const out = [
      el('h2', null, 'Recorded insights'),
      el(
        'p',
        'sub',
        'Repository insights give the agent context. Intent insights identify questions for the developer.',
      ),
    ];
    if (!insights.length) {
      out.push(el('div', 'empty', 'No insights yet.'));
      return out;
    }
    const by = new Map();
    for (const i of insights) {
      if (!by.has(i.category)) by.set(i.category, []);
      by.get(i.category).push(i);
    }
    const cards = el('div', 'insight-cards');
    for (const [cat, list] of by) {
      const card = el('div', 'card');
      card.append(el('h3', null, cat + ' · ' + list.length));
      for (const i of list) {
        const box = el('div', 'insight');
        const head = el('div');
        head.append(
          pill(i.kind === 'repo' ? 'Repository' : 'Intent', i.kind),
          document.createTextNode(' ' + i.text),
        );
        box.append(
          head,
          el('div', 'k', 'When: ' + i.appliesWhen),
          el('div', 'k', 'Saves: ' + i.savings),
        );
        const ev = el('div', 'runs');
        for (const e of i.evidence || []) {
          const p = el('details');
          p.append(el('summary', 'pill', e.attempt), el('p', 'k', e.detail));
          ev.append(p);
        }
        box.append(ev);
        card.append(box);
      }
      cards.append(card);
    }
    out.push(cards);
    return out;
  }

  return { insights: insightsSection, replays: replaysSection };
}
