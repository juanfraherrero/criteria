# AGENTS.md

Guidance for coding agents (Claude Code, Codex, …) working on **thought**. Codex reads this file; Claude Code reads it through CLAUDE.md.
Read it whole before changing anything. The team talks in Spanish; code,
comments, commits and docs are in English.

## What thought is

A single Go binary that records what coding agents do on a developer's machine.

1. `thought install` writes **hooks** into the agent's own config
   (Claude Code `settings.json`, Codex `hooks.json`).
2. The agent then runs `thought hook <agent>` on every event and pipes the
   event's JSON to stdin.
3. thought stores the event (full payload), plus the **new lines of the
   session transcript** (messages, tool calls and results, reasoning summaries),
   and for Codex a per-turn record (prompt → answer).

Goal: every session of every developer, Claude Code or Codex, ends up in a
database to be read and analysed later. **The database doesn't exist yet**:
records go to a local JSONL spool, and the Postgres code is written but
commented out (`internal/store/postgres.go`).

The install/release design copies `github.com/juanfraherrero/keep-in-secret`
(kis): goreleaser binaries, `install.sh` / `install.ps1` with checksum, release
on `v*` tags, CI on the three OSes.

## Code map

```
cmd/thought/main.go        CLI: install | uninstall | status | hook | version; agent registry init
cmd/thought/hook.go        `thought hook <agent>`: stdin → event.Record (+ transcript lines) → store;
                           for codex also codex.RecordTurn
internal/agent/agent.go    Agent interface (SettingsPath, Install, Uninstall, Installed,
                           TranscriptEvents) + registry (Register/Get/Names)
internal/agent/hooks/      shared hooks-file editing for both agents: Config{Name, Events},
                           BasicEvents(), Merge/Unmerge/InstalledEvents, IsThoughtCommand
                           (binary basename must be thought/thought.exe), atomic edit + backup
internal/agent/claude/     Claude Code: ~/.claude/settings.json ($CLAUDE_CONFIG_DIR), 15 events
internal/agent/codex/      Codex: ~/.codex/hooks.json ($CODEX_HOME), 11 events;
  record.go                  per-turn records under $THOUGHT_HOME/turns/<id>/
  context.go                 observed skills / MCP tools; instructions from the Codex transcript
  inventory.go               available skills + MCP servers from the local Codex app server
                             (unix socket $CODEX_HOME/app-server-control/app-server-control.sock,
                             websocket, 4 s deadline) — the repo's only external dependency
internal/event/            Record (kind "hook" | "transcript") built from hook stdin
internal/transcript/       incremental transcript reading: offsets in $THOUGHT_HOME/state,
                           only complete lines, restarts if the file shrank; Claude subagent
                           files under <session>/subagents/*.jsonl
internal/store/            Store interface; jsonl.go = temporary spool (TODO(db));
                           postgres.go = commented-out Postgres store + table schema
internal/settings/         JSON object that keeps key order (never reorder the user's files)
internal/lock/             cross-process file lock (hooks of one session run in parallel)
server/                    NestJS service in front of Postgres: owns the schema (Drizzle,
                           server/drizzle/), POST /v1/events (ingest, Zod-validated),
                           GET /health. Has its own AGENTS.md
docs/ingest-api.md         the ingest API contract thought's client follows
docs/testing.md            test rules for every PR, the catalog of every test, checks run by hand
scripts/test-catalog.mjs   CI check: the catalog lists exactly the tests in the code
deploy/                    compose.yaml (Postgres 18 + migrate job), initdb roles, smoke.sh,
                           README (local run, server setup, SSH deploy)
docs/storage-design.md     the schema, why, roadmap, open issues
install.sh / install.ps1   release installers (download, checksum, install, `thought install`)
.goreleaser.yaml           linux/darwin/windows × amd64/arm64 → thought_<os>_<arch>.{tar.gz,zip}
.github/workflows/         ci.yml (gofmt, vet, test on 3 OSes; goreleaser snapshot), release.yml
```

### Events registered

| Agent | Events | Sync/async |
|---|---|---|
| Claude Code | BasicEvents + PostToolUseFailure, PermissionDenied, Notification, StopFailure (15) | async (30 s) except SessionStart / SessionEnd (sync, 15 s) |
| Codex | BasicEvents (11): SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse, SubagentStart, SubagentStop, PreCompact, PostCompact, Stop, SessionEnd | **all sync** (timeouts 3–60 s): the turn records rely on ordered delivery |

### $THOUGHT_HOME (default ~/.thought)

```
events.jsonl                 spool: one JSON record per line (hook payloads + transcript lines)
errors.log                   every hook error (hooks can't report them any other way)
state/<hash>.offset          how far each transcript was read
turns/<id>/prompt-submitted.v2.json        Codex: prompt, model, available skills/MCP
turns/<id>/usage.json                      Codex: tools/skills observed during the turn
turns/<id>/prompt-answer.v1.<id>.json      Codex: answer, parent_id = prompt's event_id
```

## Rules that must not break

- **A hook never prints to stdout and always exits 0.** Claude Code and Codex
  inject a SessionStart / UserPromptSubmit hook's stdout into the model's
  context, Codex rejects plain stdout on Stop, and a non-zero exit is shown to
  the user (exit 2 can block the action). Errors go to `errors.log`.
