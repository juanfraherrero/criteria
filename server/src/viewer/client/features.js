function median(values) {
  const sorted = values.filter((x) => x != null).sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return null;
  const i = Math.floor(n / 2);
  return n % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}

function summary(runs) {
  const edits = runs.filter((r) => r.patchLines > 0);
  return {
    runs,
    passed: edits.filter((r) => r.checkPassed).length,
    duration: median(runs.map((r) => r.durationS)),
    cost: median(edits.map((r) => r.costUsd)),
    turns: median(edits.map((r) => r.turns)),
  };
}

export function createAnalysis(
  { el, icon, categoryLabel },
  usd,
  openPlayer,
  runUrl,
) {
  function insightsSection(insights) {
    if (!insights.length) return [el('p', 'empty', 'No insights yet.')];
    const filters = el('div', 'insight-filters');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', 'Filter insights by category');
    const list = el('div', 'insight-list');
    const counts = new Map();
    const rows = insights.map((i) => {
      const category = categoryLabel(i.category);
      counts.set(category, (counts.get(category) ?? 0) + 1);
      const meta = el(
        'div',
        'insight-meta',
        el('span', '', category),
        el('small', '', i.kind === 'repo' ? 'Repository' : 'Intent'),
      );
      const body = el('div', 'insight-body', el('p', '', i.text));
      const context = el('dl', 'insight-context');
      if (i.appliesWhen)
        context.append(el('dt', '', 'When'), el('dd', '', i.appliesWhen));
      if (i.savings)
        context.append(el('dt', '', 'Saves'), el('dd', '', i.savings));
      body.append(context);
      if (i.evidence?.length) {
        const proof = el(
          'details',
          'evidence',
          el(
            'summary',
            '',
            icon('next'),
            i.evidence.length +
              (i.evidence.length === 1 ? ' source' : ' sources'),
          ),
        );
        for (const e of i.evidence) {
          proof.append(
            el('div', '', el('code', '', e.attempt), el('p', '', e.detail)),
          );
        }
        body.append(proof);
      }
      const row = el('article', 'insight-row', meta, body);
      list.append(row);
      return { category, row };
    });
    for (const [name, count] of [['All', insights.length], ...counts]) {
      const button = el('button', '', name, el('span', '', String(count)));
      button.setAttribute('aria-pressed', name === 'All');
      button.onclick = () => {
        for (const item of filters.children)
          item.setAttribute('aria-pressed', item === button);
        for (const { category, row } of rows)
          row.hidden = name !== 'All' && category !== name;
      };
      filters.append(button);
    }
    return [filters, list];
  }

  function runLink(r) {
    const status = !r.patchLines
      ? 'No changes'
      : r.checkPassed
        ? 'Passed'
        : 'Failed';
    const badge = el(
      r.session ? 'a' : 'span',
      'run-link',
      el(
        'span',
        'run-dot ' +
          (!r.patchLines ? 'none' : r.checkPassed ? 'passed' : 'failed'),
      ),
      'Run ' + r.run,
    );
    if (r.injected) badge.append(el('span', 'injection', 'Augmented'));
    if (r.session) {
      badge.href = runUrl(r.session);
      badge.append(icon('open'));
    }
    badge.title = [
      status,
      r.costUsd == null ? null : usd(r.costUsd),
      r.durationS == null ? null : r.durationS + 's',
      r.injected ? 'Prompt augmented' : r.advice,
    ]
      .filter(Boolean)
      .join(' · ');
    badge.setAttribute('aria-label', 'Run ' + r.run + ' · ' + badge.title);
    return badge;
  }

  function sidePanel(title, side, maxTime) {
    const { runs, passed, duration, cost, turns } = side;
    const head = el('div', 'side-head', el('strong', '', title));
    const panel = el('div', 'replay-side', head);
    if (!runs.length) {
      panel.append(el('p', 'secondary', 'No runs recorded'));
      return panel;
    }
    const unchanged = runs.filter((r) => !r.patchLines).length;
    const result =
      unchanged === runs.length
        ? 'No changes'
        : passed + '/' + runs.length + ' passed';
    head.append(
      el(
        'span',
        'run-result' + (passed === runs.length ? ' good' : ''),
        icon(
          unchanged === runs.length
            ? 'minus'
            : passed === runs.length
              ? 'pass'
              : 'failed',
        ),
        result,
      ),
    );
    const metrics = el('div', 'run-metrics');
    if (duration != null) {
      const fill = el('span');
      fill.style.width = (maxTime ? (100 * duration) / maxTime : 0) + '%';
      metrics.append(
        el('span', 'duration-track', fill),
        el('span', '', Number(duration.toFixed(1)) + 's'),
      );
    }
    if (cost != null) metrics.append(el('span', '', usd(cost)));
    if (turns != null)
      metrics.append(
        el('span', '', turns + (turns === 1 ? ' turn' : ' turns')),
      );
    if (metrics.childElementCount) panel.append(metrics);
    panel.append(el('div', 'run-links', ...runs.map(runLink)));
    return panel;
  }

  function replaysSection(runs) {
    if (!runs.length) return [el('p', 'empty', 'No replays yet.')];
    const groups = new Map();
    for (const run of runs) {
      const key = JSON.stringify([run.experiment, run.task]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(run);
    }
    const note = el(
      'p',
      'sub',
      'Bars show median time per task. A pass requires code changes and a successful check. Cost and turn medians include only runs with changes.',
    );
    const heading = el(
      'div',
      'replay-heading',
      el(
        'h2',
        '',
        groups.size +
          (groups.size === 1 ? ' task' : ' tasks') +
          ' · ' +
          runs.length +
          (runs.length === 1 ? ' run' : ' runs'),
      ),
      note,
    );
    const list = el('div', 'replay-list');
    for (const group of groups.values()) {
      const task = group[0];
      const sides = ['without', 'with'].map((side) =>
        summary(group.filter((r) => r.side === side)),
      );
      const [without, withCriteria] = sides;
      const info = el(
        'div',
        'replay-meta',
        el('span', '', 'Task ' + task.task),
        task.experiment,
        el('span', '', [...new Set(group.map((r) => r.model))].join(', ')),
      );
      const header = el(
        'div',
        'replay-top',
        el('div', 'replay-description', info, el('h3', '', task.prompt)),
      );
      if (without.cost && withCriteria.cost != null) {
        const change = Math.round((withCriteria.cost / without.cost - 1) * 100);
        info.append(
          el(
            'span',
            'cost-delta',
            change === 0
              ? 'Same cost'
              : Math.abs(change) +
                  '% ' +
                  (change < 0 ? 'lower' : 'higher') +
                  ' cost',
          ),
        );
      }
      if (sides.every((side) => side.runs.some((r) => r.session))) {
        const play = el(
          'button',
          'button primary compare-runs',
          icon('play'),
          'Compare runs',
        );
        play.onclick = () => openPlayer(group);
        header.append(play);
      }
      const max = Math.max(without.duration, withCriteria.duration);
      list.append(
        el(
          'article',
          'replay-task',
          header,
          el(
            'div',
            'replay-sides',
            sidePanel('Without Criteria', without, max),
            sidePanel('With Criteria', withCriteria, max),
          ),
        ),
      );
    }
    return [heading, list];
  }

  return { insights: insightsSection, replays: replaysSection };
}
