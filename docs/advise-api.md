# Advise API

`POST /v1/advise`: before the agent starts on a prompt, thought asks the
server what it should know, and adds the answer to the agent's context. The
server answers from what it already computed (insights from finished
features, docs/storage-design.md → Derived tables); it never runs a long job
on this path.

Today only Claude Code asks, from its `UserPromptSubmit` hook
(`internal/advise`, `cmd/thought/hook.go`).

## Request

```http
POST /v1/advise
Authorization: Bearer <ingest token>
Content-Type: application/json

{
  "installationId": "…",
  "agent": "claude",
  "sessionId": "…",            // the agent's session_id
  "cwd": "/path/to/repo",
  "repo": "owner/name",        // from the origin remote; may be missing
  "branch": "feat/x",          // may be missing
  "prompt": "add an export button to the users table"
}
```

thought doesn't ask for blank prompts or the harness's own (starting with
`<`, such as `<task-notification>`).

## Response

| Status | Body | thought does |
|---|---|---|
| 200 | `{"additionalContext": "[thought] …"}` | prints it as the hook's `hookSpecificOutput.additionalContext` (at most 4000 bytes) |
| 200 with `""`, 204, 404 | — | nothing (no advice; 404 = a server without this endpoint) |
| anything else, or no answer in 2 s | — | nothing, and logs it in `errors.log` |

The prompt always goes on: thought never blocks it.

## Rules for the server

- Answer in well under 2 s: only lookups and one embedding, no LLM call.
- Mark what it adds with `[thought]`, keep it short (≈10 lines), and only
  include what has evidence; below a similarity threshold, answer `""`.
- The injected text reaches the transcript as an attachment, so the analysis
  can tell it apart from what the developer wrote.

## Turning it off

`THOUGHT_ADVISE=0` in the agent's environment: events are still recorded,
the server is never asked. Used for the "without" side of a comparison.