- **Hooks must be fast.** Codex SessionEnd has at most 3 s. Sync hooks make the
  agent wait.
- **Never reorder or drop the user's config.** Install/uninstall touch only
  thought's own handlers (recognised by command), keep every other key and hook
  in order, back the file up first, and are idempotent.
- **The Go side doesn't talk to the database yet.** The database exists
  (`deploy/`, schema in `server/drizzle/`), but `internal/store/postgres.go`
  stays commented out: hooks will send events to the ingest API in
  `server/` (docs/ingest-api.md), not to Postgres. The Go client is next. The JSONL spool is temporary and marked
  `TODO(db)`; don't build features on its format.
- **Schema changes are migrations** in `server/drizzle/`, never edits to an
  applied one (see server/AGENTS.md). `events` is append-only.
- **Tests never touch the real `~/.claude`, `~/.codex` or `~/.thought`.** Use a
  temp HOME (`HOME`/`USERPROFILE`), clear `CLAUDE_CONFIG_DIR`, `CODEX_HOME`,
  `THOUGHT_HOME`, and run child processes with that environment (in shell:
  `env -i HOME=… PATH=…`). On macOS resolve temp paths (`pwd -P`,
  `filepath.EvalSymlinks`): thought writes the resolved binary path into hooks.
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
  (`thought install --thinking-summaries`). `claude -p` ignores that setting and
  needs the hidden flag `--thinking-display summarized`.

**Codex** (docs: learn.chatgpt.com/docs/hooks)
- Hooks only run after the user **trusts them in `/hooks`** (trust is per hook
  hash; its storage isn't documented, so thought can't pre-trust).
  `codex exec --dangerously-bypass-hook-trust` runs them for one invocation.
- Stdin adds `model`, `turn_id`; subagent hooks use the parent `session_id`;
  SubagentStop has `agent_transcript_path`.
- SessionEnd: always sync, 1 s default, 3 s max. Up to 8 async hooks at once.
- Transcript (rollout) lines are `{timestamp, type, payload}`, a different
  format from Claude's; thought stores lines raw.

## Build, test, release

Server and database: see deploy/README.md (`cd server && npm ci && npm test`;
Postgres with `docker compose -f deploy/compose.yaml …`).

```sh
make build        # bin/thought
make test         # gofmt check, go vet, go test ./...
make install AGENT=codex   # go install + thought install --agent $(AGENT)
```

- CI must be green on Linux, macOS and Windows before merging.
- Release: `git tag vX.Y.Z && git push origin vX.Y.Z` → goreleaser publishes.
  **No release has been published yet; publishing one needs the team's explicit OK.**
- The repo is private: `install.sh` / `install.ps1` can't download releases
  without auth until it's public (`go install` or `gh release download` meanwhile).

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

## Current state (2026-12-13)

- `main` = PR #1 (installer, Claude Code) + PR #3 (shared hooks, Codex, turn records).
- **PR #2** (`feat/codex-and-e2e`) is open and conflicts with `main`: it was
  written in parallel with #3 and also adds Codex. **Decision: take only its
  test pipeline onto `main`, without changing the Claude/Codex code that #3
  brought.** Its tests:
  - `e2e/` (go test): builds the binary, runs it in a fake HOME as the agents
    do; installed hooks vs golden files, idempotent install, uninstall restores,
    replay of a Claude and a Codex session with parallel hooks (every event and
    transcript line stored exactly once), 40 concurrent hooks, garbage input.
  - `e2e/installer/`: `install.sh` / `install.ps1` against the release archives
    served locally (`THOUGHT_BASE_URL`); CI on macOS, Windows, Ubuntu and
    ubuntu/debian/fedora/alpine containers.
  - `e2e/agents/run.sh claude|codex`: one real session (manual / workflow_dispatch;
    needs ANTHROPIC_API_KEY / OPENAI_API_KEY).
  When porting them, expectations must follow `main`'s behaviour (11 Codex
  events, no agent auto-detection), not PR #2's.
- Gaps those tests found on `main` (not fixed; each needs its own decision/PR):
  - Codex subagent transcripts are not read: `agent_transcript_path` is ignored.
  - `thought install` with no `--agent` always installs Claude Code hooks, even
    on a Codex-only machine.
- Codex has never been run for real against thought here (no Codex on the
  maintainer's machine); its e2e fixture is synthetic, built from the docs.

## Future: to analyse, not to change now

- **Codex hooks sync vs async.** All Codex hooks are sync so turn records see
  events in order. Risk: Codex waits for thought on every prompt (UserPromptSubmit
  may spend up to 4 s querying the app server), every tool call (5 s timeout)
  and Stop. Analyse the latency and failure impact (slow disk, lock contention,
  app server down) and options such as sync only for UserPromptSubmit and Stop.
- Enable Postgres (`internal/store/postgres.go`) and remove the JSONL spool.
  The proposed schema, roadmap and open issues are in
  [docs/storage-design.md](docs/storage-design.md); it supersedes the schema
  in `postgres.go`'s comment.
- First release and the installers tested against it.
