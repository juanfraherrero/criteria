# criteria eval

Shadow runs, stage E of the insight pipeline ([insight-pipeline.md](insight-pipeline.md)):
replay a recorded session's first prompt from its base commit, with and
without Criteria's advice, and measure both with the merged pull request's own
tests.

```sh
criteria eval --session <id> [--runs 3] [--model claude-sonnet-5-5] \
             [--check "make check"] [--repo-dir <path>]
```

`<id>` is the agent's session id. The server URL and token come from
`~/.criteria/config.json` (`CRITERIA_SERVER` / `CRITERIA_TOKEN` override them).

## What it does

1. `GET /v1/eval/seed/<id>` returns `{sessionId, repo, baseCommit, prompt,
   adviceBlock, feature}`. `baseCommit` is the commit recorded at the session's
   first developer prompt. `feature` is `null` unless the session's attempt is
   linked to a pull request; then it is `{prNumber, merged, mergeCommit,
   testFiles}` (`testFiles` = the PR's changed files that `isTestPath`
   matches). `adviceBlock` is the block injected on
   the session's first prompt (`advice_log.block`), or `null` when none was. 404 for an unknown session. `mergeCommit` comes from GitHub's
   `merge_commit_sha`, stored in `features.data` by `POST /v1/analysis/sync`
   (no migration: it is jsonb); run a sync once to fill it for older pull
   requests.
2. The repo is cut outside your working copy: `git worktree add --detach` in
   the clone given by `--repo-dir`, or a fresh clone of `github.com/<repo>` in
   a temp dir (your `git` credentials).
3. For each side (`without`, `with`) and each run, up to 4 at once, a new
   detached worktree at `baseCommit` runs `claude -p --model <model>
   --output-format json --permission-mode acceptEdits --allowedTools
   Bash,Read,Edit,Write,Glob,Grep -- <prompt>` (20 min timeout).
4. Afterwards: the `--check` command (10 min timeout), the patch (`git add -A`,
   `git diff --cached <base>`), then, if the PR was merged and has test files,
   those files are checked out from `mergeCommit` and the check runs again
   (hidden tests, 1/1 or 0/1). `testsRun` is true when the shadow changed a
   file that looks like a test.
5. Results go to `POST /v1/analysis/replays` as experiment
   `eval-<session[:8]>-<date>`, task = the PR number (or the short session
   id), and a table is printed. Every worktree and temp clone is removed, also
   on failure.

## Environment of each shadow

| Variable | Value |
|---|---|
| `CRITERIA_EVAL_OF` | the replayed session id: the shadow's events are marked, so they never feed the analysis |
| `CRITERIA_EVAL_SIDE` | `with` or `without` |
| `CRITERIA_ADVISE_MODE` | `assume`: questions in the advice become assumptions, nobody is there to answer |
| `CRITERIA_ADVISE` | `0` for `without`, `1` for `with` |

The hooks must be installed (`criteria install`) for the shadows to be
recorded and, on the `with` side, to get advice.

## Cost

About $0.09 per Sonnet run: the default 3 runs x 2 sides is about $0.55.

## Later

Shadows run on the developer's machine for now. A server-side runner, one
isolated container per run, comes later.
