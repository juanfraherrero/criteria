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
| anything else, or no answer in 5 s | — | nothing, and logs it in `errors.log` |

The prompt always goes on: thought never blocks it.

## How the server answers

1. No `repo`, or no `VOYAGE_API_KEY` on the server: nothing to add.
2. The prompt is embedded with Voyage (`voyage-4-lite`, as a query) and
   compared (cosine, pgvector) with the repo's analysed attempts, each
   embedded as its intent and first prompt when `POST /v1/analysis/insights`
   ran.
3. The 7 nearest at or above `ADVISE_MIN_SIMILARITY` (0.35 by default: on the demo repo, unrelated prompts scored 0.19–0.23, related ones 0.42–0.53) vote
   with their similarity for a category; none → nothing to add.
4. The category's active insights (at most 8, repo facts first, then what to
   ask) go back as `additionalContext`, under a `[thought]` line.
5. Every answer, injected or not, is a row of `advice_log`: prompt, category,
   similarity, insight ids, reason (`injected`, `no repo`, `no embedder`,
   `no match`, `no insights`, `error`) and latency. An error answers `""`.

## Rules for the server

- Answer within 5 s (thought's limit): lookups and one embedding, plus the live
  path's Haiku call when stage D has one.
- Mark what it adds with `[thought]`, keep it short (≈10 lines), and only
  include what has evidence; below a similarity threshold, answer `""`.
- The injected text reaches the transcript as an attachment, so the analysis
  can tell it apart from what the developer wrote.

## Turning it off

`THOUGHT_ADVISE=0` in the agent's environment: events are still recorded,
the server is never asked. Used for the "without" side of a comparison.
