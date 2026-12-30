# AGENTS.md

Guidance for coding agents (Claude Code, Codex, …) working on **Criteria**. Codex reads this file; Claude Code reads it through CLAUDE.md.
Read it whole before changing anything. The team talks in Spanish; code,
comments, commits and docs are in English.

## What Criteria is

A single Go binary that records what coding agents do on a developer's machine.

1. `criteria install` writes **hooks** into the agent's own config
   (Claude Code `settings.json`, Codex `hooks.json`).
2. The agent then runs `criteria hook <agent>` on every event and pipes the
   event's JSON to stdin.
3. Criteria stores the event (full payload), plus the **new lines of the
   session transcript** (messages, tool calls and results, reasoning summaries),
   and for Codex a per-turn record (prompt → answer).

Goal: every session of every developer, Claude Code or Codex, ends up in a
database to be read and analysed later. Hooks append records to a local spool
(the outbox), and `criteria flush`, started in the background, sends them to
the ingest API in `server/`, which stores them in Postgres
(docs/ingest-api.md, docs/storage-design.md).

The install/release design copies `github.com/juanfraherrero/keep-in-secret`
(kis): goreleaser binaries, `install.sh` / `install.ps1` with checksum, release
on `v*` tags, CI on the three OSes.

## Code map

```
cmd/criteria/main.go        CLI: install | uninstall | status | hook | version; agent registry init
cmd/criteria/eval.go        `criteria eval`: flag wiring only (docs/eval.md)
cmd/criteria/login.go       `criteria login` (device flow → personal token, organization, user in config.json) and `logout`
cmd/criteria/server.go      saving the server: `GET /v1/me` says who the token is; no token → login
cmd/criteria/up.go          `criteria up` / `down`: a local server in Docker (embedded deploy/compose.yaml +
                           initdb, generated ~/.criteria/server/.env, Compose project `criteria-up`,
                           release image from GHCR or a build of the release's source), its token, the agents
deploy/embed.go             embeds compose.yaml and initdb/*.sh for `criteria up`
cmd/criteria/analyze.go     `criteria analyze`: POST /v1/analysis/sync, /v1/analysis/insights, then /v1/analysis/pipeline
                           for the current repo, prints a summary and the UI link; analyze_harness.go: on a
                           server without API keys, answers its model calls with the local agent
internal/harness/          that agent: `claude -p --json-schema` or `codex exec`, empty temp dir, no tools,
                           CRITERIA_RECORD=0 (hooks record nothing for these runs)
cmd/criteria/hook.go        `criteria hook <agent>`: stdin → event.Record (+ transcript lines) → store;
                           for codex also codex.RecordTurn
internal/agent/agent.go    Agent interface (SettingsPath, Install, Uninstall, Installed,
                           TranscriptEvents) + registry (Register/Get/Names)
internal/agent/hooks/      shared hooks-file editing for both agents: Config{Name, Events},
                           BasicEvents(), Merge/Unmerge/InstalledEvents, IsCriteriaCommand
                           (binary basename must be criteria/criteria.exe), atomic edit + backup
internal/agent/claude/     Claude Code: ~/.claude/settings.json ($CLAUDE_CONFIG_DIR), 15 events
internal/agent/codex/      Codex: ~/.codex/hooks.json ($CODEX_HOME), 11 events;
  record.go                  per-turn records under $CRITERIA_HOME/turns/<id>/
  context.go                 observed skills / MCP tools; instructions from the Codex transcript
  inventory.go               available skills + MCP servers from the local Codex app server
                             (unix socket $CODEX_HOME/app-server-control/app-server-control.sock,
                             websocket, 4 s deadline) — the repo's only external dependency
internal/event/            Record (kind "hook" | "transcript") built from hook stdin
internal/transcript/       incremental transcript reading: offsets in $CRITERIA_HOME/state,
                           only complete lines, restarts if the file shrank; Claude subagent
                           files under <session>/subagents/*.jsonl
internal/store/            Store interface; jsonl.go = the spool, Criteria's outbox (seq per record)
internal/config/           server URL, token, organization, user (config.json), installation ID (reset on a new organization)
internal/sender/           `criteria flush`: sends the spool to the ingest API in batches, empties it
internal/gitref/           repo (owner/name of origin), branch, commit of a directory; sent with
                           SessionStart and UserPromptSubmit hooks (server: session_refs)
internal/advise/           Claude and Codex UserPromptSubmit: asks POST /v1/advise (5 s max) what the agent
                           should know, printed as additionalContext (docs/advise-api.md)
internal/notes/            live notes (docs/live-notes.md): local index + per-session state under
                           $CRITERIA_HOME/notes, relevance Score, Deliver (hooks), Write/Search/Vote,
                           Sync with /v1/notes (run by `criteria flush`)
cmd/criteria/mcp.go        `criteria mcp`: MCP stdio server with criteria_note_write/search/vote;
                           mcp_install.go registers it via `claude mcp add` / `codex mcp add`
cmd/criteria/note.go       `criteria note write|search|vote|list`: the same tools from a shell
internal/eval/             `criteria eval`: seed client, worktrees at the base commit, shadow runner
                           (injectable executor), hidden tests, upload to /v1/analysis/replays
internal/settings/         JSON object that keeps key order (never reorder the user's files)
internal/lock/             cross-process file lock (hooks of one session run in parallel)
server/                    NestJS service in front of Postgres: owns the schema (Drizzle,
                           server/drizzle/), POST /v1/events (ingest, Zod-validated),
                           POST /v1/analysis/sync (GitHub PRs → features, sessions → attempts),
                           GET /v1/eval/seed/:sessionId (what `criteria eval` replays),
                           GET /health, /v1/me, /v1/auth/device*. Has its own AGENTS.md
server/src/auth/           organizations, users, memberships, API tokens, repository ownership,
                           device codes, GitHub OAuth; ApiTokenGuard + Principal on every request
server/src/admin.ts        the server's admin CLI (node dist/admin.js): orgs, members, tokens, repos
docs/organizations.md      organizations → repositories → sessions, tokens, login, GitHub sign-in, security
docs/ingest-api.md         the ingest API contract Criteria's client follows
docs/advise-api.md         the advise API contract (context for a prompt)
docs/eval.md               `criteria eval`: shadow runs with and without advice, env vars, cost
docs/insight-pipeline.md   the insight pipeline: stages (group, complexity, extract, deliver), their pure cores
docs/testing.md            test rules for every PR, the catalog of every test, checks run by hand
docs/backlog.md            everything pending: fixes, checks, decisions
scripts/test-catalog.mjs   CI check: the catalog lists exactly the tests in the code
deploy/                    setup.sh (one-step self-host), compose.yaml (Postgres 18 with pgvector, API,
                           migrate job, Caddy for HTTPS), initdb roles, smoke.sh, README
docs/storage-design.md     the schema, why, roadmap, open issues
install.sh / install.ps1   release installers (download, checksum, install, `criteria install`;
                           `sh -s -- up` / CRITERIA_UP=1 run `criteria up` instead)
.goreleaser.yaml           linux/darwin/windows × amd64/arm64 → criteria_<os>_<arch>.{tar.gz,zip}
.github/workflows/         ci.yml (gofmt, vet, test on 3 OSes; goreleaser snapshot), release.yml
                           (binaries + the server image on GHCR), deploy.yml (disabled: test VPS retired)
```

