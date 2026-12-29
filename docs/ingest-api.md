# Ingest API

How Criteria's hooks send events to the server (`server/src/ingest/`). The
storage behind it: [storage-design.md](storage-design.md).

## Idea

Criteria sends hook input, transcript lines, Codex turn records and Codex
usage snapshots. The server picks the source, its type and
version, and extracts `turn_id`, `call_id` and `captured_at`. When Claude Code
or Codex change their format, a server deploy fixes it; Criteria on every
machine doesn't change.

## `POST /v1/events`

```http
POST /v1/events
Authorization: Bearer <API token>
Content-Type: application/json
```

The token is a personal API token (`crt_…`, from `criteria login`) or, on
old setups, the shared `INGEST_TOKEN` (the `default` organization). The batch
lands in the token's organization: the installation registers there on its
first batch and stays (another organization's token gets 409), and each
`git.repo` nobody owns yet is claimed by the rules in
[organizations.md](organizations.md#how-a-repository-joins-an-organization).

```json
{
  "installation": { "id": "8d0c…-uuid", "host": "laptop", "osUser": "dev", "thoughtVersion": "0.2.0" },
  "events": [
    {
      "seq": 41,
      "agent": "claude",
      "kind": "hook",
      "sessionId": "935ffe54-…",
      "readAt": "2026-12-13T01:33:35.912606Z",
      "payload": { "session_id": "935ffe54-…", "hook_event_name": "PreToolUse", "tool_use_id": "toolu_…", "…": "…" }
    },
    {
      "seq": 42,
      "agent": "claude",
      "kind": "transcript",
      "sessionId": "935ffe54-…",
      "subagentId": "a9471851856017bd4",
      "turnId": "004c3c2c-…",
      "readAt": "2026-12-13T01:33:36.100Z",
      "file": "/Users/…/subagents/agent-a9471851856017bd4.jsonl",
      "payload": { "type": "assistant", "timestamp": "…", "message": { "…": "…" } }
    }
  ]
}
```

### Envelope (strict: an unknown or malformed field is a 400 for the whole request)

| Field | Rule | Meaning |
|---|---|---|
| `installation.id` | UUID | the installation ID, generated once and kept in `$CRITERIA_HOME` |
| `installation.host`, `.osUser` | ≤ 255 chars | where it runs |
| `installation.thoughtVersion` | ≤ 64 chars | Criteria client version. This key is part of the v1 contract. |
| `events` | 1 to 500, `seq` unique within the batch | |
| `seq` | integer ≥ 0 | assigned by Criteria, increasing per installation. `(installation.id, seq)` is the event's identity: resending it stores nothing twice |
| `agent` | `claude` \| `codex` | |
| `kind` | `hook` \| `transcript` \| `turn` \| `usage` | Only Codex sends `turn` and `usage` records. Deploy the server before the client. |
| `sessionId` | 1–200 chars | the agent's own session_id |
| `subagentId` | optional | for a subagent's transcript lines (from the file name) |
| `turnId` | optional | the last prompt id Criteria saw in that transcript: Claude's assistant lines carry none |
| `readAt` | ISO 8601 date-time with offset | when Criteria read it; `captured_at` falls back to it |
| `file` | optional, ≤ 1024 chars | the transcript a line came from |
| `git` | optional: `{repo?, branch?, commit?}` (≤ 300, 300, 64 chars) | where the session stood in git, sent on `SessionStart` and `UserPromptSubmit` hooks; stored in `session_refs` (an older server refuses it: deploy the server first) |
| `eval` | optional: `{of, side}` (`of` ≤ 200 chars, `side` `with` or `without`) | marks a session replayed for an evaluation: the original session's id and the side; sent on `SessionStart` and `UserPromptSubmit` hooks when `CRITERIA_EVAL_OF` and `CRITERIA_EVAL_SIDE` are set; stored in the session's `data.eval` (sessions are insert-only, so a session already stored keeps its data; an older server refuses the field) |
| `payload` | any JSON | Stored whole. The client sends only two fields from the Codex usage response. |

Request body: at most 10 MB (413 above). Criteria splits larger sends into
several batches.

### Payload (per source: an invalid event is rejected alone)

| agent.kind | Source | Requires | Extracts |
|---|---|---|---|
| `claude.hook` | `claude.hook@1` | `hook_event_name`, `session_id` = envelope's | type, turn (`prompt_id`), call (`tool_use_id`), subagent (`agent_id`) |
| `claude.transcript` | `claude.transcript@1` | object with `type`; `timestamp` a date-time if present | type, turn (`promptId`, else the hint), call (`toolUseID` or the line's `tool_use` / `tool_result`), subagent (`agentId`), captured_at (`timestamp`) |
| `codex.hook` | `codex.hook@1` | `hook_event_name`, `session_id` = envelope's | type, turn (`turn_id`), call (`tool_use_id` or `call_id`) |
| `codex.transcript` | `codex.rollout@1` | `timestamp`, `type` | type, turn and call from `payload`, captured_at |
| `codex.turn` | `codex.turn@1` | `event_id`, `harness: "codex"`, `session_id` = envelope's, `submission_id`, `received_at` | type (`prompt-submitted` / `prompt-answer`), turn, captured_at |
| `codex.usage` | `codex.usage@1` | `threadId` equal to `sessionId`, `nativeUsageUsdMicros` a nonnegative safe integer | `cost-state`, captured_at from `readAt` |

After Codex `Stop` and `SessionEnd`, the detached process calls
[`account/usage/read`](https://github.com/openai/codex/blob/main/codex-rs/app-server/src/request_processors/account_processor.rs)
with the session ID as `threadId` through the local app server socket.
The five-second deadline includes connection setup. Only the matching
`threadUsage.threadId` and `threadUsage.nativeUsageUsdMicros` go to the spool.
An unavailable socket, missing amount or failed lookup adds no record.
Account totals, credit estimates and estimated dollars stay out of this event.

Schemas are loose: they require what the server extracts and keep everything
else. A subagent id in the payload that contradicts the envelope's is an issue.

### Answer

`200` with what happened to each event:

```json
{ "accepted": 118, "duplicates": 2, "rejected": [{ "seq": 41, "issues": ["payload.hook_event_name: Invalid input: expected string, received undefined"] }] }
```

- `accepted`: stored now. `duplicates`: valid, already stored (a retry).
  `rejected`: not stored, with why.
- The batch is one transaction: on a 5xx nothing was stored, and resending it
  is safe.

| Status | When | What Criteria does |
|---|---|---|
| 200 | the batch was read (even if some events were rejected) | drop the batch from the spool; log `rejected` to `errors.log` |
| 400 | malformed envelope (`message` lists each field) | log it; drop the batch (resending can't fix it) |
| 401 | missing, wrong or revoked token | keep the spool; log it |
| 409 | the installation belongs to another organization | keep the spool; log it (`criteria login` starts a new installation) |
| 413 | body over 10 MB | split the batch and resend |
| 5xx / network error | server or database down | keep the spool; retry later |

## The Criteria client

- `criteria login --server URL` (or `criteria install --server URL` without
  a token) gets a personal token through the device flow; `criteria install
  --server URL --token TOKEN` takes one directly. Both save server, token,
  organization and user in `$CRITERIA_HOME/config.json` (mode 0600) and ask
  `GET /v1/me` who the token is. `CRITERIA_SERVER` / `CRITERIA_TOKEN` override it.

## `GET /v1/me`

Who a token is: `{"organization":{"id","slug"},"user":{"login"}|null,"role","legacyToken"}`.
401 for a missing, wrong or revoked token.

## `POST /v1/auth/device`, `POST /v1/auth/device/token`

`criteria login`'s device flow, no token needed (rate-limited per IP).
`{clientName}` → `{deviceCode, userCode, verificationUri,
verificationUriComplete, expiresIn: 600, interval: 3}`. Then poll
`{deviceCode}` → `{status: "pending" | "denied" | "expired"}` until
`{status: "approved", token, organization: {slug, name}, user: {login}}`,
which is answered once. See [organizations.md](organizations.md#criteria-login-device-flow).
- The spool (`events.jsonl`) is the outbox: each record gets the next `seq`
  there (`events.seq`, saved before the records are written, so a crash leaves
  a gap, never a repeat). The installation ID is in `installation-id`.
- After writing, a hook starts `criteria flush --quiet` detached and returns:
  no hook waits for the network. One sender runs at a time (`flush.lock`).
- The sender reads from where it stopped (`sent.json`), sends batches of up
  to 500 events and 8 MB, and follows the status table above. Once
  everything is acknowledged it empties the spool, under the spool's lock.
- `criteria flush` sends by hand and says what happened; `criteria status`
  shows the server.
- Code: `internal/config`, `internal/sender`, `cmd/criteria/flush.go`.

## On the server

1. The installation is inserted if new, in the `default` workspace.
2. Each new session gets its row: ID = UUIDv5 of installation + agent +
   sessionId, `started_at` = its earliest `captured_at` in the batch.
3. Events are inserted with `on conflict do nothing`.

All as `criteria_writer`, which can't update or delete. Request bodies are
never logged.

## Reading it back

The trace viewer (`/ui`, deploy/README.md) reads the same tables through
`/ui/api/sessions`, `/ui/api/sessions/:id/events?after=<seq>` (polled every
3 s) and `/ui/api/events/:installationId/:seq` (one raw payload), behind a
master-password sign-in.

## Not yet

- Rate limiting of authenticated endpoints (`@nestjs/throttler`); only sign-in
  and device codes are limited today.
