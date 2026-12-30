# Advise API

`POST /v1/advise`: before the agent starts on a session's first prompt, Criteria
asks the server what it should know, and adds the answer to the agent's
context. The server answers from what the insight pipeline already computed
(groups and insights from finished features, docs/insight-pipeline.md, stage D);
it never runs a long job on this path.

Claude Code and Codex ask, from their `UserPromptSubmit` hook
(`internal/advise`, `cmd/criteria/hook.go`); the request's `agent` says which.

### What each agent accepts

- **Claude Code:** `hookSpecificOutput.additionalContext` (`advise.ClaudeOutput`).
- **Codex** (docs: https://learn.chatgpt.com/docs/hooks): a `UserPromptSubmit`
  hook can add context for the model. The docs say text printed to stdout, or
  `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"..."}}`,
  "is added as extra developer context". Criteria prints the JSON form
  (`advise.CodexOutput`), the same shape as Claude's, and never plain text.
  `Stop` is different: it expects JSON on stdout and plain text is invalid, so
  Criteria prints nothing there. Codex's default hook timeout is 600 s and
  Criteria registers 60 s for `UserPromptSubmit` (`internal/agent/hooks`), well
  above advise's 5 s: no timeout change was needed. The hook is sync like every
  Codex hook, so Codex waits up to 5 s for advice on each developer prompt.

## Request

```http
POST /v1/advise
Authorization: Bearer <API token>
Content-Type: application/json

{
  "installationId": "…",
  "agent": "claude",
  "sessionId": "…",            // the agent's session_id
  "cwd": "/path/to/repo",
  "repo": "owner/name",        // from the origin remote; may be missing
  "branch": "feat/x",          // may be missing
  "prompt": "add an export button to the users table",
  "mode": "ask",               // "ask" | "assume" (CRITERIA_ADVISE_MODE); default ask
  "eval": {"of": "<session id>", "side": "with"}   // optional, eval shadows only
}
```

Criteria doesn't ask for blank prompts or the harness's own (starting with
`<`, such as `<task-notification>`). `eval` comes from `CRITERIA_EVAL_OF` and
`CRITERIA_EVAL_SIDE` (the same marker the ingest API stores in `sessions.data.eval`);
an invalid pair is not sent.

## Response

| Status | Body | Criteria does |
|---|---|---|
| 200 | `{"additionalContext": "[criteria] …", "reason": "injected"}` | prints `additionalContext` as the hook's `hookSpecificOutput.additionalContext` (at most 4000 bytes); ignores `reason` |
| 200 with `""`, 204, 404 | — | nothing (no advice; 404 = a server without this endpoint) |
| anything else, or no answer in 5 s | — | nothing, and logs it in `errors.log` |

The prompt always goes on: Criteria never blocks it. `reason` says why there is
or is not advice; it is also what `advice_log.reason` stores.

## How the server answers

Each step ends the request when it applies.

1. **First prompt only.** If `advice_log` already has a row for this
   `sessionId`: `""`, reason `not first prompt`. No model is called and nothing
   is logged.
2. **Eval shadows** (`eval` present). `side: "with"` returns exactly the block
   stored in `advice_log` for the original session `eval.of` (its first answer),
   reason `eval replay`; if that session has no row, `""` with `eval no original`.
   `side: "without"` returns `""`, reason `eval without`. No model is called.
3. No `repo`: reason `no repo`. No `VOYAGE_API_KEY`: the group is picked by
   words, with no model call: the one sharing the most words with the prompt
   (at least 2, and 15 % of the prompt's), its insights and its category's
   synthesis insights, as a weak fit (`no match` if none fits; `no embedder`
   if the repo has no groups). See insight-pipeline.md → Without API keys.
4. **Live intent.** Haiku (`claude-haiku-5-5`, structured output) turns the
   prompt into a one-sentence task intent and says whether it is a task at all.
   Not a task: `""`, reason `not a task`. Haiku gets 2.5 s; on a failure, a
   timeout or without `ANTHROPIC_API_KEY`, the raw prompt is embedded instead.
   The intent is embedded with Voyage (`voyage-4-lite`, as a query).
5. **Walk the tree.** The repo's `groups` (and their pipeline insights, those
   with `source` other than `legacy`) are kept in memory per repo for 60 s. The
   category root closest to the vector (cosine) starts the path; at each level
   the child whose centroid is closer follows, down to a leaf. The deepest node
   on the path with at least 3 members and at least one pipeline insight is the
   match. `fitFor` (docs/insight-pipeline.md) decides `strong`, `weak` or `none`
   from the cosine to that node's centroid: none gives `""`, reason `no match`.
   The thresholds are strong 0.5 and weak 0.35 (calibrated on a real run:
   with `voyage-4-lite`, relevant prompts scored 0.43 to 0.57), configurable
   with `ADVISE_FIT_STRONG` and `ADVISE_FIT_WEAK`. If no node has pipeline
   insights, the category's legacy insights (below) still go out, the fit
   computed against the deepest node reached; with neither, `no insights`.
6. **Build the block** (`buildBlock`, pure): the walked node's pipeline insights
   (kind from `deliver_kind`, evidence from `evidence_count`, saving from
   `saving_usd`, steps for a playbook; all fresh for now) **plus** the active
   `legacy` insights of the walked category (kind `repo` is a fact, `intent` is
   an ask; evidence is the length of the `evidence` array; no saving), ranked
   and cut by fit. A repo with a tree keeps its category insights this way. With
   no node holding pipeline insights the block is named after the category root
   (or the category) with the root's member count. `strong`: facts, a playbook,
   done, asks (worded by `mode`); `weak`: facts and done only. A playbook's text
   is a one-liner ("Path of N good attempts") and its `steps` print as a
   numbered list; a done insight's text is just the steps ("run make setup,
   then run make check") under the block's "Before finishing:". Reason `injected`.
7. **A repo without groups yet** takes the earlier path, with no Haiku: the raw
   prompt is embedded, the 7 nearest analysed attempts at or above
   `ADVISE_MIN_SIMILARITY` (0.35; a different setting from the fit thresholds) vote for a category (`advise.logic.ts`), and
   its active legacy insights (at most 8) go back. Reasons `no match`,
   `no insights`, `injected`.

An error anywhere answers `""` with reason `error`.

### Reasons

`injected`, `no repo`, `no embedder`, `no match`, `no insights`, `error`,
`not first prompt` (not logged), `eval replay`, `eval no original`,
`eval without`, `not a task`.

### advice_log

Every answer but `not first prompt` is a row: repo, branch, agent, session,
prompt, category, similarity, insight ids, `injected`, `reason`, latency, and
`block` (the exact text), `node_id`, `fit`, `kinds` (the deliver kinds in the
block), `mode` and `intent` (what was embedded). An eval `with` row copies the
original's block, node, fit and kinds.

## Latency budget

Criteria waits at most 5 s (`advise.Timeout`). Server side: the two lookups on the
hot path are one `advice_log` read and the cached tree (a database read at most
once a minute per repo); Haiku is capped at 2.5 s (it is not cancelled, only
abandoned); Voyage's query embedding at 1.5 s; the walk and the block are
in-memory. Worst case about 4 s plus database time. Eval shadows and second
prompts call no model.

## Rules for the server

- Mark what it adds with `[criteria]`, keep it short, and only include what has
  evidence; below the fit threshold, answer `""`.
- The injected text reaches the transcript as an attachment, so the analysis
  can tell it apart from what the developer wrote.

## Turning it off

`CRITERIA_ADVISE=0` in the agent's environment: events are still recorded,
the server is never asked. Used for the "without" side of a comparison.