### Events registered

| Agent | Events | Sync/async |
|---|---|---|
| Claude Code | BasicEvents + PostToolUseFailure, PermissionDenied, Notification, StopFailure (15) | async (30 s) except SessionStart / SessionEnd / UserPromptSubmit (sync, 15 s) and PostToolUse (sync, 5 s: delivers live notes) |
| Codex | BasicEvents (11): SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse, SubagentStart, SubagentStop, PreCompact, PostCompact, Stop, SessionEnd | **all sync** (timeouts 3–60 s): the turn records rely on ordered delivery |

### $CRITERIA_HOME (default ~/.criteria)

```
events.jsonl                 spool: one JSON record per line (hook payloads + transcript lines)
errors.log                   every hook error (hooks can't report them any other way)
state/<hash>.offset          how far each transcript was read
turns/<id>/prompt-submitted.v2.json        Codex: prompt, model, available skills/MCP
turns/<id>/usage.json                      Codex: tools/skills observed during the turn
turns/<id>/prompt-answer.v1.<id>.json      Codex: answer, parent_id = prompt's event_id
notes/index.json             live notes: cached notes per repo, server cursors, queued votes/deliveries
notes/sessions/<hash>.json   live notes: per session repo, first prompt, files touched, notes shown
```

## Rules that must not break

