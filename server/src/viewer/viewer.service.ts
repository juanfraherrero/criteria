import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { type SQL, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { QueryResult } from 'pg';
import { attemptViews } from './attempts.js';
import { categoryTrees, engineTrees } from './groups.js';
import { impact, repositoryImpact } from './impact.js';
import { type Playback, playback } from './playback.js';
import { type Role, summarize } from './summarize.js';

export interface SessionView {
  id: string;
  agent: string;
  externalId: string;
  startedAt: string;
  parentSessionId: string | null;
  host: string | null;
  osUser: string | null;
  events: number;
  subagents: number;
  lastAt: string | null;
  firstPrompt: string | null;
  injected: boolean;
}

export interface EventView {
  installationId: string;
  seq: number;
  subagentId: string | null;
  turnId: string | null;
  callId: string | null;
  source: string;
  type: string;
  capturedAt: string;
  role: Role;
  text: string;
  conversation: boolean;
  replyHash?: string;
  interim?: boolean;
  advice?: string;
}

type Row = Record<string, unknown>;

const iso = (v: unknown): string | null =>
  v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null;
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

// The advice log carries the agent's session ID, but no installation ID.
// Show it only when the ID identifies one session across installations.
const sessionInjection = sql`
  a.session_id = s.external_id and a.agent = s.agent and a.injected
  and not exists (select 1 from sessions other
    where other.agent = s.agent and other.external_id = s.external_id and other.id <> s.id)`;

// Read-only queries for the viewer. Rows are mapped to views: raw payloads
// leave only through event(), one at a time, when someone opens it.
@Injectable()
export class ViewerService {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  private async rows(query: SQL): Promise<Row[]> {
    // One statement, so one result (node-postgres returns an array only for several).
    const result = (await this.db.execute(query)) as
      QueryResult<Row> | QueryResult<Row>[];
    return Array.isArray(result) ? (result[0]?.rows ?? []) : result.rows;
  }

  // 404 unless the session was recorded by one of the organization's installations.
  async assertSession(organizationId: string, id: string): Promise<void> {
    const rows = await this.rows(sql`
      select 1 from sessions s join installations i on i.id = s.installation_id
      where s.id = ${id} and i.organization_id = ${organizationId}`);
    if (!rows.length) throw new NotFoundException('Session not found');
  }

  async session(organizationId: string, id: string) {
    const [session] = await this.sessions(organizationId, 1, id);
    if (!session) throw new NotFoundException('Session not found');
    return session;
  }

  async sessions(
    organizationId: string,
    limit: number,
    id?: string,
  ): Promise<SessionView[]> {
    const rows = await this.rows(sql`
      select s.id, s.agent, s.external_id, s.started_at, s.parent_session_id,
             i.data->>'host' as host, i.data->>'osUser' as os_user,
             st.events, st.subagents, st.last_at,
             exists (select 1 from advice_log a where ${sessionInjection}) as injected,
             (select left(coalesce(e.data->>'prompt', e.data->'hook'->>'prompt'), 200) from events e
               where e.session_id = s.id and e.type in ('UserPromptSubmit', 'prompt-submitted')
               order by e.seq limit 1) as first_prompt
      from sessions s
      join installations i on i.id = s.installation_id
      join lateral (
        select count(*)::int as events, count(distinct subagent_id)::int as subagents, max(captured_at) as last_at
        from events where session_id = s.id
      ) st on true
      where i.organization_id = ${organizationId}
      ${id ? sql`and s.id = ${id}` : sql``}
      order by st.last_at desc nulls last
      limit ${limit}`);
    return rows.map((r) => ({
      id: String(r.id),
      agent: String(r.agent),
      externalId: String(r.external_id),
      startedAt: iso(r.started_at) ?? '',
      parentSessionId: text(r.parent_session_id),
      host: text(r.host),
      osUser: text(r.os_user),
      events: Number(r.events),
      subagents: Number(r.subagents),
      lastAt: iso(r.last_at),
      firstPrompt: text(r.first_prompt),
      injected: r.injected === true,
    }));
  }

  private async loggedAdvice(sessionId: string) {
    const [row] = await this.rows(sql`
      select a.prompt, a.block,
             (select p.seq from events p
                where p.session_id = s.id and p.subagent_id is null
                  and p.type = 'UserPromptSubmit' and p.data->>'prompt' = a.prompt
                order by p.seq limit 1) as seq
      from sessions s
      join advice_log a on ${sessionInjection}
      where s.id = ${sessionId}
      order by a.created_at limit 1`);
    if (!row) return;
    return {
      seq: row.seq == null ? null : Number(row.seq),
      prompt: String(row.prompt),
      block:
        text(row.block)?.trim() ||
        'Criteria added context. The text was not recorded.',
    };
  }

  // A session's events after a seq, in the order Criteria sent them: the page
  // polls with the last seq it has and gets only what's new.
  async events(
    sessionId: string,
    after: number,
    limit: number,
  ): Promise<EventView[]> {
    const rows = await this.rows(sql`
      select installation_id, seq, subagent_id, turn_id, call_id, source, type, captured_at, data
      from events
      where session_id = ${sessionId} and seq > ${after}
      order by seq
      limit ${limit}`);
    const advice = rows.some((r) => r.type === 'UserPromptSubmit')
      ? await this.loggedAdvice(sessionId)
      : undefined;
    return rows.map((r) => {
      const s = summarize(String(r.source), String(r.type), r.data);
      return {
        installationId: String(r.installation_id),
        seq: Number(r.seq),
        subagentId: text(r.subagent_id),
        turnId: text(r.turn_id),
        callId: text(r.call_id),
        source: String(r.source),
        type: String(r.type),
        capturedAt: iso(r.captured_at) ?? '',
        ...s,
        ...(advice?.seq === Number(r.seq) ? { advice: advice.block } : {}),
      };
    });
  }

  // The organization's repositories that have something to show: attempts,
  // pull requests, or replays (even without linked attempts).
  async repos(organizationId: string): Promise<string[]> {
    const rows = await this.rows(sql`
      select repo from (
        select repo from attempts union select repo from features union select repo from replay_runs
      ) r
      where repo in (select full_name from repositories where organization_id = ${organizationId})
      order by 1`);
    return rows.map((r) => String(r.repo));
  }

  // Only request public owner photos. Never send a repository path or machine account.
  async avatar(organizationId: string, owner: string) {
    const repos = await this.repos(organizationId);
    if (!repos.some((repo) => repo.startsWith(owner + '/'))) return null;
    try {
      const response = await fetch(
        'https://avatars.githubusercontent.com/' + owner + '?s=96',
        {
          redirect: 'error',
          signal: AbortSignal.timeout(4000),
        },
      );
      const type = response.headers.get('content-type');
      if (
        !response.ok ||
        !type ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(type)
      )
        return null;
      const data = Buffer.from(await response.arrayBuffer());
      return data.length && data.length <= 256 * 1024 ? { type, data } : null;
    } catch {
      return null;
    }
  }

  async features(repo: string) {
    const rows = await this.rows(sql`
      select a.id, a.branch, a.outcome, (a.data->'metrics') - 'failedCommands' as metrics,
             f.pr_number, f.title, f.state, f.data->>'url' as url, f.data->'files' as files,
             (select array_agg(distinct i.category) from insights i
                where i.repo=a.repo and i.active and
                  i.evidence @> jsonb_build_array(jsonb_build_object('attempt',a.branch))) as categories,
             aa.category, aa.output->>'intent' as intent,
             (select json_agg(json_build_object('id', s.id, 'agent', s.agent, 'externalId', s.external_id,
                        'startedAt', s.started_at) order by s.started_at)
                from attempt_sessions x join sessions s on s.id = x.session_id
               where x.attempt_id = a.id) as sessions
      from attempts a
      left join features f on f.id = a.feature_id
      left join lateral (select category, output from attempt_analyses
                          where attempt_id = a.id order by created_at desc limit 1) aa on true
      where a.repo = ${repo}
      order by f.pr_number nulls last, a.branch`);
    if (!rows.length) return [];
    // Read provider counters in one batch. Do not fetch prompts, tool output
    // or full transcripts. Session usage can arrive after the last branch sync.
    const measurements = await this.rows(sql`
      select e.session_id,e.source,e.type,
        jsonb_build_object(
          'synthetic', e.data->'synthetic',
          'totalCostUSD',e.data->'totalCostUSD',
          'nativeUsageUsdMicros',e.data->'nativeUsageUsdMicros',
          'message',jsonb_build_object('id',e.data#>'{message,id}','usage',e.data#>'{message,usage}'),
          'payload',jsonb_build_object(
            'type', e.data#>'{payload,type}', 'response_id',e.data#>'{payload,response_id}',
            'usage',e.data#>'{payload,usage}',
            'info',jsonb_build_object('total_token_usage',e.data#>'{payload,info,total_token_usage}')
          )
        ) as reading
      from events e
      where e.session_id in (select x.session_id from attempt_sessions x
        join attempts a on a.id=x.attempt_id where a.repo=${repo})
      and (e.type in ('UserPromptSubmit','SessionStart')
        or (e.source='claude.transcript' and e.type in ('assistant','cost-state'))
        or (e.source='codex.usage' and e.type='cost-state')
        or (e.source='codex.rollout' and (e.type='token_usage_record'
          or (e.type='event_msg' and e.data#>>'{payload,type}'='token_count'))))`);
    return attemptViews(rows, measurements);
  }

  async insights(repo: string) {
    const rows = await this.rows(sql`
      select id, category, kind, text, applies_when, evidence, savings, created_at
      from insights where repo = ${repo} and active order by category, kind, created_at`);
    return rows.map((r) => ({
      id: String(r.id),
      category: String(r.category),
      kind: String(r.kind),
      text: String(r.text),
      appliesWhen: String(r.applies_when),
      evidence: r.evidence,
      savings: String(r.savings),
    }));
  }

  async replays(repo: string) {
    const rows = await this.rows(sql`
      select r.experiment, r.task, r.side, r.run, r.model, r.prompt, r.cost_usd, r.turns, r.duration_s,
             r.check_passed, r.patch_lines, r.session_id, r.evaluation,
             (select json_build_object('id', s.id, 'agent', s.agent, 'externalId', s.external_id, 'startedAt', s.started_at)
                from sessions s where s.external_id = r.session_id limit 1) as session,
             a.reason as advice, a.injected
      from replay_runs r
      left join lateral (
        select reason, injected from advice_log where session_id = r.session_id
        order by created_at limit 1
      ) a on true
      where r.repo = ${repo}
      order by r.experiment, r.task, r.side desc, r.run`);
    return rows.map((r) => ({
      experiment: String(r.experiment),
      task: String(r.task),
      side: String(r.side),
      run: Number(r.run),
      model: String(r.model),
      prompt: String(r.prompt),
      costUsd: r.cost_usd == null ? null : Number(r.cost_usd),
      turns: r.turns == null ? null : Number(r.turns),
      durationS: r.duration_s == null ? null : Number(r.duration_s),
      checkPassed: Boolean(r.check_passed),
      patchLines: Number(r.patch_lines),
      evaluation: r.evaluation ?? null,
      session: r.session ?? null,
      advice: text(r.advice),
      injected: r.injected === true, // "eval replay" also covers an empty block
    }));
  }

  // The groups, node insights and unsure rate every tree view starts from.
  private async groupInputs(repo: string) {
    const groups = await this.rows(sql`
      select id, category, parent_id, depth, members, name, no_fit
      from groups where repo = ${repo} order by category, depth, id`);
    const insights = await this.rows(sql`
      select id, node_id, coalesce(deliver_kind, kind) as kind, source, text, steps,
             evidence_count, saving_usd
      from insights where repo = ${repo} and active and node_id is not null
      order by created_at`);
    const [model] = await this.rows(sql`
      select unsure_rate from category_models where repo = ${repo}`);
    return {
      groups: groups.map((r) => ({
        id: String(r.id),
        category: String(r.category),
        parentId: text(r.parent_id),
        depth: Number(r.depth),
        members: Number(r.members),
        name: text(r.name),
        noFit: r.no_fit,
      })),
      insights: insights.map((r) => ({
        id: String(r.id),
        nodeId: String(r.node_id),
        kind: String(r.kind),
        source: String(r.source),
        text: String(r.text),
        steps: r.steps,
        evidenceCount: Number(r.evidence_count),
        savingUsd: r.saving_usd == null ? null : Number(r.saving_usd),
      })),
      unsureRate: model ? Number(model.unsure_rate) : 0,
    };
  }

  // The repo's tree of groups per category, each node with the insights the
  // pipeline extracted for it.
  async groups(repo: string) {
    const { groups, insights, unsureRate } = await this.groupInputs(repo);
    return categoryTrees(groups, insights, unsureRate);
  }

  // The engine API returns the same trees, with the attempts on each leaf and the
  // category's legacy insights.
  async engine(repo: string) {
    const { groups, insights, unsureRate } = await this.groupInputs(repo);
    const legacy = await this.rows(sql`
      select id, category, kind, text,
             case when jsonb_typeof(evidence) = 'array' then jsonb_array_length(evidence) else 0 end as n
      from insights where repo = ${repo} and active and node_id is null
      order by category, created_at`);
    const attempts = await this.rows(sql`
      select gm.group_id, a.id, a.branch, a.outcome, aa.output->>'intent' as intent,
             (a.data->'metrics'->>'costUsd') as cost,
             (a.data->'metrics'->>'costSource') as cost_source,
             (select json_agg(json_build_object('id', s.id, 'agent', s.agent, 'externalId', s.external_id,
                        'startedAt', s.started_at) order by s.started_at)
                from attempt_sessions x join sessions s on s.id = x.session_id
               where x.attempt_id = a.id) as sessions
      from group_members gm
      join groups g on g.id = gm.group_id and g.repo = ${repo}
      join attempts a on a.id = gm.attempt_id
      left join lateral (select output from attempt_analyses
                          where attempt_id = a.id order by created_at desc limit 1) aa on true
      where not exists (select 1 from groups c where c.parent_id = g.id)
      order by a.branch`);
    return engineTrees(
      groups,
      insights,
      legacy.map((r) => ({
        id: String(r.id),
        category: String(r.category),
        kind: String(r.kind),
        text: String(r.text),
        evidenceCount: Number(r.n),
      })),
      attempts.map((r) => {
        const cost = r.cost == null ? NaN : Number(r.cost);
        return {
          nodeId: String(r.group_id),
          id: String(r.id),
          branch: String(r.branch),
          intent: text(r.intent),
          outcome: String(r.outcome),
          costUsd: Number.isFinite(cost) ? cost : null,
          costSource:
            r.cost_source === 'estimated' || r.cost_source === 'reported'
              ? r.cost_source
              : null,
          sessions: r.sessions,
        };
      }),
      unsureRate,
    );
  }

  // The workspace summary needs no prompts or session identifiers.
  private async impactRuns(repo?: string, organizationId?: string) {
    const rows = await this.rows(sql`
      select repo, experiment, task, ${repo ? sql`left(prompt, 300)` : sql`''`} as prompt,
             side, cost_usd, patch_lines, check_passed,
             evaluation - 'files' - 'judgeReason' as evaluation
      from replay_runs
      ${repo ? sql`where repo = ${repo}` : sql`where repo in (select full_name from repositories where organization_id = ${organizationId})`}
      order by repo, experiment, task, side desc, run`);
    return rows.map((r) => ({
      repo: String(r.repo),
      experiment: String(r.experiment),
      task: String(r.task),
      prompt: String(r.prompt),
      side: String(r.side),
      costUsd: r.cost_usd == null ? null : Number(r.cost_usd),
      patchLines: Number(r.patch_lines),
      checkPassed: Boolean(r.check_passed),
      evaluation: r.evaluation ?? null,
    }));
  }

  async impactSummary(organizationId: string) {
    return repositoryImpact(await this.impactRuns(undefined, organizationId));
  }

  async impact(repo: string) {
    return impact(await this.impactRuns(repo));
  }

  // One session as a timeline for the side-by-side player (playback.ts).
  async playback(sessionId: string): Promise<Playback> {
    const rows = await this.rows(sql`
      select session_id, source, type, subagent_id, captured_at, data
      from events
      where session_id = ${sessionId} and source = 'claude.transcript'
        and type in ('user', 'assistant', 'attachment', 'cost-state')
      order by captured_at, seq`);
    if (!rows.length)
      throw new NotFoundException('No transcript for this session');
    return playback(
      rows.map((r) => ({
        sessionId: String(r.session_id),
        source: String(r.source),
        type: String(r.type),
        subagentId: text(r.subagent_id),
        capturedAt: new Date(String(iso(r.captured_at))),
        data: r.data,
      })),
      await this.loggedAdvice(sessionId),
    );
  }

  async event(
    organizationId: string,
    installationId: string,
    seq: number,
  ): Promise<unknown> {
    const rows = await this.rows(sql`
      select e.data from events e join installations i on i.id = e.installation_id
      where e.installation_id = ${installationId} and e.seq = ${seq}
        and i.organization_id = ${organizationId}`);
    if (!rows.length) throw new NotFoundException('No such event');
    return rows[0].data;
  }
}
