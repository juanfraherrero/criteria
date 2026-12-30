# Storage design

How Criteria stores traces in Postgres, why, and what is still open.
Status: implemented (server/drizzle/, the ingest API, Criteria's sender);
channels are still empty. Written 2026-12-13.

## Decision

**The session is the unit.** Criteria stores every Claude Code and Codex
session as a log of events, with its subagents inside it. That is the full
trace.

Criteria can't know which Vercel Board channel or Orca workspace an agent is
working in: the orchestrator knows that, the hooks don't. What Criteria does see
is the session's events, its subagents, and the hints the orchestrator leaves
in the environment. Grouping sessions into channels comes later, from whoever
knows them, without coupling the schema to any orchestrator.

## Concepts

| Concept | What it is | In the POC |
|---|---|---|
| Organization (was Workspace) | Owner of the data: members, tokens, repositories ([organizations.md](organizations.md)). | Servers that recorded before organizations keep that data in one named `default`. |
| Installation | Who writes: one Criteria installation on one machine. Gives provenance and idempotency. | Criteria registers it itself, no token. |
| Session | One run of Claude Code or Codex, subagents included. The unit of a trace. | Used. |
| Event | Anything that happened, raw JSONB, read through `source` + `type` + `version`. | Used. |
| Channel | A group of sessions that worked together, as an orchestrator (Board, Orca) defines it. | Table exists, stays empty until phase 4. |

- **A subagent** is part of its session: its events carry `subagent_id`.
  Checked on Claude Code 2.1.326 (a `claude -p` run with two parallel
  subagents): Criteria stored every line of the main and both subagent
  transcripts exactly once, and the subagents' hooks carry `agent_id`.
  `SubagentStart` has no `tool_use_id`; the link to the Agent call that
  launched it is in that call's `PostToolUse`: `tool_use_id` plus
  `tool_response.agentId`. Subagent transcript lines have `isSidechain: true`,
  `agentId` and the parent's `promptId`.
  - **Nested subagents** work and are captured, but Claude keeps every
    subagent's transcript flat in `<session>/subagents/`. The tree comes from
    the Agent call: its hooks carry the *calling* subagent's `agent_id`, and
    its `tool_response.agentId` names the child. So `subagent_id` alone is
    flat; a subagent's parent is derived from the Agent call events.
  - **Background subagents** (`run_in_background: true`) are captured too.
    The Agent call's `PostToolUse` comes back at once with
    `status: "async_launched"` and the `agentId`, so the link is known at
    launch. Its result reaches the main agent as a new turn: a
    `UserPromptSubmit` whose `prompt` is a `<task-notification>` (with the
    task ID and the `tool-use-id`), written by the harness, not a person.
    `SubagentStop` can arrive after the main agent's `Stop`.
- **An agent launched by another agent** (e.g. `claude -p` from Bash) is a
  session of its own, with `parent_session_id` pointing at the one that
  launched it, when that can be observed.
- **Orchestrator context:** on SessionStart Criteria keeps an allowlist of
  environment variables (`ORCA_*`, `BOARD_*`, `CRITERIA_*`, …) in
  `sessions.data`, never one whose name contains `TOKEN`, `KEY` or `SECRET`.
  Orca, for one, puts tokens in the agent's environment.

## Schema

```sql
-- Owner of the data. One row in the POC: 'default'.
create table workspaces (
  id          uuid primary key,
  name        text not null,
  created_at  timestamptz not null default now()
);

-- Who writes: one Criteria installation on one machine. Registers itself.
create table installations (
  id                uuid primary key,
  workspace_id      uuid not null references workspaces,
  write_token_hash  bytea unique,                  -- null in the POC: no auth
  created_at        timestamptz not null default now(),
  data              jsonb not null default '{}'    -- host, os_user, criteria version
);

-- One Claude Code or Codex session. The unit of a trace.
create table sessions (
  id                 uuid primary key,             -- uuid v5 of installation + agent + external_id
  installation_id    uuid not null references installations,
  agent              text not null,                -- claude | codex | …
  external_id        text not null,                -- the agent's session_id
  parent_session_id  uuid references sessions,     -- the session that launched it, when seen
  parent_call_id     text,                         -- the tool call that launched it
  started_at         timestamptz not null,
  data               jsonb not null default '{}',  -- model, cwd, branch, environment context
  unique (installation_id, agent, external_id)
);

-- The log.
create table events (
  installation_id  uuid not null references installations,
  seq              bigint not null,                -- assigned by Criteria: retries don't duplicate
  session_id       uuid not null references sessions,
  subagent_id      text,                           -- null = the main agent
  turn_id          text,                           -- prompt + tools + answer
  call_id          text,                           -- tool call
  source           text not null,                  -- claude.hook | claude.transcript | codex.hook | codex.rollout | codex.turn
  type             text not null,                  -- within its source
  version          integer not null,               -- format version of that source
  captured_at      timestamptz not null,           -- the agent's timestamp; else when Criteria read it
  received_at      timestamptz not null default now(),
  data             jsonb not null,
  primary key (installation_id, seq)
);
create index on events (session_id, captured_at);

-- Phase 4: empty for now. Filled by whoever knows the channel.
create table channels (
  id            uuid primary key,
  workspace_id  uuid not null references workspaces,
  name          text,
  created_at    timestamptz not null default now(),
  data          jsonb not null default '{}'        -- e.g. the channel's id on Board
);

create table channel_sessions (
  channel_id  uuid not null references channels,
  session_id  uuid not null references sessions,
  source      text not null,                       -- board | orca | criteria_env | parent …
  data        jsonb not null default '{}',
  primary key (channel_id, session_id)
);
```

### Why it looks like this

- **Every event raw, in JSONB.** What we extract can change without a
  migration; `source` + `type` + `version` say how to read `data`.
- **Criteria generates the IDs** (session: uuid v5; installation: generated once
  and kept in `$CRITERIA_HOME`), so writing never needs a round trip.
- **`(installation_id, seq)` is the key.** It is the only thing that can
  deduplicate: in a real Claude Code transcript, 178 of ~345 lines had no
  `uuid`, and hook payloads carry no ID at all.
- **`source` separates formats.** Transcript lines have their own types
  (`user`, `assistant`, `attachment`, `system`, …), hooks theirs.
- **No coupling to Board or Orca.** We store what we see; each orchestrator
  contributes its grouping through `channel_sessions`.
- **Multi-user, done without touching `events`.** `workspaces` became
  `organizations` (`workspace_id` → `organization_id`), with `users`,
  `memberships(role)`, `api_tokens`, `device_codes` and `repositories`
  around it. An event's organization is its installation's
  ([organizations.md](organizations.md)).
- Borrowed from Vercel Board as ideas, not format: an append-only log, threads
  as the unit of a conversation, parent links, actor = principal + profile,
  versioned payloads, idempotency keys.

### Writing: the ingest API

Criteria doesn't write to Postgres: it sends raw events to `POST /v1/events`
on `server/`, which validates them with Zod, derives `source`, `type`,
`version`, `turn_id`, `call_id` and `captured_at`, and inserts them as
`criteria_writer`. Contract: [ingest-api.md](ingest-api.md).

### Reading a session

```sql
select e.captured_at, e.subagent_id, e.source, e.type, e.call_id, e.data
from events e
where e.session_id = $1
order by e.captured_at, e.seq;
```

The sessions it launched come from `sessions.parent_session_id`. The "chat"
(prompts, answers, tool calls) is a view that reads `data` by `source`, `type`
and `version`: when an agent's format changes, the view changes, not the data.
A channel (phase 4) is the same over every session in `channel_sessions`.

## Derived tables

Tables computed from `events` and from GitHub, to analyse finished features:
which sessions worked on which pull request, how much each try cost, and what
the agent needed to know. They can be recomputed at any time, so unlike
`events` the app (`criteria_writer`) may update and delete them.

| Table | One row per | Key |
|---|---|---|
| `session_refs` | hook event that carried git (`SessionStart`, each prompt): repo, branch, commit. Insert-only, written at ingest | `(installation_id, seq)` → `events` |
| `features` | pull request (merged, closed or open), synced from GitHub | `(repo, pr_number)` |
| `attempts` | try at a feature: the sessions that worked on one branch of one repo; `outcome` is `merged`, `closed`, `abandoned` or `in_progress`; `feature_id` is null until linked | `(repo, branch)` |
| `attempt_sessions` | session in an attempt | `(attempt_id, session_id)` |
| `embeddings` | vector of a subject (a feature's intent, an insight, a prompt) for one model, searched by cosine distance (pgvector, HNSW index); `kind` says what was embedded (`attempt`: intent + first prompt, for advise; `task`: intent + PR text, for grouping; later `insight`) and `text` is the exact text, so an unchanged text is not embedded again | `(subject_type, subject_id, model, kind)` |
| `groups` | node of the grouping tree (stage B): per repo and category, a root and its bisecting k-means children; `centroid`, `members`, Haiku `name`, `no_fit` attempt ids, `version` (bumped per rebuild). Node ids survive a rebuild | `id` |
| `group_members` | attempt in a node; an attempt is a member of every node on its path | `(group_id, attempt_id)` |
| `category_models` | the softmax classifier (TnT-LLM) of a repo: `model`, `labels`, `unsure_rate` of the last run | `repo` |

`insights` also carries the pipeline's columns: `node_id`, `source` (`legacy`,
`friction`, `pattern`, `contrast`), `deliver_kind` (`fact`, `ask`, `playbook`,
`done`), `steps`, `evidence_count`, `saving_usd`. Rows from before have
`source='legacy'`.

`repo` is `owner/name`. Vectors have 1024 dimensions.

`POST /v1/analysis/sync {repo, abandonAfterHours?}` (ingest token) fills
`features` from GitHub (`GITHUB_TOKEN`; public repositories work without it)
and recomputes `attempts`; GitHub refusing (private repo, rate limit) is a 502:

- every session seen on a branch (`session_refs`) belongs to that branch's
  attempt; a session that switched branches is in each;
- the default branch and a detached `HEAD` are not attempts;
- the latest pull request opened from the branch (same repo, not a fork)
  decides: merged → `merged`, closed → `closed`, open → `in_progress`;
- no pull request: `abandoned` once the branch has been quiet for
  `abandonAfterHours` (24 by default), `in_progress` until then.

Each sync also stores every attempt's **metrics** in `attempts.data.metrics`,
computed from Claude and Codex session events without an LLM
(`server/src/analysis/digest.ts`): the developer's prompts and interruptions,
tool calls and failed ones, Bash commands that failed more than once, tokens
(input, output, cache read/write; each message counted once), tokens spent
before the first edit, files read and edited, subagents, duration, and the
cost from [reported session totals or labeled estimates](insight-pipeline.md). `GET
/v1/analysis/attempts/:id/digest` returns the digest: the metrics plus each
turn's prompt and steps (tool, short input, OK or the failure), as JSON and as
the text the LLM steps read.

`POST /v1/analysis/insights {repo, force?}` (needs `ANTHROPIC_API_KEY`) runs
the LLM analysis (`server/src/analysis/insights.*`, prompts in
`insights.prompts.ts`):

1. **Each attempt** with a developer prompt, once per prompt version
   (`force` redoes them), with Claude Haiku 5.5 → `attempt_analyses`: its
   category (ux, endpoint, tests, data, infra, docs, other), the intent, which
   elements the **first** prompt carried (objective, location, pattern,
   expected behaviour, verification, constraints, scope) and what arrived late:
   facts the agent needed, from a later developer prompt or found by reading,
   running or failing, with how much work they cost.
2. **Each category** with two or more analysed attempts, with Claude Sonnet
   5.5 → `insights`: what, in that category, is there when attempts are cheap
   and missing when they're expensive. `repo` insights are facts to tell the
   agent; `intent` insights are what only the developer knows, phrased as "if
   the developer didn't say X, ask". Each has its evidence (attempts) and the
   savings. A category is synthesised again only when it has new analyses, no
   insights yet, or the run is forced; a new synthesis deactivates its
   previous insights.

`POST /v1/analysis/pipeline {repo, minSplit?, minLeaf?}` (needs
`VOYAGE_API_KEY`; names need `ANTHROPIC_API_KEY`) builds the grouping tree
(`server/src/pipeline/grouping/`): embeds each analysed attempt's task text
(intent + PR title and body) when it changed; trains the classifier once two
labels have 3 examples (Haiku's label stays when it is unsure); builds a tree
per category (`minSplit` 10, `minLeaf` 5) with ids inherited from the stored
one; names new or changed nodes with Haiku; replaces `groups` and
`group_members` in one transaction. It answers
`{categories: [{category, attempts, nodes, depth}], unsureRate, alarms:
{newCategory, noFit: [{nodeId, items}]}}`; `newCategory` is `unsureRate > 0.3`.

`GET /v1/analysis/insights?repo=owner/name` lists the active ones. With
`VOYAGE_API_KEY`, the same run embeds each analysed attempt (intent + first
prompt) into `embeddings`, which `POST /v1/advise` searches
([advise-api.md](advise-api.md)); every answer is logged in `advice_log`.

`POST /v1/analysis/replays {repo, experiment, model, runs[]}` stores the
results of a with/without comparison in `replay_runs` (the same task and
prompt run with and without advice; cost, turns, whether `make check` passed,
lines of code written, the session) and, optionally, an `evaluation` of the
result beyond `make check`: hidden acceptance tests passed, whether the
agent's own tests run under the repo's check, a blind pairwise judge's verdict
and the files touched. Re-uploading replaces.

The viewer's **Features** tab (`/ui`) shows, per repo: the comparisons
(medians; runs that wrote no code don't count, and each run opens its trace),
the active insights per category with their evidence (a **Side by side** player
replays a run without and a run with Criteria on one clock, like two terminal
panes, then shows each outcome and the savings), and every pull request
with its attempts, outcome, metrics and traces. pgvector comes with the
database image (`pgvector/pgvector:pg18`) and is enabled by a migration.

## Live notes

What agents write while they work, for the agents working on the same
repository in parallel ([live-notes.md](live-notes.md)). Short-lived by
design: they expire in a day (two weeks with `scope: repo`).

| Table | One row per | Key |
|---|---|---|
| `notes` | note: repo, organization, writer (installation, session, agent, user), kind, text (and its normalized form for duplicates), files, commit, branch, scope, counters (confirmations, refutations, rediscoveries), status, expiry, `rev` | `id`; `client_id` unique (the writer's id: retries are no-ops) |
| `note_votes` | vote of one session on one note (a rewrite by another session counts as a confirmation). Insert-only | `(note_id, voter)`, voter = `installation:session` |
| `note_deliveries` | note shown to one session: a later rewrite from a session that wasn't shown it is a rediscovery. Insert-only | `(note_id, installation_id, session_external)` |

`rev` comes from the sequence `notes_rev_seq` and every update takes a new
one, so a client pulls everything that changed (votes, refutations) with
`since=<cursor>`. The writer may update `notes` (its counters change in one
statement each); embeddings of notes live in `embeddings` with
`subject_type = 'note'`.

## Roadmap

| Phase | What | Done when |
|---|---|---|
| 1. Session trace | Capture Claude Code and Codex into Postgres, subagents inside the session. | Any session reads end to end: prompts, reasoning, tools, subagents, result. |
| 2. Session insights | Where time and tokens go, failing tools, retries, loops, denied permissions, missing context, prompt quality. Output: better prompts, CLAUDE.md, skills. | The analysis of a session is useful to whoever ran it. If this isn't, a channel's won't be either. |
| 3. More harnesses | Remote machines running Claude or Codex (Criteria in the image) and harnesses of their own like `pi` (an installer or adapter per harness, writing with its own `source`). | When needed. |
| 4. Channels | Group the sessions of several people and agents that worked in one Board channel. | A channel reads whole, across its sessions. |

### Why a channel's trace matters

In a channel the prompt is written by another agent, and both sides are
visible: what the sender knew and what the receiver understood. A single
session never shows that.

- **Quality of agent-to-agent requests:** compare what A asked with what B
  needed (did it ask back, redo work, fail, get reopened). It's phase 2's
  prompt analysis applied to prompts a machine wrote.
- **Learning which requests work:** across many channels, a request template
  that leads to success, to help generate prompts.
- **Coordination cost:** duplicated work, agents editing the same files,
  waiting, total cost per task.
- **Audit:** for a PR several agents produced, who did what and why.

Validating a request *before* it is sent is a later, real-time product. Board's
middleware, which sees a message before it's written, would be where it plugs
in.

**Linking to Board may not need a PR there.** Agents use Board through `vb post`
and `vb read`, which pass through our hooks: we see the channel and the message
ID it returns, so session ↔ channel ↔ message can be built on our side. A PR to
Board would make it explicit, e.g. a `criteria.session=<id>` label on each
message.

## Where agents run

| Kind | Example | criteria? |
|---|---|---|
| Local orchestrator | Orca, Claude Code subagents, several terminals | Works today: real Claude and Codex on the machine. |
| Remote machine running the CLI | GitHub Actions with Claude Code, a sandbox with `claude`, Claude Code in the cloud | Yes, when we control the image or setup. Mind ephemeral machines (below). |
| Harness of its own, over an API | Board's `swarm` template runs `pi` against AI Gateway; also LangGraph, OpenAI Agents SDK | No hooks: needs an installer or adapter per harness. |

## Open issues

Found by checking this design against real Claude Code 2.1.326 payloads. None
blocks the POC.

| Topic | What happens | What to do |
|---|---|---|
| Ephemeral machines | Criteria writes a local JSONL spool and uploads later. A sandbox or CI runner destroyed at the end loses whatever wasn't uploaded, and Claude's async hooks may not have finished when the machine dies. | A direct-write mode (to Postgres or an endpoint) for ephemeral machines, and a flush on `SessionEnd`/`Stop` that waits for the upload. |
| `/clear` | Starts a new `session_id` (`SessionStart` with `source: clear`) in the same terminal: one conversation splits into two sessions. | Check whether `CLAUDE_PID` stays the same, and link the two sessions. |
| Who is speaking | In a session launched by another agent, the "user prompt" was written by that agent, not a person. And the harness writes some prompts itself: a background subagent's result arrives as a `UserPromptSubmit` holding a `<task-notification>`. | Derive it in the view: harness notifications by their shape; with a parent → the parent; without → the installation's human. |
| Agent ↔ agent without spawning | Messages between sessions (SendMessage, Board) aren't parent → child and stay unlinked. | Keep it in `data` for the POC. If it's common: a `links` table, event → event. |
| `claude -p` child | Claude already exports `CLAUDE_CODE_SESSION_ID` to Bash, and `CLAUDE_ENV_FILE` exists (SessionStart can export variables to later Bash commands); unknown what reaches the child's hooks. | One real `claude -p` run from Bash. |
| Large outputs | Claude stores large tool outputs in `<session>/tool-results/` and the transcript only references them. | Check whether the hook's `tool_response` carries the full output; if not, Criteria loses them. |
| Subagents without a tool call | The harness starts some subagents without a Task call (`agent_type` empty). | Already supported: `subagent_id` doesn't depend on a tool call. |
| Codex | No real data: subagent IDs, rollout format, anything like `CLAUDE_ENV_FILE`. | Run it for real against criteria. |
| Order across machines | `captured_at` depends on each machine's clock. | `seq` is exact within an installation; across installations the clock is enough for now. |
| `turn_id` on transcript lines | Claude's `user` lines carry `promptId`, `assistant` lines don't. (Each tool call is its own `assistant` line, even in parallel, so one `call_id` per line holds.) | Criteria carries the last `promptId` it saw in each transcript file forward (kept with the read offset), or the view walks `parentUuid` back to the `user` line. |
| Codex's two call IDs | In code mode Codex's model calls `exec` (a JavaScript tool call, `call_…` in the rollout) and that script runs commands, each a hook call with its own `tool_use_id` (`exec-…`). Seen on codex-cli 0.174.0-alpha.17: the hook's call and the rollout's call are different calls, one inside the other, so `call_id` doesn't link them. | Link them in the view by turn and command (the hook's `tool_input.command` appears in the rollout's script), or ask Codex for the parent call ID. |
| Hook and transcript duplicates | One tool call arrives as a hook and as a transcript line. | Keep both; the view picks one source per thing. |
| Size and secrets | Hook payloads up to ~44 KB seen; `api-request-blob` lines and base64 images can be much larger. Everything may contain secrets, and orchestrators leave tokens in the environment. | Environment allowlist, retention, access, and blobs outside the database if needed. |

## Open decisions

- Linking `/clear` sessions: same conversation or not.
- Whether the POC writes straight to Postgres or keeps the JSONL spool and
  uploads it.