- **A hook never prints to stdout and always exits 0.** Claude Code and Codex
  inject a SessionStart / UserPromptSubmit hook's stdout into the model's
  context, Codex rejects plain stdout on Stop, and a non-zero exit is shown to
  the user (exit 2 can block the action). Errors go to `errors.log`. The one
  exception is context for Claude and Codex: one JSON object with
  `hookSpecificOutput.additionalContext`, or nothing, on SessionStart and
  UserPromptSubmit (advice from `internal/advise`, live-note instructions)
  and PostToolUse (live notes from `internal/notes`, docs/live-notes.md).
- **Hooks must be fast.** Codex SessionEnd has at most 3 s. Sync hooks make the
  agent wait.
- **Never reorder or drop the user's config.** Install/uninstall touch only
  Criteria's own handlers (recognised by command), keep every other key and hook
  in order, back the file up first, and are idempotent.
- **Criteria never talks to Postgres.** Hooks append to the spool; a detached
  `criteria flush` sends it to the ingest API in `server/`
  (docs/ingest-api.md). A hook never waits for the network, except the
  UserPromptSubmit of Claude and Codex asking `POST /v1/advise`: at most 5 s, after the record is
  spooled, and any failure means no advice (`CRITERIA_ADVISE=0` turns it off). Without
  `--server`, records stay in the spool. Live notes never use the network in
  a hook: hooks read the local index (`~/.criteria/notes/`) and `criteria flush`
  syncs it (`CRITERIA_NOTES=0` turns them off). A record's `seq` is its identity on
  the server: never reuse one.
- **Schema changes are migrations** in `server/drizzle/`, never edits to an
  applied one (see server/AGENTS.md). `events` is append-only; the derived
  tables (`features`, `attempts`, `embeddings`, …) are recomputable and may be
  updated (docs/storage-design.md → Derived tables).
- **Tests never touch the real `~/.claude`, `~/.codex` or `~/.criteria`.** Use a
  temp HOME (`HOME`/`USERPROFILE`), clear `CLAUDE_CONFIG_DIR`, `CODEX_HOME`,
  `CRITERIA_HOME`, and run child processes with that environment (in shell:
  `env -i HOME=… PATH=…`). On macOS resolve temp paths (`pwd -P`,
  `filepath.EvalSymlinks`): Criteria writes the resolved binary path into hooks.
- The records contain everything the agent saw (prompts, file contents,
  command output, secrets). Treat the spool and turn files as sensitive.

## Agent facts worth knowing

**Claude Code**
- Hook stdin: `session_id`, `transcript_path`, `cwd`, `hook_event_name`,
  `prompt_id`, `permission_mode`, plus per-event fields (`tool_name`,
  `tool_input`, `tool_response`, `tool_use_id`, `prompt`, `last_assistant_message`…).
- Transcript: `~/.claude/projects/<cwd-slug>/<session>.jsonl`; subagents in
  `<session>/subagents/agent-<id>.jsonl`.
- Reasoning is encrypted; only **summaries** are readable. Interactive sessions
  send `thinking.display: "summarized"` only with `"showThinkingSummaries": true`
  (`criteria install --thinking-summaries`). `claude -p` ignores that setting and
  needs the hidden flag `--thinking-display summarized`.

**Codex** (docs: learn.chatgpt.com/docs/hooks)
- Hooks only run after the user **trusts them in `/hooks`** (trust is per hook
  hash; its storage isn't documented, so Criteria can't pre-trust).
  `codex exec --dangerously-bypass-hook-trust` runs them for one invocation.
