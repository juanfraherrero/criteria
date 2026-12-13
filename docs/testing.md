# Testing

What every pull request must pass, every automated test and what it
guarantees, the checks that were run by hand, and what isn't tested yet.

## The rules every PR meets

1. **CI is green**: every job in `.github/workflows/ci.yml` (below).
2. **A behaviour change comes with a test that fails without it.** Bug fixes
   too: first the test that reproduces the bug.
3. **Every automated test is in the catalog below**, with what it guarantees.
   CI's `test-catalog` job compares the tests in the code with the catalog
   both ways: a new test that isn't listed, or a listed test that no longer
   exists, fails the PR. Rename a test, rename its row.
4. **A check that can't be automated is recorded** in
   [Checks run by hand](#checks-run-by-hand): what, how, date, versions,
   result. Real agent sessions (they cost money and need API keys) and
   deploys go there.
5. **Tests never touch the real `~/.claude`, `~/.codex` or `~/.thought`**, nor
   a shared database: temp dirs, a temp `HOME`, a throwaway Postgres.
6. The PR description has a test plan (the template has it), saying which
   suites ran and what was checked by hand.

## Suites

| Suite | Where | Run | CI job | Needs |
|---|---|---|---|---|
| Go unit and integration | `*_test.go` | `make test` (gofmt, vet, `go test ./...`) | `test` (Linux, macOS, Windows) | Go |
| Release build | `.goreleaser.yaml`, installers | `goreleaser release --snapshot --clean` | `release-snapshot` | goreleaser |
| Server unit | `server/src/**/*.spec.ts` | `cd server && npm test` | `server` | Node 24 |
| Server e2e | `server/test/*.e2e-spec.ts` | `cd server && DATABASE_URL=… INGEST_TOKEN=… npm run test:e2e` | `server` | a migrated Postgres, as `thought_writer` |
| Migrations | `server/drizzle/` | `npm run db:migrate` twice | `server` | Postgres, as `thought_admin` |
| Database smoke | `deploy/smoke.sh` | see [deploy/README.md](../deploy/README.md) | `server` | a migrated Postgres, `psql` |
| Lint and build (server) | `server/` | `npm run lint && npm run build` | `server` | Node 24 |
| Deployment | `deploy/apply.sh` | Isolated CI runner | `server` | Docker Compose, rsync |
| Catalog | this file | `node scripts/test-catalog.mjs` | `test-catalog` | Go, Node 24, `server/` deps |

Running the server suites locally against the compose Postgres:
[deploy/README.md](../deploy/README.md#run-it-locally).

## Catalog

Each row is one automated test, by the name the test runner reports: a Go
test by its function, a Vitest test by its `describe > it` names. The
`test-catalog` job reads the rows between the markers.

<!-- catalog:start -->

### Go: `cmd/thought` (the hook command)

| Test | Guarantees |
|---|---|
| `TestHookNeverFailsNorPrints` | A hook always exits 0 and prints nothing to stdout, whatever it gets: empty input, not JSON, no event name, a JSON array, an unknown agent. (Agents inject a hook's stdout into the model's context, and a non-zero exit reaches the user.) |
| `TestHookStoresEventAndTranscript` | A hook call stores its event, with the fields it extracts, and the transcript's new lines in the spool; nothing printed. |
| `TestCodexDraftTurn` | Codex turn records: a prompt and its answer linked by `parent_id`, with the instructions of that turn (not an earlier one) read from the rollout. |
| `TestHookStartsSendingOnlyWithAServer` | A hook starts a background sender only when a server is configured, and not while one is already running. |
| `TestPromptHookPrintsAdviceAndStillRecords` | On Claude's `UserPromptSubmit`, the server's advice is printed as `hookSpecificOutput.additionalContext` (valid JSON), and the prompt is recorded as before. |
| `TestPromptHookStaysSilentWithoutAdvice` | No stdout and the event still recorded when advice is off (`THOUGHT_ADVISE=0`), the server lacks the endpoint (404), fails (500), has nothing to say, the prompt is the harness's (`<task-notification>`), or the event isn't a prompt; the server is only asked about prompts. |
| `TestPromptHookWithTheServerDown` | An unreachable server: exit 0, nothing printed, the failure in `errors.log`. |
| `TestHookRecordsWhereTheSessionStandsInGit` | `SessionStart` and `UserPromptSubmit` records carry the repo (`owner/name`), branch and commit of `cwd`; other hooks don't run git. |
| `TestReinstallKeepsTheSavedToken` | Running `thought install --server URL` again without `--token` keeps the saved token instead of failing; a first install without a token is still refused. |
| `TestCodexTurnRecordsAreSpooled` | Codex turn records also go to the spool (`kind: turn`, with a seq): the prompt once, despite a retried submit, then its answer. |

### Go: `internal/config` (server, token, installation)

| Test | Guarantees |
|---|---|
| `TestSaveAndLoadKeepTheTokenPrivate` | `config.json` round-trips, a trailing `/` is dropped, and the file is readable only by its owner (it holds the token). |
| `TestEnvironmentOverridesConfig` | `THOUGHT_SERVER` and `THOUGHT_TOKEN` win over `config.json` (CI runners, sandboxes). |
| `TestNoConfigMeansNoServer` | Without a config, nothing is sent: records stay in the spool, as before. |
| `TestValidate` | `--server` must be an http(s) URL with a host; `--token` at least 32 characters. |
| `TestInstallationIDIsCreatedOnceAndShared` | The installation ID is a UUID created once: hooks starting together all get the same one. |

### Go: `internal/sender` (sending the spool to the ingest API)

| Test | Guarantees |
|---|---|
| `TestFlushSendsTheSpoolAndEmptiesIt` | The spool goes as docs/ingest-api.md says (seq, kind, agent, session, subagent, readAt, file, raw payload, installation); a transcript line without `promptId` gets the last one seen in the same file; the spool is emptied once everything is acknowledged. |
| `TestFlushKeepsTheSpoolWhenTheServerFails` | On a 500, 401 or 503 nothing moves; once the server is back, the same events go with the same seqs. |
| `TestFlushWithoutTheServerRunning` | A server that can't be reached leaves the spool as it was. |
| `TestFlushLogsRejectedEventsAndDropsRefusedBatches` | Events the server rejects are logged with their seq; a batch it refuses (400) is logged and dropped, so it can't block the spool. |
| `TestFlushSplitsABatchTheServerFindsTooLarge` | On a 413 the batch is resent in smaller ones, and everything arrives. |
| `TestFlushSendsAtMost500PerBatch` | No batch has more than 500 events (the server's limit). |
| `TestFlushSendsWhereTheSessionStoodInGit` | A hook's git ref goes in the event's `git`; one past the server's limits is left out rather than getting the batch refused. |
| `TestFlushSkipsLinesItCantSend` | Lines spooled before records had a seq, lines that aren't JSON, and records without a session are skipped instead of sinking a whole batch. |
| `TestFlushKeepsRecordsWrittenWhileItSends` | A record a hook writes while a batch is in flight isn't lost when the spool is emptied: it's sent too. |
| `TestFlushCarriesCodexTurnsToRolloutLines` | A Codex rollout line without `payload.turn_id` gets the last turn seen in the same rollout; lines before the first turn get none. |
| `TestOnlyOneFlushAtATime` | A second sender returns `ErrBusy` while one runs. |

### Go: `internal/store` (the spool)

| Test | Guarantees |
|---|---|
| `TestSpoolNumbersRecordsInOrder` | Every record gets the next seq, and numbering goes on after the spool is emptied. |
| `TestSpoolSeqIsUniqueUnderParallelWriters` | Hooks writing at once never share a seq. |

### Go: `internal/agent/claude` (installing into Claude Code)

| Test | Guarantees |
|---|---|
| `TestInstallKeepsUserSettings` | Install adds thought's hooks and keeps every other key of the user's `settings.json`, in its order. |
| `TestInstallTwiceIsInstallOnce` | Installing twice leaves the file exactly as installing once. |
| `TestUninstallRemovesOnlyThought` | Uninstall removes thought's hooks and setting, and nothing of the user's. |
| `TestInstallNewFileAndUninstallEmpties` | Install creates a missing `settings.json` with every event; uninstall leaves `{}`. |
| `TestRefusesInvalidJSON` | A `settings.json` that isn't valid JSON is refused and left untouched. |
| `TestCommand` | The hook command quotes the binary's path (spaces) and uses forward slashes on Windows. |
| `TestOnlyTheSessionEdgesAndThePromptAreSync` | `SessionStart`, `SessionEnd` and `UserPromptSubmit` are installed sync (only a sync hook can add context to a prompt); every other event stays async. |

### Go: `internal/gitref` (where a directory stands in git)

| Test | Guarantees |
|---|---|
| `TestReadARepository` | A repository gives `owner/name` of `origin`, the branch and the 40-char commit; one without commits gives nothing. |
| `TestReadOutsideARepository` | A plain directory, or none, gives an empty ref. |
| `TestRepoName` | ssh and https remotes become `owner/name`. |

### Go: `internal/advise` (asking the server about a prompt)

| Test | Guarantees |
|---|---|
| `TestAskSendsThePromptAndReturnsTheContext` | `POST /v1/advise` with the bearer token, the prompt, repo, branch and session; the answer's `additionalContext` comes back trimmed. |
| `TestAskWithoutAdviceIsNotAnError` | 404 (a server without the endpoint), 204 and an empty context are "no advice", not errors. |
| `TestAskFailsOnServerErrorsAndGarbage` | A 500, a body that isn't JSON, or an unreachable server is an error and no advice. |
| `TestAskGivesUpAfterTheTimeout` | A server that doesn't answer is abandoned after `advise.Timeout` (2 s). |
| `TestAskCapsTheContext` | At most `MaxContext` bytes are added, cut on a character boundary. |
| `TestClaudeOutput` | The output is the JSON Claude Code reads from a `UserPromptSubmit` hook, with the text escaped. |
| `TestEnabledAndWorth` | Advice is on unless `THOUGHT_ADVISE=0`; blank prompts and the harness's own (`<…>`) aren't sent. |

### Go: `internal/transcript` (reading transcripts)

| Test | Guarantees |
|---|---|
| `TestReadOnlyNewCompleteLines` | Each read returns only lines added since the last one, and only complete lines; a missing file is no lines. |
| `TestReadSessionIncludesSubagents` | Reading a session also reads its subagents' transcripts (`<session>/subagents/*.jsonl`). |

### Server unit: `server/src/env/env.spec.ts`

| Test | Guarantees |
|---|---|
| `loadEnv > reads a valid environment, PORT defaulting to 3000` | A valid environment loads, with `PORT` defaulting to 3000. |
| `loadEnv, viewer settings > turns the viewer on with both settings, and treats empty values as unset` | `UI_PASSWORD_HASH` + `UI_SESSION_SECRET` turn the viewer on; empty values (as compose passes them) mean off. |
| `loadEnv, viewer settings > refuses one without the other, a short secret, or a hash it did not make` | The app won't start half-configured, with a short secret, or with a plain password where the hash goes. |
| `loadEnv > stops on a short token or a non-Postgres URL, saying which` | The app refuses to start with a token under 32 characters or a `DATABASE_URL` that isn't Postgres, naming the variable. |
| `loadEnv, analysis keys > starts without the analysis keys, and treats empty values as unset` | `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY` and `GITHUB_TOKEN` are optional; empty values (as compose passes them) mean unset. |
| `loadEnv, analysis keys > refuses a key too short to be real, naming it` | A key that can't be real stops the app, naming the variable. |

### Server unit: `server/src/viewer/auth.spec.ts` (the viewer's sign-in)

| Test | Guarantees |
|---|---|
| `master password > verifies the right password against its hash and refuses others` | The master password is checked against its scrypt hash; a near miss or a malformed hash is refused; the hash has no `$` (safe in `.env` and compose). |
| `viewer session > accepts a cookie it signed until it expires` | The signed expiry matches the cookie lifetime of 12 hours or 30 days. |
| `viewer session > refuses a cookie signed with another secret, tampered with, or missing` | A forged, extended or missing cookie doesn't open the viewer. |
| `LoginLimiter > blocks an address after 5 failures, until the window passes` | Five wrong passwords lock one address out for the window; others aren't affected. |

### Server unit: `server/src/viewer/search.spec.ts`

| Test | Guarantees |
|---|---|
| `session search > matches prompt, host, agent and either ID without changing recency order` | The viewer searches recent sessions locally, ignores case and handles missing values. |

### Server unit: `server/src/viewer/conversation.spec.ts`

| Test | What it guarantees |
| --- | --- |
| `conversationEvents > shows each reply once for both agents and keeps Stop-only replies` | The same rule matches copies across formats and retains each turn and the full timeline. |
| `conversationEvents > keeps separate lanes, repeated messages and replies with identical previews` | Distinct speakers, occurrences and full reply texts survive filtering. |

### Server unit: `server/src/viewer/playback.spec.ts` (the side-by-side player's timeline)

| Test | Guarantees |
|---|---|
| `playback > turns a session into timed lines: prompt, advice, tool calls, results, text, cost` | Each line is timed from the transcript's own timestamps, the `[thought]` advice shows as its own line, failed results are marked, a message repeated per content block counts its tokens once, and the session's reported cost comes along. |
| `playback > marks subagent lines and ignores events that are not transcript lines` | Subagent steps are marked; hook events don't enter the timeline. |

### Server unit: `server/src/viewer/summarize.spec.ts` (one line per event)

| Test | Guarantees |
|---|---|
| `summarize > includes submitted prompts from both agents in conversation only` | A nonempty Claude or Codex submission appears as a user message, even without a transcript. |
| `summarize > shows assistant replies from stop hooks, Codex turns and rollout messages` | Conversation only shows the reply text and skips empty replies. |
| `summarize > reads Claude hooks: prompt, tool call, answer, subagent` | Claude hooks read as prompt, tool + input, answer, subagent start. |
| `summarize > reads Claude transcript lines: text, thinking, tool use and result, and hides meta lines` | Transcript lines read as user/assistant text, reasoning, tool use, tool result; meta lines and non-message lines stay out of the conversation view. |
| `summarize > reads Codex rollout items and turn records` | Codex messages, tool calls and turn records (prompt, answer) read right. |
| `summarize > keeps long text to one line of at most 400 characters` | Summaries are one line, capped. |

### Server unit: `server/src/health.controller.spec.ts`

| Test | Guarantees |
|---|---|
| `HealthController > is ok when the database answers` | `/health` is ok when the database answers. |
| `HealthController > is unavailable when the database does not` | `/health` is 503 when the database doesn't. |

### Server unit: `server/src/ingest/ids.spec.ts`

| Test | Guarantees |
|---|---|
| `ids > makes a valid, stable UUIDv5` | Session IDs are valid UUIDv5 and the same for the same input. |
| `ids > gives a session one ID per installation and agent` | The same agent session from one installation is always one row; another agent or installation is another. |

### Server unit: `server/src/ingest/ingest.schemas.spec.ts` (the envelope)

| Test | Guarantees |
|---|---|
| `ingestBatchSchema > accepts a well-formed batch` | A batch as docs/ingest-api.md describes it passes. |
| `ingestBatchSchema > accepts where the session stood in git, any part of it` | `git` with any of `repo`, `branch`, `commit` is accepted. |
| `ingestBatchSchema > rejects an unknown git field` | `git` is strict too. |
| `ingestBatchSchema > rejects a commit longer than 64 characters` | `git` fields have length limits. |
| `ingestBatchSchema > rejects an unknown envelope field` | The envelope is strict: an unknown field is refused. |
| `ingestBatchSchema > rejects an unknown agent` | Only `claude` and `codex`. |
| `ingestBatchSchema > rejects a negative seq` | `seq` is ≥ 0. |
| `ingestBatchSchema > rejects a non-integer seq` | `seq` is an integer. |
| `ingestBatchSchema > rejects a readAt that is not a date-time` | `readAt` is an ISO 8601 date-time. |
| `ingestBatchSchema > rejects an installation id that is not a uuid` | `installation.id` is a UUID. |
| `ingestBatchSchema > rejects no events` | A batch has at least one event. |
| `ingestBatchSchema > rejects more than 500 events` | A batch has at most 500. |
| `ingestBatchSchema > rejects a repeated seq` | `seq` is unique within a batch. |
| `ingestBatchSchema > rejects a payload that is not JSON` | `payload` is JSON. |

### Server unit: `server/src/ingest/sanitize.spec.ts`

| Test | Guarantees |
|---|---|
| `withoutNul > replaces U+0000 in strings and keys, at any depth` | Postgres jsonb can't hold U+0000: it becomes U+FFFD anywhere in a payload, nothing else changes. |
| `withoutNul > leaves the text "\u0000" (a backslash, then u0000) alone` | Only the real character is replaced, not text that spells it. |

### Server unit: `server/src/ingest/sources.spec.ts` (payloads, per source)

| Test | Guarantees |
|---|---|
| `claude.hook > takes type, turn, call and subagent from the payload; captured_at is when thought read it` | `claude.hook@1` extraction: type from `hook_event_name`, turn from `prompt_id`, call from `tool_use_id`, subagent from `agent_id`, `captured_at` = `readAt`. |
| `claude.hook > rejects a payload without hook_event_name` | A Claude hook payload needs `hook_event_name`. |
| `claude.hook > rejects a payload whose session isn't the envelope's` | The payload's `session_id` must be the envelope's. |
| `claude.hook > rejects a subagent id that contradicts the envelope's` | A payload's `agent_id` can't contradict the envelope's `subagentId`. |
| `claude.transcript > reads an assistant line's tool call and uses the turn hint, since assistant lines have no promptId` | An assistant line's call comes from its `tool_use`, its turn from the envelope's hint, `captured_at` from its `timestamp`. |
| `claude.transcript > prefers the line's own promptId, and reads a tool result's call` | A line's own `promptId` wins over the hint; a `tool_result` gives the call. |
| `claude.transcript > falls back to readAt for lines without a timestamp` | Lines without `timestamp` (metadata lines) get `readAt`. |
| `claude.transcript > rejects a line that isn't an object with a type` | A transcript line must be an object with `type`. |
| `claude.transcript > rejects a timestamp that is not a date-time` | A present `timestamp` must be a date-time. |
| `codex > reads a hook` | `codex.hook@1` extraction: type, turn (`turn_id`), call. |
| `codex > reads a rollout line` | `codex.rollout@1` extraction: type, call from `payload.call_id`. |
| `codex > reads thought's turn records: a prompt, then its answer` | `codex.turn@1`: `prompt-submitted`, then `prompt-answer` (by `parent_id`), turn from `submission_id`. |
| `rejects a kind the agent has no source for` | `claude` + `turn` (no such source) is refused, saying so. |

### Server e2e: `server/test/app.e2e-spec.ts` (real Postgres, as `thought_writer`)

| Test | Guarantees |
|---|---|
| `App (e2e) > GET /health answers ok, without a token` | Health needs no token and reaches the database. |
| `App (e2e) > refuses a missing or wrong token with 401` | No token or a wrong one: 401. |
| `App (e2e) > refuses a malformed envelope with 400, saying where` | A malformed envelope: 400 naming the field. |
| `App (e2e) > stores the valid events, and where the session stood in git, and reports the invalid one` | A batch with one invalid event stores the others with their extracted columns, creates the session with its earliest `captured_at`, stores the hook's `git` in `session_refs`, and reports the invalid one with its issue. |
| `App (e2e) > stores a payload with U+0000 in it, replaced` | A tool output with a NUL character is stored (as U+FFFD) instead of failing the whole batch with a 500. |
| `App (e2e) > stores nothing twice when thought retries` | Resending a batch stores nothing: `accepted: 0`, all `duplicates`. |
| `App (e2e) > refuses a body over 10 MB with 413` | A body over 10 MB: 413. |

### Server unit: `server/src/analysis/link.spec.ts` (sessions → attempts)

| Test | Guarantees |
|---|---|
| `planAttempts > groups sessions by branch and takes the outcome from its pull request` | Sessions on one branch form one attempt, with first and last activity; merged → `merged`, closed → `closed`, open → `in_progress`. |
| `planAttempts > calls a branch without a pull request abandoned once it has been quiet long enough` | No pull request: `abandoned` after the quiet period, `in_progress` before. |
| `planAttempts > skips the default branch and a detached HEAD` | Neither is an attempt. |
| `planAttempts > lets the latest pull request from a branch decide` | A branch reused for several pull requests links to the latest. |
| `planAttempts > puts a session that switched branches in each attempt` | A session seen on two branches belongs to both attempts. |

### Server unit: `server/src/analysis/digest.spec.ts` (an attempt's digest)

| Test | Guarantees |
|---|---|
| `digest > counts each message once, and the prompts the developer typed` | A message split over several lines counts its tokens once; harness (`<…>`) and meta prompts aren't the developer's. |
| `digest > records each tool call with its result, and repeated failing commands` | Each tool call becomes a step with a short input and its failure; a Bash command that failed twice is listed; files read and not edited are counted. |
| `digest > measures the tokens spent before the first edit` | Tokens up to and including the first Edit/Write message. |
| `digest > takes the cost from Claude's cost-state, the latest per session, summed across sessions` | The cost is Claude's own figure, not an estimate; none recorded is `null`. |
| `digest > puts subagents' steps in the turn that launched them, and notes interruptions` | A subagent's steps are marked and its prompt isn't the developer's; `[Request interrupted by user]` marks the turn. |
| `renderDigest > writes one line per step, marks failures, and truncates` | The LLM's text: the prompt, numbered steps, `FAILED:` lines, and a cap. |

### Server unit: `server/src/analysis/insights.prompts.spec.ts` (the LLM prompts)

| Test | Guarantees |
|---|---|
| `insights prompts > give the attempt step the pull request and the digest, or say there is none` | The attempt prompt carries the pull request (title, body, files) and the digest; without one it says so. |
| `insights prompts > give the synthesis each attempt with its metrics, elements and late facts` | The synthesis prompt lists each attempt's metrics, which first-prompt elements were present or missing, and what arrived late with its source and cost. |

### Server unit: `server/src/analysis/voyage.spec.ts` (embeddings)

| Test | Guarantees |
|---|---|
| `VoyageEmbedder > sends the texts with the key and returns the vectors in order` | The request carries the model, the input type and the key; vectors come back in input order. |
| `VoyageEmbedder > fails on an error status` | A non-2xx is an error. |

### Server unit: `server/src/advise/advise.logic.spec.ts` (picking advice)

| Test | Guarantees |
|---|---|
| `pickCategory > lets the neighbours above the threshold vote with their similarity` | Neighbours below the threshold don't vote; the category with the highest summed similarity wins. |
| `pickCategory > picks nothing when no neighbour is similar enough` | No neighbour above the threshold → no advice. |
| `adviceText > marks the advice, puts repo facts before questions, and caps it` | The text starts with `[thought]`, lists repo facts before intent questions, at most 8. |

### Server unit: `server/src/analysis/github.spec.ts` (the GitHub client)

| Test | Guarantees |
|---|---|
| `GithubClient > reads every page of pull requests, with the token` | Pagination until a short page; the token goes as a bearer. |
| `GithubClient > reads public repositories without a token` | Without `GITHUB_TOKEN` no `Authorization` header is sent. |
| `GithubClient > reads the default branch and a pull request files` | Default branch and changed files are read and validated. |
| `GithubClient > fails on an error status, naming the endpoint, and on an unexpected shape` | A non-2xx is an error naming the endpoint (no query, no token); a response of the wrong shape is refused. |

### Server e2e: `server/test/analysis.e2e-spec.ts` (sync over real Postgres, fake GitHub)

| Test | Guarantees |
|---|---|
| `Analysis sync (e2e) > links sessions to pull requests by branch` | Sessions sent with `git` become attempts: merged, closed and abandoned (no pull request, quiet), `main` skipped, a fork's pull request ignored; features keep their files and base branch. |
| `Analysis sync (e2e) > stores each attempt's metrics and serves its digest` | After a sync the attempt has its metrics (prompts, failed calls, tokens, Claude's cost); the digest endpoint returns the text with the failure; an unknown attempt is 404. |
| `Analysis sync (e2e) > syncs again without duplicating, and without refetching unchanged files` | A second sync updates in place: same attempts and links, no new file requests for unchanged pull requests. |
| `Analysis sync (e2e) > analyses each attempt once and writes the insights of each category` | Attempts with a developer prompt are analysed (by a fake LLM), the rest skipped; a category with one attempt gets no insights; a second run analyses nothing again. |
| `Analysis sync (e2e) > writes insights once a category has two analysed attempts, keeps them until something changes, and lists them` | Two analysed attempts in a category produce its insights, listed by `GET /v1/analysis/insights`; a rerun with nothing new keeps them (no synthesis call); a forced rerun replaces them instead of adding. |
| `Analysis sync (e2e) > advises a similar prompt with its category insights, and logs every answer` | A prompt similar to an analysed attempt gets its category's insights; an unrelated prompt or one without a repo gets nothing; each answer is in `advice_log` with its reason. |
| `Analysis sync (e2e) > refuses a bad repo name and a missing token` | 400 for a repo that isn't `owner/name`, 401 without the token. |

### Server e2e: `server/test/viewer.e2e-spec.ts` (the viewer over real Postgres)

| Test | Guarantees |
|---|---|
| `Viewer (e2e) > shows the demo view: repos, replays with their sessions and evaluation, the player, features and insights` | `POST /v1/analysis/replays` needs the ingest token and replaces on re-upload; behind the UI session, the repo is listed and its replays come with their session and evaluation (hidden tests, tests run, judge); a run's session plays back as a timeline (401 without a session, 404 for an unknown one); features and insights answer; a bad repo is a 400. Owner photos require a known repository owner and an image response. |
| `Viewer (e2e) > serves the page with a strict, nonce-based CSP` | `/ui` is HTML with `default-src 'none'` and a per-request script nonce that matches the page. Section paths load the workspace with the layers icon and indexing disabled. Unknown API paths return 404. |
| `Viewer (e2e) > keeps the API closed without a session, and refuses a wrong password` | Sessions and owner photos require a cookie. A wrong password returns 401. A missing password returns 400. |
| `Viewer (e2e) > signs in with the master password: an HttpOnly, SameSite=Strict cookie` | The right password sets a 12-hour session cookie with `HttpOnly` and `SameSite=Strict`. |
| `Viewer (e2e) > remembers the viewer for 30 days when requested` | With `rememberMe: true`, the same cookie protections apply for 30 days and the API accepts the session. |
| `Viewer (e2e) > lists the session with its first prompt` | Sessions list with agent, host, event count and first prompt. |
| `Viewer (e2e) > returns a session’s events after a seq, summarized, so the page polls only what is new` | Events come summarized and in order; `after=<last seq>` returns only new ones; a bad session ID is 400. |
| `Viewer (e2e) > returns one event’s raw payload, and 404 for one that does not exist` | Clicking an event loads its raw JSON; a missing one is 404. |
| `Viewer (e2e) > signs out` | Sign-out clears the cookie. |

### Thought workspace

| Test | Guarantees |
|---|---|
| `traceTurns > pairs repeated prompts by turn and keeps activity out of the response` | Interim replies, child replies, and tool calls stay in the turn's steps. |
| `live workspace > finds a board card by its visible PR number, title or feature code` | Search includes the PR number shown on the card and ignores case and outer whitespace. |
| `live workspace > groups PR attempts, keeps unlinked sessions separate and uses recorded ownership` | Live data uses the viewer’s session links and account names. Missing usage stays unknown. |
| `graph motion > draws intermediate frames and stops at the target` | A transition reaches the end value and stops requesting frames. |
| `graph motion > stops replaced gestures and pending frames from a closed view` | A new gesture replaces the previous one. Navigation cancels pending draws. |
| `graph motion > interrupts one moving mark without stopping its neighbors` | A drag can interrupt a node returning to its initial position while other nodes keep moving. |
| `graph motion > finishes active and new gestures immediately when motion is reduced` | The system motion setting applies during a gesture and to the next gesture. |
| `Thought workspace > links a shared trace once per feature and leaves unrelated traces unlinked` | A session can belong to several features. Only recorded links appear. |
| `Thought workspace > finds branches and recent prompts and deduplicates archived traces` | Search includes linked sessions outside the recent list. |
| `Thought workspace > requires branch evidence and includes both sides of a linked replay` | Feature analysis stays within one repository. Only the matching experiment and task enter a comparison. |
| `Viewer (e2e) > opens a saved trace by ID only with a viewer session` | Access requires a cookie and a valid session ID. Unknown IDs return 404. |
| `Session usage > deduplicates Codex responses and cumulative snapshots` | Repeated reports, cached tokens and reasoning do not inflate totals. |
| `Session usage > distinguishes absent, zero, partial and synthetic readings` | Missing traces cannot produce complete cost or token totals. |
| `Session usage > counts Codex prompts and tool errors once` | Codex rollout tool calls use their linked result. Hook copies do not add calls. |
| `Attempt data > attributes categories to their evidence` | Stored analysis takes precedence. Ambiguous evidence does not produce a category. |
| `Attempt data > measures shared traces once and omits synthetic costs` | Branch rows share the same trace readings. Repository totals count each trace once. |
| `Thought workspace > keeps deep links and data requests under the active mount` | Both mounts give sections their own paths and send API requests to their own root. |
| `Thought workspace > fits the feature circles without overlap in wide and narrow maps` | Circle edges stay inside the map and clear of other circles at desktop and phone sizes. |
| `Thought workspace > keeps earlier exchanges stable when a reply or a later turn arrives` | Turns stay in order. A live update changes only the exchanges with new content or activity. |
<!-- catalog:end -->

### Checks in CI that aren't test functions

| Check | Guarantees |
|---|---|
| `gofmt`, `go vet` | Go code is formatted and vetted. |
| `release-snapshot` | Every release binary builds; the Linux archive's binary runs; `install.sh` and `install.ps1` parse. |
| Migrations twice | Every migration applies on an empty database, and applying again changes nothing (each deploy re-runs them). |
| `deploy/smoke.sh` | The fifteen tables exist, the `default` workspace is there, `events.data` is lz4; `thought_writer` appends and a retry is a no-op, but it can't update, delete or create a workspace; pgvector is installed; the writer can update and delete derived tables, and a cosine search returns the nearest vector; the migrations are recorded. |
| `npm run lint`, `npm run build` | The server lints and compiles. |
| `deploy/apply.sh` | An isolated runner builds the API, migrates an empty Postgres database and serves Criteria through Nginx. Both environment files stay intact. Session data requires sign-in. |

## Checks run by hand

Real agents, real servers: not in CI. Record each run here (newest first),
and add it to the PR's test plan.

| Date | What | How | Versions | Result |
|---|---|---|---|---|
| 2026-12-13 | Automatic deployment | Ran the release twice on the VPS with separate Compose projects, ports, test credentials and a new database. Changed a response header on the second run. Tried an unrelated command with the restricted Actions SSH key. | Rocky Linux 9.9, Docker 29.10, Compose 5.8, PostgreSQL 18 | All 14 migrations applied. The API and proxy were healthy. Nginx returned the new header. Session requests without a cookie returned 401. Both environment files stayed identical. SSH refused the unrelated command. |
| 2026-12-13 | Trace chat thread | Checked stacked messages, activity expansion, playback and view changes across both paths at nine widths from 320 to 1360 px. Simulated a live 31-turn session to check scroll position, open activity and late replies. | Chromium 148 and 158, PostgreSQL 18, Node 24 | All 94 unit tests and 24 end-to-end tests passed. Both live routes served the tested build. Protected API endpoints required sign-in. |
| 2026-12-13 | Feature map, menus and direct links | Used 42 sample features at nine widths from 320 to 1440 px. Checked both themes, reduced motion, keyboard menus, synced highlighting, trace expansion, zoom, drag and fit. Tested reload, Back, Forward, and the tab icon. Verified both mounts using a separate test database and proxy. | Chromium 148 and 158, Node 24, PostgreSQL 18 | 93 unit tests and 24 end-to-end tests passed. Both live addresses returned the tested HTML for Features, Traces, Insights, Attempts, Replays, and Launched. Protected API requests required sign-in. |
| 2026-12-13 | Insights, GitHub photos and replays | Used sample records on both routes at nine widths from 320 to 1360 px. Tested category filters, source expansion, keyboard navigation in the repository menu, shared playback, seeking, switching runs, no cost data, both themes and reduced motion. Checked both owner photos in the release container and ran the API tests with an isolated database. | Chromium 148 and 158, Node 24, PostgreSQL 18 | All 91 unit tests and 24 end-to-end tests passed. Both live pages matched the tested build. The API required a session for all data and photos on both routes. |
| 2026-12-13 | Attempt metrics and navigation | Compared provider readings in a read-only transaction. Tested sorting, filters, disclosures, trace links and the feature view at nine widths from 320 to 1360 px with anonymized session identifiers. Ran the server tests on an isolated database. | PostgreSQL 18, Node 24, Chromium 148 and 158 | All 91 unit tests and 24 end-to-end tests passed. Both live pages matched the bundle and rejected unauthenticated API calls. All 22 measured traces returned tokens and cost. The 30 synthetic traces returned neither. All 28 attempts had a category and source. |
| 2026-12-13 | Integrated Thought workspace | Used sample data at 320, 390, 768, 1024 and 1360 px. Tested feature and trace links, archived sessions, sign-in expiry, search, turn activity, attempts, replay comparisons, board and contributor views. Ran all 24 server end-to-end tests on a separate PostgreSQL database and tested both routes through isolated containers. | Chromium 148 and 158, Node 24, PostgreSQL 18 | Both themes passed. Both live pages matched the tested HTML after nonce normalization. Both sign-in screens loaded and protected routes returned 401 without a session. The API and proxy passed health checks. |
| 2026-12-13 | Thought viewer | Tested sign-in errors, keyboard search, session switching, live refresh, JSON, repository views and replay controls with sample data at 320, 390, 768, 1024 and 1360 px. Checked the deployed page and session guard without signing in. | Node 26, Chromium 148 and 158 | Both themes passed. Focus and open events survived refresh. The live page matched the tested build. The API passed its health check and returned 401 for unauthenticated session requests. |
| 2026-12-13 | Test server moved to pgvector and migrated | `pg_dump` backup in `/opt/thought/backups`; rsync of this branch's `server/` and `deploy/` as `deploy`; `pull db`, `up --wait db` (same volume), `run migrate`, `up --wait api`; `deploy/smoke.sh` in the container over the local socket | `pgvector/pgvector:pg18` (pgvector 1.0.0), server at this PR | 5 migrations applied; 277 events, 10 sessions, 3 installations before and after; smoke passed (10 tables, pgvector, derived tables writable, cosine search); health 200; `/v1/advise` 404 as expected until the server side exists |
| 2026-12-13 | Claude reads the advice from UserPromptSubmit | `thought` built from this branch, a local fake server answering `/v1/advise` with a made-up fact; `claude -p --settings` with only the `UserPromptSubmit` hook, temp `THOUGHT_HOME`; asked for the fact, then the same with `THOUGHT_ADVISE=0` | 2.1.326 (Claude Code), thought at the prompt-hook PR | with advice: answered the injected fact; without: "UNKNOWN" and the server got no advise call; one advise request with installation, session, cwd and prompt; no errors in `errors.log` |
| 2026-12-13 | Conversation reply filtering | Replayed nine test-server sessions from two Macs through the built viewer summary and browser filter, using read-only database access | PR #12 | All 209 events remained available. The Claude session showed three replies from five records. Two Codex sessions each showed two replies from four records. Two Stop-only sessions showed one reply each. Four sessions had no replies. |
| 2026-12-13 | Trace viewer on the test server, over the internet | deployed with the README's steps (password generated on the server, only its hash in `.env`); `curl` from a laptop: the page, the API without a session, a wrong and the right password, the session list, one session's events | server at the viewer PR | page 200 with its CSP; API 401 without a session; wrong password 401; sign-in 204 with the cookie; 3 sessions listed (2 Codex, 1 Claude with a subagent); the Claude session's 101 events, 16 in the conversation view (prompt, tool calls, results, reasoning, the subagent's lane) |
| 2026-12-13 | Codex sends real sessions to the test server | On a developer's Mac: `thought install --agent codex --server http://189.12.111.83:3000` (Claude untouched, checked by hash); the user trusted the hooks in Codex's `/hooks`; two `codex exec` runs (read a file; read two files and try a subagent); the server's database queried as `thought_reader` | codex-cli 0.174.0-alpha.17 (ChatGPT app), thought at #8 + the turn fix | both runs answered right; every hook "Completed"; the spool emptied itself, no errors; 80 events, seq 1–80, none missing or repeated, 2 sessions, `codex.hook` + `codex.rollout` + `codex.turn` (prompt and answer); rollout lines with a turn 9/25 before the fix, 34/35 after (the one left is `session_meta`, before any turn). Codex didn't spawn a subagent: `codex exec` has delegation off |
| 2026-12-13 | Reinstalling thought for Codex | `thought install --agent codex --server …` run twice, the second without a token | thought at #8 | first try failed without a token (fixed in #9); after the fix: `hooks.json` identical (11 events, 11 handlers), `config.json` unchanged, `~/.claude/settings.json` untouched |
| 2026-12-13 | thought sends a real session to the test server | `thought install --server http://189.12.111.83:3000` (token from `THOUGHT_TOKEN`) in a temp HOME; `claude -p` with one subagent through those hooks; then the server's database queried as `thought_reader` | Claude Code 2.1.326, thought at the client PR, server at #6 | the spool emptied itself (background `thought flush`), no errors; 101 events on the server, seq 1–101, none missing or repeated; one session, the subagent's 4 hooks and 28 transcript lines; `turn_id` on every line after the first prompt |
| 2026-12-13 | Ingest API on the test server, over the internet | `curl` from a laptop to `POST /v1/events`: health, no token, a batch with one invalid event, the same batch again; Postgres port probed from outside; test rows deleted after | server at #6 | health ok; 401; `accepted 1`, one rejected with its issue; retry `duplicates 1`; 5432 closed |
| 2026-12-13 | API container locally | `docker compose up api` + `curl`: health, 401, 400, accepted, retry; container logs checked for request bodies | server at #6 | all as expected; no bodies in logs |
| 2026-12-13 | Database on the test server | rsync as `deploy`, `up --wait db`, `run migrate`, `deploy/smoke.sh` in the container; 5432 probed from outside | Postgres 18, server at #5 | smoke passed; 5432 bound to 127.0.0.1, closed from outside |
| 2026-12-13 | Background subagent captured | `claude -p` with thought's hooks (`--settings`, temp `THOUGHT_HOME`): one subagent with `run_in_background: true` | Claude Code 2.1.326 | every line of both transcripts stored once; Agent call answers `async_launched` + `agentId`; the result comes back as a `UserPromptSubmit` holding a `<task-notification>`; `SubagentStop` after the main `Stop` |
| 2026-12-13 | Nested subagents captured | `claude -p`: a subagent that launches another | Claude Code 2.1.326 | every line of three transcripts stored once; the tree comes from the Agent call's hooks (`agent_id` of the caller, `tool_response.agentId` of the child) |
| 2026-12-13 | Parallel subagents captured | `claude -p`: two subagents in parallel | Claude Code 2.1.326 | 47 + 28 + 29 lines stored once; subagent hooks carry `agent_id`; reasoning summaries present |

How to repeat the subagent runs (they cost about US$0.25 each):

```sh
make build
H=$(mktemp -d) && mkdir -p "$H/home" "$H/thought" "$H/work"
env -i HOME="$H/home" PATH=/usr/bin:/bin ./bin/thought install --thinking-summaries
python3 -c 'import json,sys; s=json.load(open(sys.argv[1])); json.dump({"hooks": s["hooks"]}, open(sys.argv[2], "w"))' \
  "$H/home/.claude/settings.json" "$H/settings.json"
cd "$H/work" && printf 'alpha: 3\nbeta: 7\n' > numbers.txt
THOUGHT_HOME="$H/thought" claude -p --settings "$H/settings.json" --thinking-display summarized \
  --allowedTools "Read Glob Grep Agent" "<a prompt that launches the subagents>"
# then compare $H/thought/events.jsonl with ~/.claude/projects/*/<session>.jsonl and its subagents/
```

## Not tested yet

| Gap | Why it matters |
|---|---|
| Codex's Go code (`internal/agent/codex`: install, inventory, context) has no unit tests, and Codex has never run for real against thought | Codex support rests on its docs and one synthetic test |
| `internal/agent/hooks` (shared hooks-file editing) has no tests of its own | Covered only through the Claude tests |
| PR #2's end-to-end suite (`e2e/`: the built binary in a fake HOME, parallel hooks, installers on several OSes) isn't ported | Agreed to port it onto `main` (see AGENTS.md) |
| Codex subagents | `codex exec` doesn't delegate; needs an interactive session that spawns one |
| How long Codex waits on thought's hooks | Codex runs every hook synchronously; the detached sender keeps them short, but no one has measured it |
| Ephemeral machines (CI runners, sandboxes) | The sender runs detached after each hook; a machine destroyed right after the last one may lose the unsent tail (see storage-design.md) |
| Interactive Claude Code sessions, `/clear`, `claude -p` launched from Bash | See the open issues in [storage-design.md](storage-design.md) |
