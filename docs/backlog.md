# Backlog

Everything known to be pending, in one place: what to fix, what to check,
what to decide. The detail lives in the linked docs; this list says what and
why. Update it in the PR that closes an item (delete the row) or finds a new
one (add it).

Last reviewed: 2026-12-13.

## Next

| Item | Why | Where |
|---|---|---|
| `install.sh` / `install.ps1` can't install Codex alone | They run `criteria install` with no `--agent`, which installs **Claude** hooks: on a Codex-only machine, or one where Claude must stay unconnected, the installer does the wrong thing. Add an agent choice (e.g. `CRITERIA_AGENT=codex`) and `--server`/`--token` passthrough | `install.sh`, `install.ps1` |
| `criteria install` with no `--agent` always picks Claude | Same root as above, for the CLI | `cmd/criteria/main.go` |
| First release | `install.sh` downloads a release and none exists; the repo is private, so it can't download without auth either. Until then installs are `go install` / `make install`. Publishing needs the team's OK | AGENTS.md → Build, test, release |
| TLS for the ingest API | The test server takes events over plain HTTP: prompts, file contents and secrets travel in the clear. Fine for test data only. Needs a domain (Caddy + DNS-01, or Cloudflare Tunnel; 80/443 are IceWarp's on the test server) | [deploy/README.md](../deploy/README.md#reaching-the-api) |

## Advice (context for a prompt)

| Item | Why | Where |
|---|---|---|
| Tune `ADVISE_MIN_SIMILARITY` | 0.35 comes from a handful of prompts on the demo repo: recheck with `advice_log` on real prompts | [advise-api.md](advise-api.md) |
| Advice for Codex | Codex's `UserPromptSubmit` output format for added context isn't checked yet | `internal/agent/codex` |
| Measure the prompt hook's wait | It's now sync: git (≤ 0.5 s) + the request (≤ 5 s). Measure on real sessions | [advise-api.md](advise-api.md) |
| Check Codex advice in a real session | Codex's docs say `UserPromptSubmit` stdout JSON `additionalContext` is added as developer context, and criteria now prints it, but it was only tested with a fake server (the real `codex` was not run). Verify with a trusted hook, and that the block appears in the rollout | [advise-api.md](advise-api.md) |
| Advice for subagents | The advice goes to a session's first prompt only. An orchestrator's first prompt ("hand these issues to subagents") rarely matches a task, and each subagent's prompt (its Agent call) never reaches `UserPromptSubmit`, so the subagents doing the work get nothing. `SubagentStart` can return `additionalContext` (tested), but its payload has no prompt: match on the Agent call's prompt from `PreToolUse` (pairing by order is unsafe in parallel), or advise the orchestrator's prompt per issue | `internal/advise`, [advise-api.md](advise-api.md) |
| Recheck the Claude price table | Subagent attempts' cost is estimated from tokens (`CLAUDE_PRICES`, list prices, cache writes at 1.25x input, Haiku 5.5's long-prompt rate ignored). Update when prices change or a model is added | `server/src/analysis/pricing.ts` |
| Recheck the Codex price table | `analysis/pricing.ts` estimates cost from list prices; models the pricing page no longer lists use older published prices. Update when OpenAI changes them or Codex adds a model | [insight-pipeline.md](insight-pipeline.md) |

## Codex

| Item | Why | Where |
|---|---|---|
| Link Codex's hook calls to its rollout calls | In code mode the model calls `exec` (a JavaScript tool call, `call_…` in the rollout) and the script runs commands, each a hook call with its own `tool_use_id` (`exec-…`): two calls, one inside the other, so `call_id` doesn't link them. Link by turn + command, or find a parent ID in Codex's payloads | [storage-design.md](storage-design.md#open-issues) |
| Test Codex subagents | `codex exec` doesn't delegate, so no Codex subagent has been captured yet. Needs an interactive session that spawns one; check `SubagentStart`/`SubagentStop` and `agent_transcript_path` | [testing.md](testing.md#not-tested-yet) |
| Codex subagent transcripts aren't read | `agent_transcript_path` (SubagentStop) is ignored, so a Codex subagent's own transcript wouldn't be sent | `internal/agent/codex`, AGENTS.md |
| Measure how long Codex waits on Criteria | Codex runs every hook synchronously (timeouts 3–60 s); UserPromptSubmit may spend up to 4 s querying the app server. The sender is detached, but the hook itself is unmeasured. Measure, then decide whether some hooks can be async | AGENTS.md → Future |
| Codex Go code has no unit tests | `internal/agent/codex` (install, inventory, context) is covered by one synthetic test | [testing.md](testing.md#not-tested-yet) |

## Claude Code

| Item | Why | Where |
|---|---|---|
| `/clear` splits a conversation | It starts a new `session_id` in the same terminal. Check whether `CLAUDE_PID` stays the same and link the two sessions | [storage-design.md](storage-design.md#open-issues) |
| `claude -p` launched from Bash | A child session isn't linked to its parent. `CLAUDE_CODE_SESSION_ID` is exported to Bash and `CLAUDE_ENV_FILE` exists: check what reaches the child's hooks, then fill `parent_session_id` | [storage-design.md](storage-design.md#open-issues) |
| Large tool outputs | Claude keeps big outputs in `<session>/tool-results/` and the transcript only references them. Check whether the hook's `tool_response` has them whole; if not, Criteria loses them | [storage-design.md](storage-design.md#open-issues) |
| "Who is speaking" | A prompt in a child session was written by its parent agent; a `<task-notification>` prompt by the harness. Derive the speaker in the read view | [storage-design.md](storage-design.md#open-issues) |

## Server and data

| Item | Why | Where |
|---|---|---|
| A token per installation | One shared `INGEST_TOKEN` today. Use `installations.write_token_hash` through `@nestjs/authentication`'s API keys | [ingest-api.md](ingest-api.md#not-yet) |
| Rate limiting | `@nestjs/throttler` on `/v1/events` | [ingest-api.md](ingest-api.md#not-yet) |
| Ephemeral machines | The sender runs detached after each hook; a CI runner or sandbox destroyed right after the last hook can lose the unsent tail. Add a flush on `SessionEnd` that waits, or a direct-send mode | [storage-design.md](storage-design.md#open-issues) |
| Backups | None yet on the test server (a `pg_dump` command is in the deploy README) | [deploy/README.md](../deploy/README.md#not-done-yet) |
| Size, retention, partitioning | `events` isn't partitioned; large payloads (`api-request-blob`, base64 images) stay in Postgres. Partition by `captured_at`, set retention, move blobs to object storage | [storage-design.md](storage-design.md#open-issues) |
| Eval of a subagent's attempt | `criteria eval` seeds from a session (`GET /v1/eval/seed/:sessionId`): for an attempt made by one subagent it needs the subagent's prompt and its branch's base, not the orchestrator's first prompt | `server/src/eval/` |
| Read views | The "chat" view per session, the subagent tree (from Agent calls), and picking one source when a hook and a transcript line say the same thing | [storage-design.md](storage-design.md#reading-a-session) |

## Tests

| Item | Why | Where |
|---|---|---|
| Port PR #2's e2e suite | The built binary in a fake HOME, parallel hooks, installers on several OSes. Agreed to port it onto `main`, with expectations from `main`'s behaviour | AGENTS.md → Current state |
| `internal/agent/hooks` has no tests of its own | Covered only through the Claude tests | [testing.md](testing.md#not-tested-yet) |

## Later (roadmap)

Phase 2, insights per session; phase 3, more harnesses (remote images, `pi`);
phase 4, channels from Board/Orca: [storage-design.md](storage-design.md#roadmap).
