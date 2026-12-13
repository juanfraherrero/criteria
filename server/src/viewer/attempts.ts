import { SessionUsage, usageTotals } from '../analysis/usage.js';
import type { Attempt } from '../criteria/workspace.js';

type Row = Record<string, unknown>;
const asText = (value: unknown) => (typeof value === 'string' ? value : null);

export function categoryFor(
  analysis: string | null,
  evidence: string[],
  paths: string[],
) {
  if (analysis)
    return { category: analysis, categorySource: 'Attempt analysis' };
  if (evidence.length === 1)
    return { category: evidence[0], categorySource: 'Linked insight' };
  // File-based suggestions are explicitly marked and never written to the database.
  const tests =
    /(^|\/)(__tests__|tests?|specs?)\/|[./](test|spec|regressions?)\./i;
  const code = paths.filter((path) => !tests.test(path));
  let category: string | null = null;
  if (paths.length && !code.length) category = 'tests';
  else if (
    paths.some((p) => /\bregressions?\.[jt]s$/i.test(p)) &&
    code.every((p) => p.endsWith('.json'))
  )
    category = 'tests';
  else if (
    code.some((p) =>
      /(^|\/)(api\/|routes?\/|server\.[jt]s$|[^/]+\.controller\.[jt]s$)/i.test(
        p,
      ),
    )
  )
    category = 'endpoint';
  else if (
    code.some((p) =>
      /(^|\/)(public|components|views)\/|\.(css|jsx|tsx|html|vue|svelte)$/i.test(
        p,
      ),
    )
  )
    category = 'ux';
  else if (code.some((p) => /\.sql$|(^|\/)(db|migrations)\//i.test(p)))
    category = 'data';
  else if (code.length && code.every((p) => /\.mdx?$|^docs\//i.test(p)))
    category = 'docs';
  else if (
    code.some((p) =>
      /(^|\/)(Dockerfile|compose\.ya?ml|\.github\/workflows\/)/.test(p),
    )
  )
    category = 'infra';
  return {
    category,
    categorySource: category ? 'Inferred from PR files' : null,
  };
}

export function attemptViews(rows: Row[], measurements: Row[]) {
  const usage = new Map<string, SessionUsage>();
  for (const row of measurements) {
    const id = String(row.session_id);
    const session = usage.get(id) ?? new SessionUsage();
    session.record(String(row.source), String(row.type), row.reading);
    usage.set(id, session);
  }
  return rows.map((r) => {
    const sessions = ((r.sessions ?? []) as Attempt['sessions']).map((s) => ({
      ...s,
      usage: (usage.get(s.id) ?? new SessionUsage()).reading(),
    }));
    const totals = usageTotals(sessions.map((s) => s.usage));
    const files = (r.files ?? []) as {
      path: string;
      additions: number;
      deletions: number;
    }[];
    const metrics = r.metrics as Attempt['metrics'];
    return {
      id: String(r.id),
      branch: String(r.branch),
      outcome: String(r.outcome),
      ...categoryFor(
        asText(r.category),
        (r.categories ?? []) as string[],
        files.map((f) => f.path),
      ),
      intent: asText(r.intent),
      pr:
        r.pr_number == null
          ? null
          : {
              number: Number(r.pr_number),
              title: asText(r.title),
              state: asText(r.state),
              url: asText(r.url),
              files: r.files == null ? undefined : files.length,
              additions: files.reduce((sum, f) => sum + f.additions, 0),
              deletions: files.reduce((sum, f) => sum + f.deletions, 0),
            },
      metrics: {
        ...metrics,
        tokens: { total: totals.tokens },
        costUsd: totals.costUsd,
        costSource: totals.costUsd === null ? null : 'reported',
      },
      sessions,
    } satisfies Attempt;
  });
}