- Stdin adds `model`, `turn_id`; subagent hooks use the parent `session_id`;
  SubagentStop has `agent_transcript_path`.
- SessionEnd: always sync, 1 s default, 3 s max. Up to 8 async hooks at once.
- A `UserPromptSubmit` hook may add context: JSON
  `hookSpecificOutput.additionalContext` on stdout (Criteria's advice). `Stop`
  expects JSON; plain stdout is invalid there. Default hook timeout 600 s.
- Transcript (rollout) lines are `{timestamp, type, payload}`, a different
  format from Claude's; Criteria stores lines raw.

## Build, test, release

Server and database: see deploy/README.md (`cd server && npm ci && npm test`;
Postgres with `docker compose -f deploy/compose.yaml …`).

```sh
make build        # bin/criteria
make test         # gofmt check, go vet, go test ./...
make install AGENT=codex   # go install + criteria install --agent $(AGENT)
```

- CI must be green on Linux, macOS and Windows before merging.
- Release: `git tag vX.Y.Z && git push origin vX.Y.Z` → goreleaser publishes.
  **Publishing one needs the team's explicit OK.**
- The repo is public: `install.sh` / `install.ps1` download the latest release.

## How we work

- Every change goes through a branch and a PR against `main`; never push to
  `main` directly. Merges are done by the team, not by agents.
- Small PRs with a test plan (the PR template has it). A behaviour change
  comes with a test that fails without it.
- **[docs/testing.md](docs/testing.md) is the test catalog every PR meets:**
  each automated test is listed there with what it guarantees, and CI's
  `test-catalog` job fails when a test is missing from it or a row's test is
  gone. Checks that can't be automated (real agent sessions, deploys) are
  recorded there too, with date, versions and result.
- Don't change agent behaviour (event lists, sync/async, turn records) as a
  side effect of another task: propose it in its own PR.

## Current state (2026-12-29)

- **Organizations** (docs/organizations.md): every session, repository and
  derived row belongs to one organization; `criteria` authenticates with a
  personal token from `criteria login`; the UI signs in with GitHub, a token
  or the master password and scopes every query to the organization. No
  shared token: a server that sets `INGEST_TOKEN` refuses to start.
  `deploy/setup.sh` self-hosts in one step (Caddy for HTTPS).

- `main` has the whole pipeline: hooks → spool (seq per record) → detached
  `criteria flush` → ingest API (`server/`, `POST /v1/events`) → Postgres.
  PRs #5 (schema, server, deploy), #6 (ingest API), #7 (test catalog),
  #8 (Go client), #9 (Codex fixes).
- The quickest start is `criteria up` (a server on the developer's machine).
  The old test VPS was emptied on 2026-12-30 and its Deploy workflow disabled.
- Verified for real: Claude Code sessions with parallel, nested and background
  subagents; Codex sessions (codex-cli 0.174.0-alpha.17) sending to the test
  server. Records in docs/testing.md → "Checks run by hand".
- **PR #2** (`feat/codex-and-e2e`) is still open and conflicts with `main`.
  Decision: port only its test pipeline (`e2e/`, `e2e/installer/`,
  `e2e/agents/`), with expectations from `main`'s behaviour (11 Codex events,
  no agent auto-detection), not PR #2's.
- **Everything pending is in [docs/backlog.md](docs/backlog.md).**

## Future: to analyse, not to change now

- **Codex hooks sync vs async.** All Codex hooks are sync so turn records see
  events in order. Risk: Codex waits for Criteria on every prompt (UserPromptSubmit
  may spend up to 4 s querying the app server), every tool call (5 s timeout)
  and Stop. Analyse the latency and failure impact (slow disk, lock contention,
  app server down) and options such as sync only for UserPromptSubmit and Stop.
- The schema's roadmap and open issues: [docs/storage-design.md](docs/storage-design.md).
- The full list of pending work: [docs/backlog.md](docs/backlog.md).
