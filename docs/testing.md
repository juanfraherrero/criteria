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
5. **Tests never touch the real `~/.claude`, `~/.codex` or `~/.criteria`**, nor
   a shared database: temp dirs, a temp `HOME`, a throwaway Postgres.
6. The PR description has a test plan (the template has it), saying which
   suites ran and what was checked by hand.

## Suites

| Suite | Where | Run | CI job | Needs |
|---|---|---|---|---|
| Go unit and integration | `*_test.go` | `make test` (gofmt, vet, `go test ./...`) | `test` (Linux, macOS, Windows) | Go |
| Release build | `.goreleaser.yaml`, installers | `goreleaser release --snapshot --clean` | `release-snapshot` | goreleaser |
| Server unit | `server/src/**/*.spec.ts` | `cd server && npm test` | `server` | Node 24 |
| Server e2e | `server/test/*.e2e-spec.ts` | `cd server && DATABASE_URL=… npm run test:e2e` (creates an `e2e` organization, owner and token) | `server` | a migrated Postgres, as `criteria_writer` |
| Migrations | `server/drizzle/` | `npm run db:migrate` twice | `server` | Postgres, as `criteria_admin` |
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

### Go: `cmd/criteria` (the hook command)

| Test | Guarantees |
|---|---|
| `TestHookNeverFailsNorPrints` | A hook always exits 0 and prints nothing to stdout, whatever it gets: empty input, not JSON, no event name, a JSON array, an unknown agent. (Agents inject a hook's stdout into the model's context, and a non-zero exit reaches the user.) |
| `TestHookRecordsNothingWithCRITERIA_RECORD0` | With `CRITERIA_RECORD=0` (the analysis harness's own agent runs) a hook spools nothing and prints nothing; without it the same event is spooled. |
| `TestHookStoresEventAndTranscript` | A hook call stores its event, with the fields it extracts, and the transcript's new lines in the spool; nothing printed. |
| `TestCodexDraftTurn` | Codex turn records: a prompt and its answer linked by `parent_id`, with the instructions of that turn (not an earlier one) read from the rollout. |
| `TestHookStartsSendingOnlyWithAServer` | A hook starts a background sender only when a server is configured, and not while one is already running. |
| `TestPromptHookPrintsAdviceAndStillRecords` | On Claude's `UserPromptSubmit`, the server's advice is printed as `hookSpecificOutput.additionalContext` (valid JSON), and the prompt is recorded as before. |
| `TestPromptHookStaysSilentWithoutAdvice` | No stdout and the event still recorded when advice is off (`CRITERIA_ADVISE=0`), the server lacks the endpoint (404), fails (500), has nothing to say, the prompt is the harness's (`<task-notification>`), or the event isn't a prompt; the server is only asked about prompts. |
| `TestCodexPromptHookPrintsAdviceAndStillRecords` | On Codex's `UserPromptSubmit` the advice is printed in the same `hookSpecificOutput.additionalContext` JSON (docs: learn.chatgpt.com/docs/hooks), and the prompt is recorded as before. |
| `TestCodexPromptHookStaysSilentWithoutAdviceOrOnOtherEvents` | Codex hooks print nothing with no advice, with `CRITERIA_ADVISE=0`, or on any event but `UserPromptSubmit` (Stop rejects plain stdout); the server is not asked on those events. |
| `TestPromptHookWithTheServerDown` | An unreachable server: exit 0, nothing printed, the failure in `errors.log`. |
| `TestHookRecordsWhereTheSessionStandsInGit` | `SessionStart` and `UserPromptSubmit` records carry the repo (`owner/name`), branch and commit of `cwd`; other hooks don't run git. |
| `TestCriteriaHome` | The CLI uses `~/.criteria` by default and uses the directory set in `CRITERIA_HOME` when specified. |
| `TestReinstallKeepsTheSavedToken` | Running `criteria install --server URL` again without `--token` keeps the saved token instead of failing; a first install without a token signs in (`criteria login`), which fails while the server is down. |
| `TestReinstallDropsASharedTokenFromBeforeOrganizations` | A saved shared token from before organizations isn't kept on reinstall (the install signs in instead), and `--token` refuses one: only `crt_` tokens are saved. |
| `TestLoginSavesTheTokenOrganizationAndUser` | `criteria login` against a device-flow server: prints the code, opens the link (stubbed browser), polls past `pending`, and saves server, token, organization and user in `config.json`. |
| `TestLoginToAnotherOrganizationStartsANewInstallation` | Signing in again to the same organization keeps the installation ID; another organization gets a new one (a server keeps an installation in its first organization). |
| `TestLoginDeniedSavesNothing` | A denied login is an error and writes no `config.json`; login without any server is refused. |
| `TestLogoutKeepsTheServerAndDropsTheToken` | `criteria logout` removes the token, organization and user, keeping the server for the next login. |
| `TestInstallWithATokenAsksTheServerWhoItIs` | `criteria install --server … --token …` asks `GET /v1/me`, saves the organization and user, and prints who the token is. |
| `TestAnalyzeSyncsAnalyzesAttemptsThenRunsThePipeline` | `criteria analyze` calls `/v1/analysis/sync`, `/v1/analysis/insights` (the per-attempt analysis the pipeline groups) and `/v1/analysis/pipeline`, in that order, with the bearer token; passes the repo and split thresholds, prints the features, attempts analyzed, insights written and the UI link, and never prints the token. |
| `TestAnalyzeLinksToTheServersOwnUI` | Without `CRITERIA_UI`, the printed link is the configured server's own `/ui/insights?repo=owner%2Fname` (trailing slash trimmed), never the hosted UI. |
| `TestAnalyzeAnswersAKeylessServersModelCallsWithTheLocalAgent` | Against a server whose `/v1/analysis/harness` says `model: harness`, `analyze` makes this machine the harness before the first step: workers take jobs from `/next`, answer them with the local agent, resend with the server's issues after a 422, report an agent failure as `error`, send the token on every call, and print how many calls the agent answered and failed. |
| `TestAnalyzeWithoutALocalAgentSaysWhy` | A keyless server and no claude/codex on PATH: `analyze` stops, saying the server has no API key and why no local agent runs. |
| `TestAnalyzeStopsWhenTheServerRefusesTheToken` | A 401 on the capabilities call stops `analyze` before any step. |
| `TestAnalyzeStopsWhenSyncFails` | A failed sync (e.g. 403) is reported with the server's status and the pipeline is not run. |
| `TestAnalyzeStopsWhenAttemptAnalysisFails` | A failed attempt analysis (e.g. 500) is reported as `attempts:` with the server's status and the pipeline is not run. |
| `TestAnalyzeOmitsUnsetSplitThresholds` | Without `--min-split`/`--min-leaf`, the request leaves them out so the server's defaults apply. |
| `TestCodexTurnRecordsAreSpooled` | Codex turn records also go to the spool (`kind: turn`, with a seq): the prompt once, despite a retried submit, then its answer. |
| `TestCodexThreadCost` | The detached process requests the matching thread over a temporary Unix socket. It stores native USD including zero and excludes account details, estimates, negative amounts and other threads. |
| `TestPromptHookSendsTheAdviseMode` | The prompt hook sends mode ask by default and assume when CRITERIA_ADVISE_MODE=assume. |
| `TestHookAttachesTheEvalMarkerOnlyWhenBothVarsAreValid` | eval {of, side} is spooled on SessionStart and UserPromptSubmit only when both variables are valid, never on other events. |
| `TestPromptHookSendsTheEvalMarkerToAdvise` | With `CRITERIA_EVAL_OF` and `CRITERIA_EVAL_SIDE=with` the advise request carries the eval marker; an invalid side or unset variables send none. |

### Go: `cmd/criteria` local server (`up_test.go`: `criteria up` / `criteria down`)

| Test | Guarantees |
|---|---|
| `TestUpStartsTheServerSavesItsTokenAndInstallsTheAgents` | `up` writes compose.yaml and initdb (readable by Postgres's own user: 0755), a private `.env` (0600) with fresh distinct secrets, the first free API port from 3400 bound to 127.0.0.1 and the release's image; starts Postgres, migrates, starts the API and creates the organization with the detected GitHub login, in the `criteria-up` Compose project and in that order; saves the server and token, installs Claude and Codex, prints the UI and the token, opens the UI. |
| `TestUpAgainKeepsTheSecretsAndAWorkingToken` | A second `up` keeps `.env`'s secrets and port, doesn't pull an image it has, makes no new token and doesn't print the kept one; a saved token the server no longer accepts is replaced. |
| `TestUpBuildsTheReleaseSourceWhenThereIsNoImage` | When the release's image can't be pulled, `up` downloads the tag's source archive, builds `server/` as `criteria-server:<version>` and uses it; `--no-install` leaves the agents alone. |
| `TestUpCreatesTheRolesWhenPostgresSkippedInitdb` | When Postgres has neither app role (its initdb/ didn't reach the container), `up` runs the roles script inside the db container before migrating; when they exist it doesn't. |
| `TestADevelopmentBinaryBuildsMain` | A `dev` binary never pulls: it builds `main`'s source. |
| `TestExtractServerRefusesPathsOutsideIt` | A source archive entry that climbs out of `server/` is never written. |
| `TestUpOpenListensOnTheNetworkAndSaysHowToJoin` | `--open --port` binds 0.0.0.0 on that port, honours `CRITERIA_IMAGE`, prints the `install.sh` line for other machines and the plain-HTTP warning. |
| `TestUpExplainsWhatIsMissing` | No Compose, no Docker daemon or a taken `--port` each stop `up` with a message saying what to do. |
| `TestDownKeepsTheDataUnlessPurged` | `down` without a server says so; `down` stops the project and keeps `.env` and the volume; `down --purge` removes the volume (`-v`) and `.env`. |
| `TestParseTokenReadsInitsOutput` | The owner's token is read from `admin.js init`'s `token` line; an error has none. |

### Go: `cmd/criteria` live notes (`notes_test.go`: MCP server, `criteria note`, hooks, install)

| Test | Guarantees |
|---|---|
| `TestMCPServerListsAndCallsTheNoteTools` | `criteria mcp` speaks MCP over stdio: `initialize` echoes the protocol version with the `tools` capability, notifications get no answer, `ping` answers, `tools/list` gives write/search/vote with object schemas; a write stores the note with the session's id, branch and `swarm` scope; search finds it with its id; an empty text is an `isError` result; a refute is counted locally; an unknown method is error -32601. |
| `TestMCPToolsWithoutASessionSayHowToFixIt` | Outside any known session the tools answer an `isError` result that names `CRITERIA_SESSION_ID`. |
| `TestNoteCommandWritesSearchesVotesAndLists` | `criteria note write --kind --files --scope`, `search`, `vote` and `list` do from a shell what the tools do (a confirmation shows as `+1`); an unknown kind or vote is an error. |
| `TestHooksTeachTheToolsAndDeliverNotesFromParallelSessions` | Claude and Codex SessionStart print one JSON object with the tools' instructions for the repo; a note written by a parallel session arrives once, marked unverified, in another session's PostToolUse; every event is still spooled. |
| `TestHooksStaySilentWithNotesOffOrOutsideARepository` | With `CRITERIA_NOTES=0`, or outside a GitHub repository, hooks print nothing for live notes. |
| `TestInstallRegistersTheMCPServerWithTheAgentsOwnCLI` | `install` registers `criteria mcp` with `claude mcp add --scope …` / `codex mcp add` (removing a previous registration first), `uninstall` removes it; without the agent's CLI it prints the command to run. |
| `TestClaudePostToolUseRunsSyncSoItCanDeliverNotes` | Claude's `PostToolUse` hook is installed sync with a 5 s timeout. |

### Go: `internal/notes` (live notes: index, sessions, relevance, delivery, sync)

| Test | Guarantees |
|---|---|
| `TestScoreRanksSharedFilesAndTopicAboveTheThreshold` | A note about the same file or the same topic as a session's first prompt and files scores above `Threshold`; an unrelated one doesn't. |
| `TestScoreAnExplicitSwarmReachesOnAnyTopicOverlap` | Sessions of the same `CRITERIA_SWARM` get each other's notes on any topic overlap; a different swarm gets nothing from the swarm boost. |
| `TestScoreNeverForOtherRepositoriesDeadOrNotYetActiveSessions` | Score is 0 for another repository's notes, refuted or expired ones. |
| `TestIndexAddsMergesFromTheServerAndPrunesExpired` | `Add` fills id, status and expiry; `Merge` lets the server's copy win by clientId, keeps the cursor and drops expired notes. |
| `TestIndexIsSafeForParallelHooks` | Hooks writing the index at once lose nothing (file lock, atomic rename). |
| `TestSessionsRememberTheFirstPromptFilesAndAreFoundByDirectory` | A session keeps its first prompt only and the files its tools touched (relative to its directory); `FindSession` finds the most recent session by directory, or by `CRITERIA_SESSION_ID`. |
| `TestDeliverSendsRelevantNotesOnceToEachContext` | Relevant notes go once to each context (main session and each subagent), never back to their author's session, and each delivery is queued for the server. |
| `TestDeliverCapsAndMarksPossiblyStaleNotes` | At most `MaxPerDelivery` notes and `MaxDeliveryChars` per delivery; a note whose files changed since its commit is marked "possibly stale". |
| `TestVotesAndExpiryFollowTheRules` | Swarm notes live 24 h, repo notes 14 days; a confirmation extends, two refutations (or more than confirmations) refute. |
| `TestInstructionsNameTheToolsAndTheWriteRule` | The SessionStart instructions name the three tools, the shell fallback and when to write, under 1,500 characters. |
| `TestSyncPushesNotesVotesAndDeliveriesThenPullsSinceTheCursor` | `Sync` posts new notes (with clientId and installation), votes and deliveries, then pulls each active repo since its cursor, at most every 30 s unless forced. |
| `TestSyncKeepsEverythingWhenTheServerIsDown` | With the server down nothing queued is lost; the next sync sends it. |

### Go: `internal/harness` (the local agent answering a keyless server)

| Test | Guarantees |
|---|---|
| `TestClaudeGetsTheSchemaNoToolsAndCriteriaOff` | `claude -p` gets the job's JSON Schema (`--json-schema`), system prompt, the model's alias, no tools and the prompt on stdin, runs in an empty temporary directory that is removed after, with `CRITERIA_RECORD=0` overriding the parent's; `structured_output` and the token usage come back. |
| `TestClaudeFeedbackAndFailures` | A rejected answer's issues are appended to the prompt; without `structured_output` the JSON in `result` is used; `is_error` and a failed run are errors. |
| `TestCodexReadsItsLastMessage` | `codex exec --sandbox read-only` gets the system prompt, the prompt and the schema on stdin; the answer is read from `-o` (a fenced JSON block too), inside the temporary directory. |
| `TestDetectPrefersClaudeAndHonoursCRITERIA_HARNESS` | Claude is picked before Codex; `CRITERIA_HARNESS` chooses; no agent or an unknown one is an error. |
| `TestExtractJSONAndModelAlias` | The JSON object is found whole, in a fence, or as the first balanced object (braces inside strings, escaped quotes); model ids map to haiku/sonnet/opus. |

### Go: `internal/config` (server, token, installation)

| Test | Guarantees |
|---|---|
| `TestSaveAndLoadKeepTheTokenPrivate` | `config.json` round-trips, a trailing `/` is dropped, and the file is readable only by its owner (it holds the token). |
| `TestEnvironmentOverridesConfig` | `CRITERIA_SERVER` and `CRITERIA_TOKEN` win over `config.json` (CI runners, sandboxes). |
| `TestNoConfigMeansNoServer` | Without a config, nothing is sent: records stay in the spool, as before. |
| `TestValidate` | `--server` must be an http(s) URL with a host; `--token` at least 32 characters. |
| `TestInstallationIDIsCreatedOnceAndShared` | The installation ID is a UUID created once: hooks starting together all get the same one. |

### Go: `internal/sender` (sending the spool to the ingest API)

| Test | Guarantees |
|---|---|
| `TestFlushSendsTheSpoolAndEmptiesIt` | The client identifies itself as `criteria/<version>` and sends the v1 installation version field. The spool goes as docs/ingest-api.md says (seq, kind, agent, session, subagent, readAt, file, raw payload, installation); a transcript line without `promptId` gets the last one seen in the same file; the spool is emptied once everything is acknowledged. |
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
| `TestInstallKeepsUserSettings` | Install adds Criteria's hooks and keeps every other key of the user's `settings.json`, in its order. |
| `TestInstallTwiceIsInstallOnce` | Installing twice leaves the file exactly as installing once. |
| `TestUninstallRemovesOnlyCriteria` | Uninstall removes Criteria's hooks and setting, and nothing of the user's. |
| `TestInstallNewFileAndUninstallEmpties` | Install creates a missing `settings.json` with every event; uninstall leaves `{}`. |
| `TestRefusesInvalidJSON` | A `settings.json` that isn't valid JSON is refused and left untouched. |
| `TestCommand` | The hook command quotes the binary's path (spaces) and uses forward slashes on Windows. |
| `TestOnlyTheSessionEdgesThePromptAndPostToolUseAreSync` | `SessionStart`, `SessionEnd`, `UserPromptSubmit` and `PostToolUse` are installed sync (only a sync hook can add context: advice and live notes); every other event stays async. |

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
| `TestAskGivesUpAfterTheTimeout` | A server that doesn't answer is abandoned after `advise.Timeout` (5 s). |
| `TestAskCapsTheContext` | At most `MaxContext` bytes are added, cut on a character boundary. |
| `TestClaudeOutput` | The output is the JSON Claude Code reads from a `UserPromptSubmit` hook, with the text escaped. |
| `TestCodexOutput` | Codex's `UserPromptSubmit` output is the same JSON shape as Claude's, with the text escaped. |
| `TestEnabledAndWorth` | Advice is on unless `CRITERIA_ADVISE=0`; blank prompts and the harness's own (`<…>`) aren't sent. |
| `TestModeDefaultsToAskAndSendsTheMode` | CRITERIA_ADVISE_MODE is assume only when set to that, and the mode reaches the server in the advise request. |
| `TestTimeoutLeavesRoomForTheLiveLLMCall` | The advise timeout is 5 s, room for the live Haiku call. |

### Go: `internal/eval` (criteria eval: shadow runs)

| Test | Guarantees |
|---|---|
| `TestIsTestPathMirrorsTheServerRule` | The Go test-path rule matches the server's `isTestPath` (spec/test files, `_test.go`, `test_*.py`, test directories) and nothing else. |
| `TestEvaluate` | A run's evaluation has hiddenPassed/hiddenTotal as 1/1 or 0/1 only when hidden tests ran, `testsRun` when the agent changed a test file, and only file names the server accepts. |
| `TestCountPatchLines` | Patch lines are the added and removed lines, not the diff headers. |
| `TestFetchSeed` | The seed is fetched with the bearer token from `/v1/eval/seed/<session>` and read with its feature. |
| `TestFetchSeedFailures` | An unknown session (404), a seed without base commit and a missing server each fail with a clear error. |
| `TestWorktreeAtBaseInsideDevelopersClone` | With `--repo-dir` the shadow gets a detached worktree at the base commit, the developer's clone does not move, and Close removes the worktree. |
| `TestPrepareClonesIntoATempDirAndCloseRemovesIt` | Without `--repo-dir` the repo is cloned into a temp dir, worktrees are cut from it at the base commit, and Close removes it all. |
| `TestPrepareFailureStillCleansUp` | A failed clone leaves no temp dir behind. |
| `TestPrepareUnknownBaseCommit` | A base commit the repository doesn't have is an error. |
| `TestHiddenTestsComeFromTheMergeCommitAndStayOutOfThePatch` | Hidden test files are checked out from the merge commit after the patch is built, so they never count as the agent's work; files the commit lacks are skipped. |
| `TestRunReplaysBothSidesAndUploads` | Both sides run N times with claude's documented command and env (`CRITERIA_EVAL_OF`/`SIDE`, `CRITERIA_ADVISE_MODE=assume`, `CRITERIA_ADVISE=0` only for `without`), each is checked and scored against the hidden tests, and the runs are uploaded to `/v1/analysis/replays` as `eval-<short>-<date>` with task = PR number. |
| `TestRunWithoutAMergedFeatureUsesTheSessionAsTask` | Without a linked PR the task is the short session id and there are no hidden tests. |
| `TestRunCleansUpWhenEveryShadowFails` | When no shadow can run, nothing is uploaded, the summary shows the errors and no worktree is left in the clone. |
| `TestRunUnknownSession` | An unknown session fails before any git work. |
| `TestOSExecutorReportsExitCodesAndTimeouts` | The real executor reports a non-zero exit as a result, a command that can't start as an error, and a timeout as `TimedOut`. |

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
| `loadEnv > stops on a non-Postgres or missing URL, or the removed INGEST_TOKEN, saying which` | The app refuses to start with a `DATABASE_URL` that isn't Postgres or is missing, or with the removed shared `INGEST_TOKEN` set (empty is fine), naming the variable. |
| `loadEnv, analysis keys > starts without the analysis keys, and treats empty values as unset` | `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY` and `GITHUB_TOKEN` are optional; empty values (as compose passes them) mean unset. |
| `loadEnv, analysis keys > refuses a key too short to be real, naming it` | A key that can't be real stops the app, naming the variable. |
| `loadEnv, GITHUB_OWNER_TOKENS > is empty when unset or empty` | Unset or empty (as compose passes it) means no owner tokens. |
| `loadEnv, GITHUB_OWNER_TOKENS > parses owner=token pairs, lowercasing owners` | Comma-separated `owner=token` pairs load into a map keyed by lowercase owner. |
| `loadEnv, GITHUB_OWNER_TOKENS > refuses a malformed entry without echoing the token` | A bad entry stops the app naming the variable and entry number, never the value. |
| `loadEnv, advise fit thresholds > are optional numbers, unset when empty` | `ADVISE_FIT_STRONG` and `ADVISE_FIT_WEAK` are optional fractions in 0..1; empty values (as compose passes them) mean unset, a value above 1 stops the app. |

### Server unit: `server/src/viewer/auth.spec.ts` (the viewer's sign-in)

| Test | Guarantees |
|---|---|
| `master password > verifies the right password against its hash and refuses others` | The master password is checked against its scrypt hash; a near miss or a malformed hash is refused; the hash has no `$` (safe in `.env` and compose). |
| `viewer session > accepts a cookie it signed until it expires` | The signed expiry matches the cookie lifetime of 12 hours or 30 days. |
| `viewer session > refuses a cookie signed with another secret, tampered with, or missing` | A forged, extended or missing cookie doesn't open the viewer. |
| `viewer session > carries the organization and the user, or no user for the master password` | The cookie reads back as the organization and user it was issued for; the master password has no user. |
| `viewer session > refuses a cookie whose organization or user was swapped` | Changing the organization or the user in a signed cookie invalidates it: nobody opens another organization by editing their cookie. |

### Server unit: `server/src/auth/rules.spec.ts` (the organization model's rules)

| Test | Guarantees |
|---|---|
| `claimant > gives a repository to the organization that lists its owner, case aside` | A repository goes to the organization listing its GitHub owner, whatever the case. |
| `claimant > never lets another organization take a listed owner’s repository` | An organization can't claim a repository whose owner another organization lists, even one that takes any repository. |
| `claimant > lets an organization without owners take what nobody lists` | An organization with no GitHub owners claims repositories no one lists (the single-team default). |
| `claimant > keeps an organization with owners to its own` | An organization with owners never claims a repository of an unlisted owner. |
| `autoJoin > joins organizations listing the login or one of its GitHub organizations` | GitHub sign-in joins the organizations that list the account's login or one of its GitHub organizations. |
| `autoJoin > never joins an organization that lists no owners` | An organization without GitHub owners is never joined automatically. |
| `roles and slugs > lets owners and admins manage, not members` | Only owners and admins manage members, tokens and repositories. |
| `roles and slugs > turns a name into a valid slug` | Any organization name becomes a valid URL slug. |

### Server unit: `server/src/auth/tokens.spec.ts` (API tokens and device codes)

| Test | Guarantees |
|---|---|
| `API tokens > are crt_ and 40 base62 characters, all different` | Tokens have the recognisable `crt_` form and don't repeat. |
| `API tokens > are stored as a SHA-256 and shown by a short prefix` | Only a deterministic SHA-256 is stored; lists show the first characters only. |
| `user codes > are XXXX-XXXX without vowels and read back however they are typed` | Device codes avoid words and look-alikes, and lower case, spaces or a missing dash still match. |
| `RateLimiter > allows max hits per window and key` | The unauthenticated endpoints (device codes) are limited per IP and window. |
| `LoginLimiter > blocks an address after 5 failures, until the window passes` | Five wrong passwords lock one address out for the window; others aren't affected. |

### Server unit: `server/src/viewer/pages.spec.ts` (sign-in, device and settings pages)

| Test | Guarantees |
|---|---|
| `pages > leaves out sections that do not apply instead of printing "null"` | The pages' `show` helper drops null sections (e.g. GitHub sign-in when it's off) instead of rendering the text "null". |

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
| `playback > turns a session into timed lines: prompt, advice, tool calls, results, text, cost` | Each line is timed from the transcript's own timestamps, the `[criteria]` advice shows as its own line, failed results are marked, a message repeated per content block counts its tokens once, and the session's reported cost comes along. |
| `playback > shows the original advice in recorded sessions and excludes unrelated hooks` | Replay preserves the advice in the event log, including sessions recorded before the rename. It excludes other tools' context. |
| `playback > plays logged advice once after the matching prompt unless the transcript has it` | The player shows one block after the matching prompt. It uses the recording when both sources have the same advice. |
| `playback > marks subagent lines and ignores events that are not transcript lines` | Subagent steps are marked; hook events don't enter the timeline. |

### Server unit: `server/src/viewer/groups.spec.ts` (the group trees)

| Test | Guarantees |
|---|---|
| `Group trees > nests nodes under their parents, biggest first, with their insights and no-fit attempts` | One root per category, children ordered by member count, each node holds its own insights and only string no-fit ids; a node with no name shows its category. |
| `Group trees > raises the new-category alarm only above 30% unsure` | An unsure rate of 0.3 is quiet, above it raises the alarm; no groups give no trees. |
| `Group trees > reads playbook steps from strings or action and target, and drops anything else` | Steps stored as strings, `{text}` or `{action, target}` become text lines; other values are dropped. |
| `Engine trees > puts attempts on leaves only and the category legacy insights on its tree` | Only leaves carry attempts (with their sessions, cost and outcome); each category tree carries its node-less insights as legacy. |

### Server unit: `server/src/viewer/engine.runs.spec.ts` (the Engine's actions)

| Test | Guarantees |
|---|---|
| `SingleFlight > refuses a second run of the same action and repo while one runs, with the running state` | A second call while one runs is a 409 carrying the running action, repo and start time, and the job does not start. |
| `SingleFlight > lets another repo or another action run meanwhile, and the same one again after it ends` | The guard is per repo and action, and frees the slot when the run ends. |
| `SingleFlight > frees the slot when the job fails` | A failed run does not block the next one. |
| `EngineRuns > calls the existing services with the repo and the pipeline thresholds, one run at a time` | Sync, insights and pipeline call the existing services in process with the request defaults; the pipeline gets the thresholds. |

### Server unit: `server/src/pipeline/pipeline.service.spec.ts`

| Test | Guarantees |
|---|---|
| `PipelineService > groups first, then extracts with the same repo and minCount, and returns both` | Grouping runs before extraction, extraction gets the repo, minCount and force, and the result carries both. |

### Server unit: `server/src/viewer/impact.spec.ts` (cost per success)

| Test | Guarantees |
|---|---|
| `Impact > takes the median of an odd and an even list, and null of none` | The median helper behind the cost medians. |
| `Impact > divides all the cost by the runs that passed the check and the hidden tests` | Cost per success is total cost over runs that wrote code, passed the check and passed every hidden test; the median cost counts only runs that wrote code; no success gives no value. |
| `Impact > measures the share of runs whose own tests run and counts judge verdicts` | Tests-run rate ignores runs that did not report it; judge wins, losses and ties are counted; malformed evaluations are ignored. |
| `Impact > groups per experiment and task, and overall` | Runs split by experiment and task, both sides present, and an overall bucket; no runs give an empty result. |
| `Impact > keeps missing prices unknown and includes real zero costs` | An unpriced run makes the cost unknown. A recorded zero remains zero. |
| `Impact > compares only fully priced task pairs in the same repository and experiment` | The summary drops prompts and excludes tasks with missing prices or different run counts, even if task names repeat. |
| `Impact > pools costs including failures and divides by successful runs across repositories` | Costs and success counts add across repositories before division. A failure still costs money. |

### Server unit: `server/src/viewer/summarize.spec.ts` (one line per event)

| Test | Guarantees |
|---|---|
| `summarize > includes submitted prompts from both agents in conversation only` | A nonempty Claude or Codex submission appears as a user message, even without a transcript. |
| `summarize > shows assistant replies from stop hooks, Codex turns and rollout messages` | Conversation only shows the reply text and skips empty replies. |
| `summarize > reads Claude hooks: prompt, tool call, answer, subagent` | Claude hooks read as prompt, tool + input, answer, subagent start. |
| `summarize > reads Claude transcript lines: text, thinking, tool use and result, and hides meta lines` | Transcript lines read as user/assistant text, reasoning, tool use, tool result; meta lines and non-message lines stay out of the conversation view. |
| `summarize > identifies Criteria context without treating quoted markers as injections` | Claude hook context and Codex developer messages retain the full insight text. User and assistant quotes stay ordinary messages. |
| `summarize > reads Codex rollout items and turn records` | Codex messages, tool calls and turn records (prompt, answer) read right. |
| `summarize > shows the Codex thread total outside the conversation` | The event list shows USD to six decimal places. The conversation omits the cost event. |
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
| `ingestBatchSchema > accepts the eval marker of a replayed session` | An eval {of, side} with side with or without and of up to 200 chars is accepted. |
| `ingestBatchSchema > rejects an eval marker with a side that is neither with nor without` | Another side is refused. |
| `ingestBatchSchema > rejects an eval marker with an id over 200 characters` | An eval.of over 200 chars is refused. |
| `ingestBatchSchema > rejects an eval marker with an unknown field` | The eval object is strict. |
| `ingestBatchSchema > rejects an eval marker without its side` | An eval without side is refused. |

### Server unit: `server/src/ingest/sanitize.spec.ts`

| Test | Guarantees |
|---|---|
| `withoutNul > replaces U+0000 in strings and keys, at any depth` | Postgres jsonb can't hold U+0000: it becomes U+FFFD anywhere in a payload, nothing else changes. |
| `withoutNul > leaves the text "\u0000" (a backslash, then u0000) alone` | Only the real character is replaced, not text that spells it. |

### Server unit: `server/src/ingest/sources.spec.ts` (payloads, per source)

| Test | Guarantees |
|---|---|
| `claude.hook > takes type, turn, call and subagent from the payload; captured_at is when Criteria read it` | `claude.hook@1` extraction: type from `hook_event_name`, turn from `prompt_id`, call from `tool_use_id`, subagent from `agent_id`, `captured_at` = `readAt`. |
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
| `codex > accepts only valid native USD totals for the same Codex thread` | The usage event must match the session and contain a nonnegative safe integer in millionths of a dollar. |
| `codex > reads Criteria's turn records: a prompt, then its answer` | `codex.turn@1`: `prompt-submitted`, then `prompt-answer` (by `parent_id`), turn from `submission_id`. |
| `rejects a kind the agent has no source for` | `claude` + `turn` (no such source) is refused, saying so. |

### Server unit: `server/src/notes/notes.logic.spec.ts` (live notes' rules)

| Test | Guarantees |
|---|---|
| `expiryOf > gives swarm notes a day and repo notes two weeks` | The two lifetimes, the same as the Go client's. |
| `afterVote > extends a note on confirmation, never shortens it` | A confirmation moves the expiry forward, never back. |
| `afterVote > refutes at two refutations or more refutations than confirmations` | When a note stops being shown. |
| `normalizeForDedupe > ignores case, punctuation and spacing, not words` | Rewordings of the same text match; a different word doesn't. |
| `rankNotes > orders by shared words and files, dropping what shares nothing` | Search ranks by shared words and file paths, and leaves out notes that share neither. |
| `rankNotes > uses similarity when vectors are given, words breaking ties` | With embeddings, similarity leads. |

### Server e2e: `server/test/app.e2e-spec.ts` (real Postgres, as `criteria_writer`)

| Test | Guarantees |
|---|---|
| `App (e2e) > GET /health answers ok, without a token` | Health needs no token and reaches the database. |
| `App (e2e) > refuses a missing or wrong token with 401` | No token or a wrong one: 401. |
| `App (e2e) > refuses a malformed envelope with 400, saying where` | A malformed envelope: 400 naming the field. |
| `App (e2e) > stores the valid events, the eval marker, and where the session stood in git, and reports the invalid one` | A batch with one invalid event stores the others with their extracted columns, creates the session with its earliest `captured_at`, stores the hook's `git` in `session_refs` and the eval marker in the session's `data.eval`, and reports the invalid one with its issue. |
| `App (e2e) > stores a payload with U+0000 in it, replaced` | A tool output with a NUL character is stored (as U+FFFD) instead of failing the whole batch with a 500. |
| `App (e2e) > stores nothing twice when Criteria retries` | Resending a batch stores nothing: `accepted: 0`, all `duplicates`. |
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

### Server unit: `server/src/advise/advise.schemas.spec.ts`

| Test | Guarantees |
|---|---|
| `adviseRequestSchema > defaults the mode to ask` | A request without mode parses as ask. |
| `adviseRequestSchema > accepts mode ask` | mode ask is accepted. |
| `adviseRequestSchema > accepts mode assume` | mode assume is accepted. |
| `adviseRequestSchema > rejects any other mode` | An unknown mode fails validation. |

### Server unit: `server/src/advise/advise.logic.spec.ts` (picking advice)

| Test | Guarantees |
|---|---|
| `pickCategory > lets the neighbours above the threshold vote with their similarity` | Neighbours below the threshold don't vote; the category with the highest summed similarity wins. |
| `pickCategory > picks nothing when no neighbour is similar enough` | No neighbour above the threshold → no advice. |
| `adviceText > marks the advice, puts repo facts before questions, and caps it` | The text starts with `[criteria]`, lists repo facts before intent questions, at most 8. |

### Server unit: `server/src/advise/advise.service.spec.ts` (the first-prompt path)

| Test | Guarantees |
|---|---|
| `AdviseService > gives nothing, without any model or log, to a session second prompt` | Only a session's first prompt is advised: a later one gets an empty answer with no Haiku call, no embedding and no `advice_log` row. |
| `AdviseService > replays exactly the original block for eval with, with no model` | An eval shadow `with` gets the block logged for the original session, byte for byte, with no model call and no walk. |
| `AdviseService > gives nothing for eval without, and says so when the original is unknown` | An eval shadow `without` gets nothing; an original session with no logged answer is reported as unknown. |
| `AdviseService > embeds the raw prompt when the Llm fails or is missing` | When Haiku fails or no Llm is configured, the raw prompt is embedded and advice goes on. |
| `AdviseService > without an embedder, picks the group by words as a weak fit, with no model` | Without an embedder the group is picked by the prompt's words (with its category's legacy insights), delivered as a weak fit with no model or embedding call; no fitting group is `no match`, a repo without groups `no embedder`. |
| `AdviseService > embeds the Haiku intent and logs it` | The embedding is of Haiku's one-sentence intent, which is stored in the log row. |
| `AdviseService > gives no advice when the prompt is not a task` | A prompt Haiku flags as not a task gets no advice and no embedding. |
| `AdviseService > walks to the deepest node with enough members and insights` | The walk goes down the group tree and stops at the deepest node with at least 3 members and insights. |
| `AdviseService > gives a strong fit facts, the playbook, done and asks, in the asked mode` | A strong fit gets the whole block (facts, playbook, before finishing, asks) formatted for the requested mode. |
| `AdviseService > gives a weak fit only facts and done` | A weak fit gets only facts and the done list. |
| `AdviseService > gives nothing for a poor fit, and logs where the walk ended` | A poor fit gets no block; the log row still records the node where the walk ended. |
| `AdviseService > says no insights when no node on the path has evidence` | A path without a node holding insights answers `no insights`. |
| `AdviseService > the fit thresholds default to 0.5 and 0.35, and the env overrides them` | A 0.45 cosine is a weak fit by default, strong with `ADVISE_FIT_STRONG=0.4`, and no match when both are raised. |
| `AdviseService > delivers the category legacy insights together with the node ones` | The walked node's pipeline insights and the active legacy insights of its category (repo as fact, intent as ask) go in one block. |
| `AdviseService > delivers the category legacy insights when no node has pipeline insights` | With groups but no pipeline insights on the path, the category's legacy insights are delivered, named after the category root with its member count. |
| `AdviseService > falls back to the legacy vote when the repo has no groups` | A repo without groups uses the category vote and its legacy insights, with no Haiku call. |
| `AdviseService > keeps a repo tree for a minute` | The repo's nodes and insights are cached for 60 s and read again after that. |
| `AdviseService > logs every answer with its block, and answers "" on an error` | Every answer is logged with its block; any failure answers an empty context instead of an error. |

### Server unit: `server/src/advise/advise.repository.spec.ts` (legacy insights as deliverables)

| Test | What it guarantees |
|---|---|
| `legacyDeliverable > maps repo to a fact and intent to an ask, with the evidence length and no saving` | A legacy `repo` insight is delivered as a fact and `intent` as an ask, its evidence is the length of the evidence array, its saving null; other kinds are dropped. |

### Server unit: `server/src/advise/advise.intent.spec.ts` (Haiku intent)

| Test | Guarantees |
|---|---|
| `liveIntent > uses Haiku sentence and the task flag` | The intent is Haiku's sentence and its isTask flag. |
| `liveIntent > falls back to the raw prompt on a failure, an empty intent or no Llm` | A failure, an empty intent or a missing Llm gives the raw prompt, treated as a task. |
| `liveIntent > falls back when Haiku takes longer than the budget` | Haiku taking longer than 2.5 s is abandoned for the raw prompt. |

### Server unit: `server/src/advise/advise.lexical.spec.ts` (advice by words, without an embedder)

| Test | Guarantees |
|---|---|
| `pickByWords > picks the group sharing the most words with the prompt` | The group whose name, category and insights share the most words with the prompt is picked. |
| `pickByWords > needs two shared words and a share of the prompt` | One shared word, or two out of a long prompt (under 15%), picks nothing. |
| `pickByWords > skips groups without insights and prompts without words` | A group with no insights is never picked; a prompt of stop words picks nothing. |

### Server unit: `server/src/analysis/broker.spec.ts` (model calls through the harness)

| Test | Guarantees |
|---|---|
| `LlmBroker > has no model outside an organization or without a harness listening` | Without an organization scope, or with no harness polling for it, a call fails at once with `NoModelError` saying to run `criteria analyze`. |
| `LlmBroker > hands a job to its own organization only, with its JSON schema, and returns the checked answer` | A job goes to its organization's harness only, carries the answer's JSON Schema; an answer from another organization is unknown, one that doesn't match the schema is `invalid` and keeps the job open, a valid one resolves the call with its usage and closes it. |
| `LlmBroker > wakes a waiting harness when a job arrives` | A long poll waiting when the job is created gets it. |
| `LlmBroker > fails the call when the harness reports an error or never answers` | A harness error rejects the call with it (an `LlmError`); no answer in time rejects it too. |
| `LlmBroker > gives the harness draft-07 schemas without $schema, which Claude Code accepts` | The analysis's schemas go out as draft-07 with no `$schema` (Claude Code's `--json-schema` rejects 2020-12). |
| `LlmBroker > stops counting a harness as listening a minute after its last poll` | A harness counts as listening for 60 s after its last poll or heartbeat. |

### Server unit: `server/src/advise/advise.walk.spec.ts` (the walk down the tree)

| Test | Guarantees |
|---|---|
| `walkPath > picks the closest category root, then the closer child down to a leaf` | The path starts at the category root closest to the vector and follows the closer child to a leaf. |
| `walkPath > is empty without nodes` | No nodes give an empty path. |
| `deepestWithEvidence > takes the deepest node with 3+ members and insights` | The deepest node on the path with 3 or more members and at least one insight is chosen. |

### Server unit: `server/src/eval/eval.service.spec.ts` (the eval seed)

| Test | Guarantees |
|---|---|
| `testFilesOf > keeps only the files isTestPath matches` | The seed lists only the PR's files that look like tests. |
| `testFilesOf > is empty without files` | A feature without stored files has no test files. |
| `featureSeed > reads merged state and merge commit` | The feature carries PR number, merged flag and the stored merge commit. |
| `featureSeed > has no merge commit when the sync never stored one` | A pull request synced before merge commits were stored gives `mergeCommit: null`. |
| `EvalService.seed > answers 404 for an unknown session` | An unknown session is a NotFound. |
| `EvalService.seed > assembles repo, base commit, prompt and no feature` | The seed has repo and base commit from the first prompt, the prompt, a null advice block and no feature. |
| `EvalService.seed > returns the block injected on the first prompt` | The seed carries the advice block logged for the session's first prompt (null when none), so eval shadows replay it. |
| `EvalService.seed > includes the linked pull request` | A session whose attempt has a PR gets its feature in the seed. |

### Server unit: `server/src/analysis/github.spec.ts` (the GitHub client)

| Test | Guarantees |
|---|---|
| `GithubClient > reads every page of pull requests, with the token` | Pagination until a short page; the token goes as a bearer. |
| `GithubClient > reads public repositories without a token` | Without `GITHUB_TOKEN` no `Authorization` header is sent. |
| `GithubClient > reads the default branch and a pull request files` | Default branch and changed files are read and validated. |
| `token per owner > parses pairs, trimming and lowercasing owners` | `parseOwnerTokens` handles spaces, case, a `=` inside the token, empty input and malformed entries. |
| `token per owner > uses the owner token, case-insensitively, else the general one, else none` | A repo's owner picks its token regardless of case; other owners use `GITHUB_TOKEN`; with neither, no header. |
| `GithubClient > fails on an error status, naming the endpoint, and on an unexpected shape` | A non-2xx is an error naming the endpoint (no query, no token); a response of the wrong shape is refused. |
| `closedIssues > reads every closing keyword, case-insensitive, without repeats` | close/closes/closed, fix/fixes/fixed and resolve/resolves/resolved, with an optional colon, give the issue numbers in order, once each. |
| `closedIssues > accepts the same repository qualified, and ignores other repositories` | `owner/repo#n` counts only for the same repository (case-insensitive). |
| `closedIssues > ignores mentions that do not close, and empty bodies` | `see #9`, `related to #10` and empty or null bodies close nothing. |

### Server unit: `server/src/pipeline/grouping/kmeans.spec.ts` (spherical k-means)

| Test | Guarantees |
|---|---|
| `kmeans > normalize and cosine behave on basic vectors` | normalize, cosine and centroid give the expected values; a zero vector gives no NaN. |
| `kmeans > separates two well-separated clusters` | k=2 splits two tight, orthogonal clusters along their boundary. |
| `kmeans > is deterministic for the same seed` | The same input and seed give identical results. |
| `kmeans > handles fewer points than k` | With fewer points than k each point is its own cluster; empty input gives empty output. |
| `kmeans > handles identical points without empty clusters or NaN` | Identical points still give k non-empty clusters with finite centroids. |

### Server unit: `server/src/pipeline/grouping/tree.spec.ts` (the bisecting tree)

| Test | Guarantees |
|---|---|
| `buildTree > splits two separated clusters into two leaves` | Two separated clusters become two pure children linked to the root. |
| `buildTree > does not split a small homogeneous set` | A set below minSplit, or without minGain, stays one leaf. |
| `buildTree > respects minLeaf` | A split leaving a half under minLeaf is rejected. |
| `buildTree > uses the injected id generator` | Node ids come from the injected generator, root first. |
| `insert > walks to the right leaf and updates counts and centroid` | An item reaches the closest leaf and every node on the path gains it. |
| `insert > puts a far item in the noFit bucket` | An item below the threshold lands in the node's noFit bucket. |
| `deepestWithEvidence > returns the deepest node with enough members` | The deepest path node with enough members is returned, or null. |
| `inheritIds > keeps ids across a rebuild with a few more items` | A rebuild on slightly grown data keeps the old node ids. |
| `inheritIds > gives unrelated nodes their own id` | Nodes with Jaccard overlap below 0.5 don't take an old id. |
| `noFitAlarms > fires only for a coherent noFit bucket` | An alarm fires for a mutually similar noFit bucket, not a scattered one. |
| `noFitAlarms > needs at least minItems items` | A noFit bucket below minItems never alarms. |

### Server unit: `server/src/pipeline/grouping/classifier.spec.ts` (the category classifier)

| Test | Guarantees |
|---|---|
| `classifier > learns three separable classes` | Softmax regression classifies three separable classes confidently; probabilities sum to 1. |
| `classifier > is unsure on an ambiguous point` | An equidistant point is flagged unsure; a clear one is not. |
| `classifier > is deterministic given the seed and serialises to JSON` | The same seed gives the same model, which round-trips through JSON. |
| `classifier > unsureRate is the share of unsure predictions` | unsureRate is the fraction below the threshold, 0 for none. |

### Server unit: `server/src/pipeline/grouping/grouping.service.spec.ts`

| Test | Guarantees |
|---|---|
| `GroupingService > trains the classifier only with two labels of 3 or more examples` | No model is stored until two labels have 3 examples each; then it is stored with its labels |
| `GroupingService > keeps the Haiku label when the classifier is unsure and flags a new category` | An unsure prediction keeps Haiku's label (also for labels the model never learned); unsureRate above 0.3 sets alarms.newCategory |
| `GroupingService > does not flag a new category when the classifier is sure` | Confident predictions give unsureRate 0 and no alarm |
| `GroupingService > embeds a task text only when it changed` | A second run embeds nothing; a changed intent re-embeds only that attempt |
| `GroupingService > keeps node ids and names across a rebuild, and names only changed nodes` | A rebuild keeps node ids, bumps the version, and asks Haiku to name only nodes whose members changed |
| `GroupingService > puts every attempt in each node on its path` | A node's members are its whole subtree: the root has all, each child its own half, at depth 1 |
| `GroupingService > without an embedder, makes one named group per category and keeps it while its members do` | Without an embedder there's no clustering: one root per category with all its attempts, a zero centroid, no classifier; a rerun with the same members keeps ids and names without asking a model; a new member renames only its group. |
| `GroupingService > leaves names empty when there is no model to ask, and fails on any other model error` | `NoModelError` leaves a group unnamed and grouping goes on; any other model error fails the run. |

### Server unit: `server/src/pipeline/complexity/complexity.spec.ts` (a task's complexity score)

| Test | Guarantees |
|---|---|
| `complexity > scores a tiny change 1` | A one-file, few-line change scores 1. |
| `complexity > scores a medium change 3` | A 5-file, 150-line, 2-area change scores 3. |
| `complexity > scores a large cross-cutting change 5` | A 40-file, 2500-line, 6-area change with 12 new files scores 5. |
| `complexity > weighs test files less than code` | The same change made mostly of tests scores lower, so tests are not penalised. |
| `complexity > is deterministic and explains itself` | The same input gives the same score, with reasons. |
| `complexity > survives an empty shape` | An all-zero shape scores 1 without dividing by zero. |
| `shapeFromFiles > sums lines and counts files and new files` | Additions, deletions, files and added files are summed from the file list. |
| `shapeFromFiles > counts distinct top-level areas, with root files as one area` | Areas are distinct first path segments; root files share one. |
| `shapeFromFiles > recognises spec, test, __tests__ and _test.go files` | Test paths are recognised and ordinary code is not. |
| `shapeFromFiles > handles no files` | An empty file list gives zero files and areas. |

### Server unit: `server/src/pipeline/complexity/efficiency.spec.ts` (expected cost and the efficiency index)

| Test | Guarantees |
|---|---|
| `median > takes the middle of an odd count` | The median of an odd-length list is its middle value. |
| `median > averages the middle two of an even count` | The median of an even-length list averages the two middle values. |
| `expectedCost > uses the most specific level with enough attempts` | The first level with at least minCount same-complexity attempts wins. |
| `expectedCost > falls back from node to parent to repo when counts are short` | Levels with too few attempts are skipped in order. |
| `expectedCost > counts only attempts with a cost and the same complexity` | Attempts without a cost or of another complexity don't count. |
| `expectedCost > returns null when no level qualifies` | No qualifying level gives null. |
| `expectedCost > honours a custom minCount` | minCount changes the threshold. |
| `efficiencyIndex > is cost over expected` | The index is cost divided by expected cost. |
| `labelAttempt > labels anything not merged as failed` | A non-merged attempt is failed. |
| `labelAttempt > labels a merged attempt at the goodMax edge as good` | Index exactly 1.0 is good (inclusive). |
| `labelAttempt > labels a merged attempt just above goodMax as costly` | Index 1.01 is costly. |
| `labelAttempt > labels a merged attempt with unknown index as costly` | A merged attempt with no index is costly, not good. |
| `labelAttempt > accepts a custom goodMax` | goodMax moves the good/costly boundary. |
| `rateAttempts > attaches expected cost, index, level and label to each attempt` | Each attempt gets its expected cost, index, level and label. |
| `expectedCost fallback > lets only the last level qualify with fewer attempts` | With `fallbackMinCount`, only the last level (the repo) qualifies with fewer attempts than `minCount`; without it nothing does. |
| `expectedCost fallback > never raises the bar above minCount` | The fallback threshold is `min(minCount, fallbackMinCount)`. |
| `expectedCost fallback > rates a small repo through rateAttempts` | A repo under `minCount` attempts still rates its attempts (good and costly) through the fallback. |

### Server unit: `server/src/pipeline/extract/friction.spec.ts` (what a session learned late)

| Test | Guarantees |
|---|---|
| `signals > flags a developer prompt after the first turn, not the first one` | A prompt after the first turn is a dev_correction with its turn and cost share; a single-prompt session has none. |
| `signals > flags a failed step followed within 3 steps by a different successful one of the same tool` | A failed npm test followed by a successful make check is failed_then_changed. |
| `signals > does not flag a failure that was retried unchanged, fixed too late, or never fixed` | Identical retries, late fixes or no fix never signal. |
| `signals > reports exploration before the first edit once, with its count, from 4 reads or searches` | Four or more reads before the first edit give one signal with the count; three give none. |
| `signals > does not report exploration when the session never edits` | A session without edits has no exploration signal. |
| `signals > flags files edited but absent from finalFiles, only when finalFiles is given` | Edited files missing from the final files are redone_work, only when final files are given. |
| `signals > gives a zero costShare to an empty session without dividing by zero` | An empty session gives cost share 0, not NaN. |
| `recurring > groups facts by normalised key and counts distinct sessions, not repeats` | Variants of a fact group together and a session counts once. |
| `recurring > respects minSessions and sorts by count` | Groups below minSessions are dropped; the rest sort by sessions. |
| `recurringBySimilarity > makes two differently-keyed, same-meaning facts recur` | Two sessions' facts with different keys but close vectors form one recurring fact. |
| `recurringBySimilarity > keeps unrelated facts apart` | Facts with distant vectors stay in separate clusters. |
| `recurringBySimilarity > still matches an exact key without vectors, and counts sessions once` | The exact-key pass works without vectors and a session counts once. |
| `recurringBySimilarity > uses the most central text as the insight text` | The cluster's text is the member closest to its mean. |

### Server unit: `server/src/pipeline/extract/pattern.spec.ts` (what successful attempts share)

| Test | Guarantees |
|---|---|
| `normalizeStep > maps Read to read and Edit, Write and MultiEdit to edit, with relative paths and no line ranges` | Read and edit steps become read/edit of a clean path. |
| `normalizeStep > maps Grep and Glob to a bare search` | Grep and Glob become a search step. |
| `normalizeStep > keeps the subcommand for make, npm, npx, go and git, and only the binary for others` | Commands normalise to the binary plus the subcommand where it matters. |
| `normalizeStep > looks past cd and pipes to the command that matters` | cd prefixes and pipes don't hide the real command. |
| `normalizeStep > splits a command line into its commands and keeps every one` | Split on `&&`, `||`, `;` and pipes: `normalizeCommand` returns one run step per command of a chained line (`make setup && make check` is two), and `normalizeSteps` flattens them. |
| `normalizeStep > treats read-only shell commands as noise` | head, tail, grep, rg, find, wc, sed -n, awk, sort, uniq, diff and git ls-files/log/status/diff/show are dropped; `sed -i` and `git commit` are not. |
| `normalizeStep > collapses consecutive duplicate steps` | The same step twice in a row counts once; a repeat after another step stays. |
| `normalizeStep > drops noise commands: ls, pwd, cat, echo, cd` | Noise commands are dropped. |
| `normalizeStep > keeps other tools by name` | Unknown tools become an other step with their name. |
| `lcs > returns the longest common subsequence of two normalised sequences` | lcs returns the ordered shared steps. |
| `lcs > is empty when nothing is shared` | Disjoint or empty inputs give an empty lcs. |
| `consensus > recovers the ordered core of 3 sessions from the noise around it` | The route-edit-spec-check core comes out in order from three noisy sessions. |
| `consensus > keeps a step 2 of 3 sessions share with its support, and drops it above the bar` | Support is reported and minSupport is honoured. |
| `consensus > returns nothing for no sequences` | No sequences give no consensus. |
| `doneSteps > returns the steps most sequences end with` | Steps most sequences end with are the definition of done. |
| `doneSteps > prefers the run steps of the last 5 steps, over a trailing edit` | Verification wins: the run steps common to the end of most sequences (last 5 steps), in support order, even when an edit comes last. |
| `doneSteps > falls back to the last 3 steps of any kind without run steps` | Without run steps in the tail, the earlier behaviour applies: the last 3 steps of any kind; earlier steps never count. |
| `discriminative > keeps steps more frequent in good sequences than in bad ones` | Steps more frequent in good sequences are kept with both rates. |
| `discriminative > treats a step missing from every bad sequence as rate 0` | With no bad sequences the bad rate is 0. |

### Server unit: `server/src/pipeline/extract/contrast.spec.ts` (what made the difference)

| Test | Guarantees |
|---|---|
| `pairs > pairs every good winner with every costly or failed loser of the same feature, first` | Same-feature pairs come first, then twins. |
| `pairs > does not pair good attempts of different features, or two goods` | Different features and good-with-good never pair. |
| `pairs > matches twins by closest similarity among attempts of equal complexity` | A twin is the most similar non-good attempt of equal complexity. |
| `pairs > uses a custom similarity and never reuses a loser` | A custom similarity is honoured and a loser pairs once. |
| `pairs > skips twins when there are no vectors and no similarity` | No twins are invented without vectors or a similarity. |
| `aggregate > keeps differences seen in at least minPairs pairs, with their mean gap` | Only differences in enough pairs survive, with their mean gap. |
| `aggregate > drops a difference that shows up on both sides` | Inconsistent differences are excluded. |
| `aggregate > reports the side that has it and counts a pair once per key` | The direction is reported and a pair counts once per key. |
| `aggregate > excludes chance differences however often they repeat` | chance never becomes an insight. |
| `aggregate > sorts by pairs times mean gap` | Insights sort by pairs × mean gap. |
| `same-feature pairs without a cost > a merged attempt with no index beats the closed ones of its feature` | A merged attempt without an index is the winner of same-feature pairs. |
| `same-feature pairs without a cost > is not a twin: twins still need an index, and an unrated winner is never a loser` | Twins need an index, and an unrated merged attempt is never the bad side. |
| `selectPairs > spreads the cap across features round-robin` | The pair cap takes one pair per feature per round, so no feature is starved. |
| `selectPairs > takes twins only after the same-feature pairs` | Twins fill what the same-feature pairs leave under the cap. |
| `aggregateBySimilarity > counts differently-keyed differences with the same meaning as one` | Differences with other keys but close vectors count as one across pairs. |
| `aggregateBySimilarity > keeps unrelated differences apart` | Differences with distant vectors never merge. |
| `task key > is the first closed issue, else the pull request` | The task key is `issue:<first closed>`, else `pr:<n>`, else none. |
| `task key > pairs attempts of different pull requests that close the same issue` | A winner and a loser from different PRs with the same issue key form a same-feature pair; another issue does not pair. |
| `task key > without a task key, different features do not pair` | Without a task key the feature id is the task, so different features do not pair. |
| `mergeClusters > merges the clusters of a group and keeps the biggest one central` | The LLM's groups merge clusters; the merged one keeps the central member of its biggest part. |
| `mergeClusters > ignores out-of-range, repeated and single-cluster groups` | Bad positions are ignored and a cluster joins only the first group naming it. |
| `mergeClusters > changes nothing without groups` | No groups, no change. |
| `similarityThreshold > is optional and bounded to 0.5-0.95` | The request accepts 0.5 to 0.95 and rejects anything else. |
| `similarityThreshold > only a non-default value changes the extract hash` | The default 0.7 keeps the hash; another value is a new run. |

### Server unit: `server/src/pipeline/extract/prompts.spec.ts` (the extraction prompts)

| Test | Guarantees |
|---|---|
| `extract prompts > parses a valid friction answer and rejects a bad source` | The friction schema accepts a valid answer and rejects an unknown source. |
| `extract prompts > parses a valid pair analysis and rejects an unknown kind` | The pair schema accepts a valid answer and rejects an unknown kind. |
| `extract prompts > tells both LLM steps to give facts only, no final-diff code, and chance when unclear` | Both prompts demand facts only, no final-diff code, and chance when unclear. |
| `extract prompts > renders signals with their index, share and context` | The friction prompt carries each signal's index, kind, share and context. |
| `extract prompts > puts both digests and their metrics in the pair prompt` | The pair prompt carries both digests and their metrics. |

### Server unit: `server/src/pipeline/extract/extract.service.spec.ts` (stage C wired: per-node extraction)

| Test | Guarantees |
|---|---|
| `ExtractService friction > keeps only facts knowable at the start, and a fact that recurs becomes an insight` | Facts with knowableAtStart false are dropped; a tool fact seen in every member becomes one friction insight of kind fact with every session as evidence. |
| `ExtractService friction > a developer fact is an ask, a tool fact is a fact, and the saving is the cost share times the median cost` | A developer-sourced fact is kind ask; saving_usd is the mean signal cost share times the median member cost. |
| `ExtractService friction > needs 2 members: a node with one member sends nothing to the LLM` | A node with one member writes no friction insights and calls no LLM for it. |
| `ExtractService friction > sends only attempts that have signals` | Attempts without signals are not sent to Haiku. |
| `ExtractService pattern > with 3 good attempts writes a playbook of the steps the bad ones lack, and a done list` | From 3 good attempts: a playbook (steps filtered by discriminative against the non-good ones, source pattern) and a done insight. |
| `ExtractService pattern > writes the done text as just the steps and the playbook text as a one-liner` | The done text is the steps joined with ", then " (no header), the playbook text is "Path of N good attempts", and a chained command line gives separate steps. |
| `ExtractService pattern > with only 2 good attempts writes nothing` | Fewer than 3 good attempts give no pattern insights. |
| `ExtractService pattern > without non-good attempts the consensus is not filtered` | With no non-good attempts the playbook is the whole consensus. |
| `ExtractService contrast > needs a good attempt and a non-good one` | All good, or none good, makes no pair and no Sonnet call. |
| `ExtractService contrast > maps differences to kinds and keeps pairs and gap` | Context differences become fact (ask when they are about the developer), verification becomes done; chance, decision and bad-side differences are dropped; evidence_count is the pairs and saving_usd is mean gap times median cost. |
| `ExtractService contrast > a difference seen in fewer than 3 pairs is not an insight` | aggregate runs with minPairs 3. |
| `ExtractService contrast > analyses at most 20 pairs per node` | Contrast sends at most 20 pairs to Sonnet per node. |
| `ExtractService writing > reports usage per model and goes deepest nodes first` | Nodes are extracted deepest first; usage is summed per model. |
| `ExtractService writing > replaces the node insights of an earlier run and leaves legacy ones` | A run replaces the node's pipeline insights (no accumulation) and legacy rows survive. |
| `ExtractService writing > answers 503 without an LLM` | Without an Anthropic key the service answers 503. |
| `ExtractService similarity and diagnostics > facts with different keys and the same meaning become one insight with every session` | Facts worded and keyed differently by each session but close in meaning group into one insight whose evidence is every session. |
| `ExtractService similarity and diagnostics > without an embedder the same facts do not recur` | Without an embedder only exact keys match, so the differently-keyed facts stay apart. |
| `ExtractService similarity and diagnostics > a failing embedder falls back to exact keys instead of failing the run` | An embedding error degrades to key matching; the run still completes. |
| `ExtractService similarity and diagnostics > a merged winner without a cost still pairs with the closed attempts of its feature` | A merged attempt with no cost pairs with its feature's closed attempts, and the counters show it as null-cost. |
| `ExtractService similarity and diagnostics > spreads the 20-pair cap across features` | With more same-feature pairs than the cap, exactly 20 are analysed. |
| `ExtractService similarity and diagnostics > returns the counters of each node` | Each node reports its signals, facts, clusters, ratings, pairs and differences. |
| `ExtractService same task, different pull requests > attempts of different PRs that close the same issue pair up and give a contrast insight` | Attempts with their own PR that close the same issue give same-feature pairs, no twins, and a contrast insight. |
| `ExtractService same task, different pull requests > without a closed issue each pull request is its own task` | Different PRs with no closed issue do not pair. |
| `ExtractService LLM canonicalisation > merges the clusters the LLM says are the same and counts them` | Fact clusters the LLM groups become one insight; `factClustersAfterLlm` shows it. |
| `ExtractService LLM canonicalisation > keeps the embedding clusters when the LLM fails` | An LLM error keeps the embedding clusters and the run completes. |
| `ExtractService LLM canonicalisation > merges differences too` | The same pass merges difference clusters (`differenceClustersAfterLlm`). |
| `ExtractService LLM canonicalisation > a non-default threshold is passed through to the clustering` | `similarityThreshold` changes how many clusters the embeddings make. |
| `ExtractService incremental > skips a node whose members and analyses did not change, and redoes the ones that did` | A second run skips every node with no LLM call; one re-analysed member redoes only the nodes that contain it. |
| `ExtractService incremental > force redoes every node even when the hash is unchanged` | `force: true` ignores `extract_hash`: nothing is skipped and every node is extracted again. |
| `ExtractService incremental > the hash depends on the members and their analysis times, not on their order` | The extract hash ignores member order and changes with the member set or an analysis time. |
| `ExtractService small repos > a repo under 10 attempts still gets a pattern insight, through the repo fallback` | With 5 attempts (3 good) the repo level rates them through the fallback and a playbook is written. |
| `ExtractService small repos > with only 2 attempts at the repo level nothing qualifies` | Under the fallback's 3 attempts no attempt is rated, so no pattern insight. |
| `ExtractService small repos > a lower minCount is a new run for an already extracted node` | A non-default `minCount` changes the extract hash, so an unchanged node is extracted again. |
| `ExtractService small repos > the hash changes with a non-default minCount only` | `minCount` 10 keeps the earlier hash; another value changes it. |

### Server unit: `server/src/pipeline/deliver/block.spec.ts` (the advice block of a session's first prompt)

| Test | Guarantees |
|---|---|
| `fitFor > is strong at the strong threshold with enough members` | A similarity of exactly 0.5 on a node with at least 3 members is a strong fit. |
| `fitFor > downgrades to weak when the node has too few members` | A high similarity on a node with fewer than 3 members is only weak. |
| `fitFor > is weak from the weak threshold up to the strong one` | Similarity from 0.35 up to just below 0.5 is weak. |
| `fitFor > is none below the weak threshold` | Similarity just below 0.35 is none. |
| `fitFor > honours custom thresholds` | Custom strong and minMembers values change the fit decision. |
| `rank > orders by evidence times saving, highest first` | Insights are ordered by evidence × savingUsd, descending. |
| `rank > values an unmeasured saving at a small default` | A null saving ranks as 0.01, so it beats a measured 0.001 saving. |
| `rank > puts stale insights last whatever their score` | A stale insight goes after every fresh one. |
| `rank > breaks ties by id and does not mutate its input` | Equal scores are ordered by id and the input is unchanged. |
| `select > keeps every kind on a strong fit` | A strong fit keeps facts, asks, playbooks and done items. |
| `select > drops asks and playbooks on a weak fit` | A weak fit keeps only facts and done items. |
| `select > selects nothing without a fit` | A fit of none selects nothing. |
| `select > caps the result after ranking` | maxItems keeps the top-ranked insights. |
| `buildBlock > renders the exact text of a strong fit in ask mode` | The strong-fit text is exact, with asks phrased "ask the developer before starting". |
| `buildBlock > renders the exact text of a strong fit in assume mode` | The same insights render with asks phrased "assume the most reasonable answer and state it". |
| `buildBlock > renders the extractor's playbook and done insights cleanly, with no repeated header` | A playbook renders as a numbered "Path that worked" list and a done insight as one line under "Before finishing", with no header of their own. |
| `buildBlock > returns null when the fit is none` | A fit of none produces no block. |
| `buildBlock > returns null when nothing is deliverable` | An empty insight list produces no block. |
| `buildBlock > leaves asks and the playbook out on a weak fit` | A weak-fit block has only facts and done items. |
| `buildBlock > omits empty sections` | Only the header and non-empty sections appear. |
| `buildBlock > reports insight ids and kinds in output order` | insightIds and kinds follow the rendered order: facts, playbook, done, asks. |
| `buildBlock > honours maxItems and reports only what was rendered` | Only the capped, rendered insights are reported. |

### Server e2e: `server/test/eval.e2e-spec.ts` (GET /v1/eval/seed)

| Test | Guarantees |
|---|---|
| `GET /v1/eval/seed (e2e) > returns the repo, the commit and prompt of the first developer prompt, and the merged feature` | Against Postgres, the seed skips the harness's `<…>` prompt, takes the commit recorded at the first developer prompt, and joins session, attempt and feature with the merge commit and test files. |
| `GET /v1/eval/seed (e2e) > answers 404 for an unknown session` | An unknown session id is a 404. |
| `GET /v1/eval/seed (e2e) > needs the ingest token` | Without or with a wrong token the endpoint answers 401. |

### Server e2e: `server/test/pipeline.e2e-spec.ts` (grouping and extraction over real Postgres)

| Test | Guarantees |
|---|---|
| `Pipeline grouping (e2e) > rejects a missing token and an invalid body` | 401 without the ingest token; 400 for a bad repo or an unknown field |
| `Pipeline grouping (e2e) > builds and stores the tree, the classifier and the names` | The endpoint stores groups, group_members, the category model and task embeddings for this run's repository. Earlier test data does not affect the count. |
| `Pipeline grouping (e2e) > rebuilds with the same node ids, a new version, and no new embeddings or names` | A second run keeps every node id, bumps version to 2, and calls neither the embedder nor Haiku |
| `Pipeline grouping (e2e) > takes the split thresholds from the request` | minSplit in the body changes the tree (no split above the group size) |
| `Pipeline grouping (e2e) > extracts friction, pattern and contrast insights onto the nodes` | After POST /v1/analysis/pipeline, nodes hold friction (fact and ask), pattern (playbook and done) and contrast (fact and done, 3 pairs) insights with node_id, evidence and evidence_count; the legacy insight stays active. The LLM words and keys each fact differently per call, so the insights only exist because facts and differences group by meaning (fake embeddings); the node's counters are returned. |
| `Pipeline grouping (e2e) > skips unchanged nodes on a second run, and extracts alone what changed` | A second run skips all 4 nodes (the hash survives the tree rebuild); after one analysis changes, POST /v1/analysis/pipeline/extract redoes only its leaf and root, reports usage per model and replaces rather than accumulates. |
| `Pipeline grouping (e2e) > validates the extract request` | POST /v1/analysis/pipeline/extract needs the token and a strict `{repo}` body. |
| `Pipeline grouping (e2e) > pairs attempts of different pull requests that close the same issue, and a contrast insight comes out` | Eight PR-features closing issue #7 give same-feature pairs and stored contrast insights; a threshold below 0.5 is a 400. |

### Server e2e: `server/test/codex.e2e-spec.ts` (Codex attempts through the pipeline)

| Test | Guarantees |
|---|---|
| `Codex attempts in the insight pipeline (e2e) > gives a Codex attempt an estimated cost and steps the extraction understands` | Codex rollout lines ingested over HTTP give a digest with an estimated cost (`costSource: estimated`) and readable shell and patch steps. |
| `Codex attempts in the insight pipeline (e2e) > uses reported thread USD in the digest and viewer instead of the token estimate` | After HTTP ingestion the digest, attempt and trace use the cumulative reported cost. The viewer excludes token estimates. |
| `Codex attempts in the insight pipeline (e2e) > extracts a playbook from Codex steps` | With no stored cost, the pipeline rates Codex attempts by their estimated cost and writes a playbook and a done list from their steps. |

### Server e2e: `server/test/engine.e2e-spec.ts` (the Engine API over real Postgres, fake LLM, embedder and GitHub)

| Test | Guarantees |
|---|---|
| `Engine (e2e) > keeps the API and the actions closed without a session, and validates the repo` | The data and the three actions are 401 without a session; a bad repo, a missing repo or an unknown field is 400. |
| `Engine (e2e) > answers an empty list for a repo with no groups, 404 for one of no organization` | A repository of the organization without groups gets an empty list; one that isn't the organization's is a 404. |
| `Engine (e2e) > runs sync in process and returns the service result` | The sync action returns the analysis sync's own JSON. |
| `Engine (e2e) > runs grouping then extraction, one run at a time, and then shows the tree` | The pipeline action groups then extracts and returns both; a second call while it runs is 409 with the running state, another action is not blocked. |
| `Engine (e2e) > returns the tree with attempts on leaves and the category legacy insights` | The data endpoint returns categories with the root node, leaf attempts (intent, outcome, cost, sessions) and the legacy insights. |

### Server e2e: `server/test/harness.e2e-spec.ts` (model calls through the harness, real HTTP)

| Test | Guarantees |
|---|---|
| `Harness jobs (e2e) > says the model is the harness and there are no embeddings, to members only` | Without keys `GET /v1/analysis/harness` answers `{model: harness, embeddings: false}` to a member and 401 without a token. |
| `Harness jobs (e2e) > serves a waiting model call to its organization, checks the answer and returns it` | `/next` is 204 with nothing waiting; a job created under one organization is never served to another, which also can't answer it (404); an answer off the schema is 422 with the issues; a valid one resolves the waiting call. |

### Server e2e: `server/test/advise.e2e-spec.ts` (the first-prompt path over real Postgres)

| Test | Guarantees |
|---|---|
| `Advise, stage D live path (e2e) > answers the first prompt from the deepest node with evidence, and logs the block` | The first prompt of a session walks to the deepest node with evidence and is answered with its block, which is logged. |
| `Advise, stage D live path (e2e) > gives a second prompt of the session nothing, and logs nothing` | A second prompt of the same session gets an empty answer and no new log row. |
| `Advise, stage D live path (e2e) > replays the original block for eval with, and nothing for eval without` | Eval shadows: `with` gets the original block, `without` gets nothing. |
| `Advise, stage D live path (e2e) > falls back to the raw prompt when Haiku fails, and gives nothing to a non-task` | A Haiku failure embeds the raw prompt; a non-task prompt gets no advice. |
| `Advise, stage D live path (e2e) > gives nothing to a prompt far from every node` | A prompt far from every node answers `no match`. |
| `Advise, stage D live path (e2e) > keeps the legacy behaviour for a repo without groups` | A repo without groups goes through the legacy vote. |
| `Advise, stage D live path (e2e) > never reads a node insight on the legacy path` | The legacy path's insight query returns only `source = legacy` rows, never a pipeline insight of the same category. |
| `Advise, stage D live path (e2e) > delivers the category legacy facts when the repo has groups but no node has pipeline insights` | A repo with a tree whose nodes have no pipeline insights still gets the category's active legacy facts and asks (not retired ones), named after the root. |
| `Advise, stage D live path (e2e) > refuses a missing token and an unknown field` | 401 without the token, 400 for an unknown field. |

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
| `Viewer (e2e) > serves the page with a strict, nonce-based CSP` | `/ui` is HTML with `default-src 'none'` and a per-request script nonce that matches the page. The title, metadata, sign-in screen and cost comparisons use Criteria. Section paths load the workspace with the layers icon and indexing disabled. The bottom bar starts hidden and lists only Criteria, Insights and Traces. Traces have a session panel button and direct links to all three modes. Search and sign-out have accessible labels. Direct links to Features still work. The Engine and Groups pages and unknown API paths return 404. |
| `Viewer (e2e) > keeps the API closed without a session, and refuses a wrong password` | Sessions and owner photos require a cookie. A wrong password returns 401. A missing password returns 400. |
| `Viewer (e2e) > signs in with the master password: an HttpOnly, SameSite=Strict cookie` | The right password sets a 12-hour session cookie with `HttpOnly` and `SameSite=Strict`. |
| `Viewer (e2e) > remembers the viewer for 30 days when requested` | With `rememberMe: true`, the same cookie protections apply for 30 days and the API accepts the session. |
| `Viewer (e2e) > lists the session with its first prompt` | Sessions list with agent, host, event count and first prompt. |
| `Viewer (e2e) > returns a session’s events after a seq, summarized, so the page polls only what is new` | Events come summarized and in order; `after=<last seq>` returns only new ones; a bad session ID is 400. |
| `Viewer (e2e) > returns one event’s raw payload, and 404 for one that does not exist` | Clicking an event loads its raw JSON; a missing one is 404. |
| `Viewer (e2e) > links a real injection to one prompt and distinguishes empty eval replays` | Sessions flag actual injections. The first matching prompt and its playback receive the block. Repeated prompts, empty runs and ambiguous session IDs do not receive it. |
| `Viewer (e2e) > signs out` | Sign-out clears the cookie. |
| `Viewer (e2e) > serves the repo’s groups tree with its insights, and the impact of its replays` | `/ui/api/groups` and `/ui/api/impact` need the UI session (401) and a valid `owner/name` repo (400). Groups return one tree per category with the new-category alarm from `category_models.unsure_rate`, nodes nested by parent, no-fit attempts, and each node's active insights (kind, source, steps, evidence count, saving); insights without a node or inactive stay out; an unknown repo returns `[]`. Impact aggregates the uploaded replay runs per side, task and experiment: cost per success, median cost, hidden-test rate, tests-run rate, judge verdicts. The protected `/ui/api/impact/summary` reports each repository’s totals without prompts. |

### Criteria workspace

| Test | Guarantees |
|---|---|
| `traceTurns > keeps advice on the augmented turn and prefers the recorded injection` | A prompt gets its own advice once. Separate attachments remain visible. Child advice stays with the child. |
| `traceTurns > pairs repeated prompts by turn and keeps activity out of the response` | Interim replies, child replies, and tool calls stay in the turn's steps. |
| `live workspace > finds a board card by its visible PR number, title or feature code` | Search includes the PR number shown on the card and ignores case and outer whitespace. |
| `live workspace > loads features and sessions on demand, shares the request and retries errors` | The cost overview can load before the trace index. Search and the other pages share the same data request and can retry it after a failure. |
| `live workspace > groups PR attempts, keeps unlinked sessions separate and uses recorded ownership` | Live data uses the viewer’s session links and account names. Missing usage stays unknown. |
| `graph motion > draws intermediate frames and stops at the target` | A transition reaches the end value and stops requesting frames. |
| `graph motion > stops replaced gestures and pending frames from a closed view` | A new gesture replaces the previous one. Navigation cancels pending draws. |
| `graph motion > interrupts one moving mark without stopping its neighbors` | A drag can interrupt a node returning to its initial position while other nodes keep moving. |
| `graph motion > finishes active and new gestures immediately when motion is reduced` | The system motion setting applies during a gesture and to the next gesture. |
| `Criteria workspace > links a shared trace once per feature and leaves unrelated traces unlinked` | A session can belong to several features. Only recorded links appear. |
| `Criteria workspace > finds branches and recent prompts and deduplicates archived traces` | Search includes linked sessions outside the recent list. |
| `Criteria workspace > requires branch evidence and includes both sides of a linked replay` | Feature analysis stays within one repository. Only the matching experiment and task enter a comparison. |
| `Viewer (e2e) > opens a saved trace by ID only with a viewer session` | Access requires a cookie and a valid session ID. Unknown IDs return 404. |
| `Session usage > deduplicates Codex responses and cumulative snapshots` | Repeated reports, cached tokens and reasoning do not inflate totals. |
| `Session usage > counts cumulative Codex USD once and keeps zero distinct from missing` | Duplicate and out-of-order readings count once. Claude and Codex totals add together. Synthetic traces have no reported cost. |
| `Session usage > distinguishes absent, zero, partial and synthetic readings` | Missing traces cannot produce complete cost or token totals. |
| `Session usage > counts Codex prompts and tool errors once` | Codex rollout tool calls use their linked result. Hook copies do not add calls. |
| `Session usage > prices each Codex record with the model of the latest turn_context` | A session that switches models is costed per token record with the model current at that point; one unknown model makes the whole estimate null. |
| `Codex shell commands > reads the command from the JSON arguments of each shell tool` | `{"command":["bash","-lc",x]}`, `{"cmd":x}`, plain lines and JSON cut short by the digest all give the shell line. |
| `Codex shell commands > maps shell calls to run steps with the same chain splitting and noise rules` | Codex shell calls become `run …` steps like Claude's Bash; `sed -n`, `cat` and `rg` are noise. |
| `Codex apply_patch > lists the files a patch names, once each` | `*** Update File:` and `*** Add File:` headers (or the digest's one-path-per-line form) give the files. |
| `Codex apply_patch > is one edit step per file` | A patch is one `edit <path>` step per file it names. |
| `Codex attempt digest > keeps the shell line and the patch files as the step input` | A Codex digest shows commands and edited files, counts edited files, and normalises to the same steps as Claude's. |
| `Codex attempt digest > estimates the cost from tokens and marks it` | Without cost-state lines, a Codex attempt's cost is tokens times the price table (cached input priced apart) with `costSource: estimated`. |
| `Codex attempt digest > gives no cost for an unknown model` | A model absent from the price table gives a null cost, never a guess. |
| `Codex attempt digest > treats apply_patch as an edit in the friction signals` | `apply_patch` counts as an edit for redone work, per file. |
| `pricing > finds a model by its longest listed id` | Dated and prefixed model ids find their price; unknown or missing ids find none. |
| `pricing > prices cached input apart from the rest of the input` | Cached tokens are charged the cached rate and the rest of the input the full rate. |
| `pricing > prices the GPT-6 family from the official page` | Astra, Sol, Terra and Luna ids carry the standard-tier prices of developers.openai.com. |
| `pricing > matches GPT-6 ids by exact id, dated suffix or provider prefix` | Dated and `openai/` ids work; unlisted versions, a bare `gpt-6.2` or a combined session string never borrow a neighbour's price. |
| `Attempt data > attributes categories to their evidence` | Stored analysis takes precedence. Ambiguous evidence does not produce a category. |
| `Attempt data > measures shared traces once and keeps synthetic costs` | Branch rows share the same trace readings. Repository totals count each trace once. Synthetic (sample) sessions keep their recorded cost so sample repos can be measured. |
| `Criteria workspace > keeps deep links and data requests under the active mount` | Both mounts open Criteria, default trace links to Turns, keep the selected organization or repository in links, and send API requests to their own root. |
| `Criteria workspace > fits the feature circles without overlap in wide and narrow maps` | Circle edges stay inside the map and clear of other circles at desktop and phone sizes. |
| `Criteria workspace > keeps earlier exchanges stable when a reply or a later turn arrives` | Turns stay in order. A live update changes only the exchanges with new content, injected advice or activity. |
| `Impact view > shows the cost change with Criteria, lower or higher, and a dash without a baseline` | The change is relative to the cost without Criteria. A zero baseline shows a dollar difference. Missing prices show a dash. |
| `Impact view > shows only tasks with a cost per success on both sides and equal run counts` | The table requires equal run counts, a price for every run and at least one success on each side. It keeps zero costs and tasks with both successes and failures. |
| `Impact view > scales costs to 1,000 successful runs before rounding and preserves actual spend` | The chart and explanations use total cost including failures per 1,000 successes. Recorded spend, percentages and individual task costs keep their units. |
| `Impact view > filters by the full organization name without mixing owners` | Only repositories with the selected owner appear. Similar names remain separate. |
| `Impact view > ranks organizations by savings per success and opens their repository totals` | Each organization pools charges and successes across its repositories. Owners without replays remain visible. |
| `Impact view > explains matched runs and uses the correct denominator for each rate` | Hover text uses matched task counts, attempts, successes and hidden tests. It distinguishes missing prices and missing tests from failed runs. |
| `Impact view > explains changes using unrounded prices and handles a zero baseline` | The explanation matches the headline percentage and gives the dollar difference when the baseline is zero. |
| `Impact view > formats money, rates and judge counts` | Money, percentages and judge counts read as the view shows them. |
| `Impact view > offers the side-by-side player only when both sides have a session` | A task row links to the player only when both sides recorded a session. |
### Server e2e: `server/test/organizations.e2e-spec.ts` (organizations, tokens, device login, GitHub sign-in)

| Test | Guarantees |
|---|---|
| `Organizations (e2e) > says who a token is, and refuses unknown tokens` | `GET /v1/me` names the token's organization, user and role; an unknown or missing token is a 401. |
| `Organizations (e2e) > records into the token’s organization and claims its repositories only` | Ingest registers the installation in the token's organization and claims only the repositories the rules give it; another organization's repository stays its owner's. |
| `Organizations (e2e) > refuses a token of another organization on a registered installation (409)` | A token of organization B can't write to an installation of A; the error says to run `criteria login`. |
| `Organizations (e2e) > answers 404 for another organization’s repository on every repo endpoint` | Sync, insights, pipeline, eval seed: 404 for another organization's repository or session; advise answers nothing (`repo not in organization`). |
| `Organizations (e2e) > shows each organization only its own sessions and events in the UI` | Signed in with a token, the UI lists only the organization's sessions; another organization's session, events, raw event and features are 404. |
| `Organizations (e2e) > logs in a device: code, approval in the browser, one token` | The device flow: pending until a member approves the code, then one token for that member and organization, never twice. |
| `Organizations (e2e) > lets owners manage members and tokens, and members only their own` | Owners add members and create their tokens; members can't manage and see only their tokens; removing a member revokes their tokens and UI session at once; the last owner can't be removed. |
| `Organizations (e2e) > revokes a token` | A revoked token is a 401 right away. |
| `Organizations (e2e) > switches between the organizations a person belongs to` | A member of two organizations switches between them; an organization they aren't in is a 404. |
| `Organizations (e2e) > signs in with GitHub and joins the organization that lists its GitHub organization` | GitHub OAuth (fake GitHub): the state is checked, the account is created and joins the organization listing its GitHub organization, and the session cookie comes from a same-site page. |
| `Organizations (e2e) > serves the device and settings pages with a nonce CSP` | `/ui/device` and `/ui/settings` load with the nonce CSP; the providers endpoint reports GitHub and tokens. |

### Server e2e: `server/test/notes.e2e-spec.ts` (live notes over real Postgres)

| Test | Guarantees |
|---|---|
| `Live notes (e2e) > stores a note, idempotent on clientId, and serves it by cursor` | A note is stored with its author and session, a retry returns the same note, and `GET /v1/notes?since=` serves changes after the cursor only. |
| `Live notes (e2e) > merges a rediscovered note, counting a rediscovery only if it was not shown` | The same text from another session confirms the existing note; it counts as a rediscovery only if that session was never delivered the note; the rev moves. |
| `Live notes (e2e) > applies one vote per session: confirmations extend, refutations bury` | Votes by clientId; one per session; a confirmation extends expiry; two refutations refute; an unknown note is 404. |
| `Live notes (e2e) > searches by words and files, leaving out refuted notes` | `POST /v1/notes/search` finds by words or files and never returns refuted notes. |
| `Live notes (e2e) > validates notes and hides them from other organizations` | Unknown kinds and texts over 600 characters are 400, no token 401, another organization's token 404 on write, pull and search. |
| `Live notes (e2e) > limits how much one session writes` | A session's 11th note is 429. |
| `Live notes (e2e) > shows the notes and their counters in the UI` | `/ui/api/notes` and `/ui/api/notes/stats` (notes, deliveries, confirmations, rediscoveries, refuted) for a signed-in member. |

<!-- catalog:end -->

### Checks in CI that aren't test functions

| Check | Guarantees |
|---|---|
| `gofmt`, `go vet` | Go code is formatted and vetted. |
| `release-snapshot` | Every release binary builds; the Linux archive's binary runs; `install.sh` and `install.ps1` parse. |
| Migrations twice | Every migration applies on an empty database, and applying again changes nothing (each deploy re-runs them). |
| `deploy/smoke.sh` | The expected tables exist, no empty seeded `default` organization is left, `events.data` is lz4; `criteria_reader` has read-only access, `criteria_writer` appends and a retry is a no-op, but it can't update, delete or create a workspace; pgvector is installed; the writer can update and delete derived tables, and a cosine search returns the nearest vector; the writer stores live notes, bumps their rev and can't delete votes; the migrations are recorded. |
| `npm run lint`, `npm run build` | The server lints and compiles. |
| `deploy/apply.sh` | An isolated runner builds the API, migrates an empty Postgres database and serves Criteria through Nginx. Both environment files stay intact. Session data requires sign-in. |

## Checks run by hand

Real agents, real servers: not in CI. Record each run here (newest first),
and add it to the PR's test plan. Earlier reports use the current command,
path and variable names.

| Date | What | How | Versions | Result |
|---|---|---|---|---|
| 2026-12-30 | Insights without API keys, answered by Claude Code | This branch's API with no Anthropic, Voyage or GitHub key, on a restored copy of the old test server's database; deleted the 6 attempt analyses of `juanfraherrero/criteria-analyze-demo` (public), then `criteria analyze` from a temporary `CRITERIA_HOME`; then `POST /v1/advise` with a new first prompt. | Claude Code 2.1.352, Go 1.27.4, Node 26, PostgreSQL 18 | First run failed: Claude Code's `--json-schema` rejects draft 2020-12 (fixed: draft-07 without `$schema`). Then: sync, 6 analyses with Haiku, one named group per category, category insights; Claude answered 12 calls, 0 failed, 54 s. The advise answer was `injected`: "Similar to Notes CLI subcommands", with the repo facts. |
| 2026-12-30 | `criteria up` / `criteria down` on Docker | Built this branch's `criteria`; with a temporary `CRITERIA_HOME` and `HOME` ran `criteria up --source . --no-install --no-browser --owner testowner` while another Criteria held port 3400, then `up` again, `down`, `up`, `down --purge`. | Go 1.27.4, Docker 29 on Colima, Docker Compose 5.8 (standalone `docker-compose`) | Picked 3401, built the image, migrated, created the organization and saved a working token; the UI answered 200, the API listened on 127.0.0.1 only. The second run reused the token and secrets; `down` kept the volume; `--purge` removed it. Found and fixed: initdb/ written 0700 was skipped by Postgres. Colima shares only the home folder with its VM: with a `CRITERIA_HOME` outside it Postgres skipped initdb/; `up` now creates the roles itself (rerun from /private/tmp: worked). |
| 2026-12-30 | Live notes end to end | Built this branch's `criteria` and ran the API locally (no Voyage key) on a migrated Postgres. Two temporary HOMEs as two machines, one git repo with a GitHub origin of the e2e organization: SessionStart + first prompt on both; machine A wrote a note through `criteria mcp` (`tools/call criteria_note_write`); `criteria flush` on A, then on B; B's PostToolUse on the note's file; a second PostToolUse; `criteria note vote` and `note search` on B. No real Claude Code or Codex session yet (see backlog). | Go 1.27.4, Node 26, PostgreSQL 18 (pgvector) | SessionStart printed the instructions. B's PostToolUse printed the note as `additionalContext` once (the second call was silent); the server recorded the note, one delivery and the votes (one per session). |
| 2026-12-30 | No shared token; clean-room quickstart | Applied every migration to a copy of the test server's database (89,483 events, 10 installations) and to a fresh one. Followed the README on a clean copy: `setup.sh --port 3400 --db-port 55436` (its port check caught 3000 in use), the public `install.sh` (v0.3.0) into a temporary HOME, then this branch's `criteria login --no-browser`, approved through the UI API with the owner's token, and SessionStart hooks from a git repo of the listed GitHub owner. Browser UI not checked (extension unavailable). | Go 1.27.4, Node 26, PostgreSQL 18 (pgvector), Docker Compose 5.8 | The copy kept `default` with its data; the fresh database had no organization. Login saved token, organization and user. A 64-character shared token got 401. A repo without commits records no git ref (expected); after one commit the session's repository was claimed for the organization. |
| 2026-12-29 | Organizations: self-host and login | Upgraded a database with rows recorded before organizations (all landed in `default`, its repositories registered), and migrated a fresh one; ran migrations twice and `deploy/smoke.sh`. Ran `deploy/setup.sh --org … --owner … --github-owner …` on a clean Compose project; ran `criteria login --no-browser` with a temporary HOME, approved the code through the UI API with the owner's token, then sent a SessionStart hook from a git repo of the listed GitHub owner. Browser UI not checked (extension unavailable). | Go 1.27.4, Node 26, PostgreSQL 18 (pgvector), Docker Compose 5.8 | Setup printed the owner token and links. The CLI saved token, organization and user; `criteria status` showed them. The session appeared in the organization's sessions and the repository was claimed (`source: ingest`). |
| 2026-12-13 | Task costs | Checked eight sample tasks, a set with no valid comparisons and a set with no runs at 390 and 1366 px. | Playwright 1.60, Node 26 | The table showed three complete comparisons, including a zero cost. The summary still included failed runs. Each empty view showed the correct message. |
| 2026-12-13 | Criteria rename | Tested a fresh Compose stack and a separate database with an installation, a session and an event. Ran the schema step twice. Tested both CLI builds with temporary homes. Checked both workspace paths at 320, 390 and 1280 px. | Go 1.27.5, Node 24, PostgreSQL 18.7, Chromium 148 | The original event, logins and grants survived. Both clients sent Claude and Codex events once. The API rejected an extra version field. Sign-in, navigation, refresh, cookie paths and sign-out passed on both paths. |
| 2026-12-13 | Mobile navigation | Scrolled the organization list with a simulated Safari toolbar and bottom safe area. Checked widths of 320, 390, 440, 932 and 1280 px in both themes. | Playwright 1.60, WebKit 26.4 | All 12 layouts passed. The background covered the toolbar area. The last row cleared the dock by 16 px. All three tabs worked. |
| 2026-12-13 | Criteria home and trace views | Checked the cost explanation, desktop session panel, phone navigation, Turns, Conversation, All events and replay playback with sample prompts. | In-app browser, Node 26 | The chart and formula used 1,000 successful runs. Session links opened Turns. The same green marked injected text in each view. The next prompt had no label. |
| 2026-12-13 | Metric pointer | Checked the cursor on Impact, repository rows and Task costs with local sample data. Hovered over the cost reduction. | In-app browser, Node 26 | Metrics used the standard arrow and links kept the hand pointer. The explanation appeared on hover. |
| 2026-12-13 | Three workspace tabs | Checked Impact, Insights and Traces at 58 widths. Checked keyboard navigation, direct Features links, active tabs, search and sign-out. | Playwright 1.60, axe-core 4.14, Node 26 | All 348 layout checks and 48 screen and route combinations passed. Five accessibility scans found no violations. |
| 2026-12-13 | Impact metric explanations | Used sample data to check hover, keyboard focus, Escape, touch, navigation and tooltip placement at five sizes from 320 to 1280 px. Checked light and dark themes. | Playwright 1.60, axe-core 4.14, Node 26 | All 108 interaction checks passed. Two accessibility scans found no violations. |
| 2026-12-13 | Floating navigation | Checked both workspace paths at 58 widths from 320 to 1920 px. Checked scrolling, feature and trace controls, active links, keyboard search, sign-out retry and the sign-in screen with local sample data. | Playwright 1.60, axe-core 4.14, Node 26 | All 348 layout checks and 48 additional page and screen size combinations passed, including landscape layouts. Five accessibility scans found no violations. |
| 2026-12-13 | Organization impact and task costs | Used local sample data at both workspace paths. Checked organization selection, repository links, playback, keyboard navigation, both themes, missing and zero costs, errors and sign-in. Tested 52 widths from 320 to 1920 px. | Playwright 1.60, axe-core 4.14, Node 26 | All 312 layout checks passed. The five accessibility scans found no violations. No live jobs ran. |
| 2026-12-13 | Codex thread cost | Checked the installed app server schemas. Ran the built hook and detached sender against a simulated Unix socket, the local ingest API and a temporary database. | Codex 0.177.1 and 0.177.4 schemas, Go 1.27.5, Node 26, PostgreSQL 16 with default compression | Stop returned in 19 ms with a 900 ms simulated delay. The database held one usage event with the thread ID and 123456 millionths of a dollar. The test used no live billing data. |
| 2026-12-13 | Engine groups and attempts | Used sample data on the UI and Criteria routes. Checked both themes, keyboard navigation, group search, drag and reset, trace links, and simulated runs and errors. Checked layout at 33 widths from 320 to 1440 px. | Playwright 1.60, axe-core 4.14, Node 26 | No page overflow or accessibility violations in the tested views. No live analysis jobs ran. |
| 2026-12-13 | Automatic deployment | Ran the release twice on the VPS with separate Compose projects, ports, test credentials and a new database. Changed a response header on the second run. Tried an unrelated command with the restricted Actions SSH key. | Rocky Linux 9.9, Docker 29.10, Compose 5.8, PostgreSQL 18 | All 14 migrations applied. The API and proxy were healthy. Nginx returned the new header. Session requests without a cookie returned 401. Both environment files stayed identical. SSH refused the unrelated command. |
| 2026-12-13 | Trace chat thread | Checked stacked messages, activity expansion, playback and view changes across both paths at nine widths from 320 to 1360 px. Simulated a live 31-turn session to check scroll position, open activity and late replies. | Chromium 148 and 158, PostgreSQL 18, Node 24 | All 94 unit tests and 24 end-to-end tests passed. Both live routes served the tested build. Protected API endpoints required sign-in. |
| 2026-12-13 | Feature map, menus and direct links | Used 42 sample features at nine widths from 320 to 1440 px. Checked both themes, reduced motion, keyboard menus, synced highlighting, trace expansion, zoom, drag and fit. Tested reload, Back, Forward, and the tab icon. Verified both mounts using a separate test database and proxy. | Chromium 148 and 158, Node 24, PostgreSQL 18 | 93 unit tests and 24 end-to-end tests passed. Both live addresses returned the tested HTML for Features, Traces, Insights, Attempts, Replays, and Launched. Protected API requests required sign-in. |
| 2026-12-13 | Insights, GitHub photos and replays | Used sample records on both routes at nine widths from 320 to 1360 px. Tested category filters, source expansion, keyboard navigation in the repository menu, shared playback, seeking, switching runs, no cost data, both themes and reduced motion. Checked both owner photos in the release container and ran the API tests with an isolated database. | Chromium 148 and 158, Node 24, PostgreSQL 18 | All 91 unit tests and 24 end-to-end tests passed. Both live pages matched the tested build. The API required a session for all data and photos on both routes. |
| 2026-12-13 | Attempt metrics and navigation | Compared provider readings in a read-only transaction. Tested sorting, filters, disclosures, trace links and the feature view at nine widths from 320 to 1360 px with anonymized session identifiers. Ran the server tests on an isolated database. | PostgreSQL 18, Node 24, Chromium 148 and 158 | All 91 unit tests and 24 end-to-end tests passed. Both live pages matched the bundle and rejected unauthenticated API calls. All 22 measured traces returned tokens and cost. The 30 synthetic traces returned neither. All 28 attempts had a category and source. |
| 2026-12-13 | Integrated Criteria workspace | Used sample data at 320, 390, 768, 1024 and 1360 px. Tested feature and trace links, archived sessions, sign-in expiry, search, turn activity, attempts, replay comparisons, board and contributor views. Ran all 24 server end-to-end tests on a separate PostgreSQL database and tested both routes through isolated containers. | Chromium 148 and 158, Node 24, PostgreSQL 18 | Both themes passed. Both live pages matched the tested HTML after nonce normalization. Both sign-in screens loaded and protected routes returned 401 without a session. The API and proxy passed health checks. |
| 2026-12-13 | Criteria viewer | Tested sign-in errors, keyboard search, session switching, live refresh, JSON, repository views and replay controls with sample data at 320, 390, 768, 1024 and 1360 px. Checked the deployed page and session guard without signing in. | Node 26, Chromium 148 and 158 | Both themes passed. Focus and open events survived refresh. The live page matched the tested build. The API passed its health check and returned 401 for unauthenticated session requests. |
| 2026-12-13 | Test server moved to pgvector and migrated | `pg_dump` backup in `/opt/criteria/backups`; rsync of this branch's `server/` and `deploy/` as `deploy`; `pull db`, `up --wait db` (same volume), `run migrate`, `up --wait api`; `deploy/smoke.sh` in the container over the local socket | `pgvector/pgvector:pg18` (pgvector 1.0.0), server at this PR | 5 migrations applied; 277 events, 10 sessions, 3 installations before and after; smoke passed (10 tables, pgvector, derived tables writable, cosine search); health 200; `/v1/advise` 404 as expected until the server side exists |
| 2026-12-13 | Claude reads the advice from UserPromptSubmit | `criteria` built from this branch, a local fake server answering `/v1/advise` with a made-up fact; `claude -p --settings` with only the `UserPromptSubmit` hook, temp `CRITERIA_HOME`; asked for the fact, then the same with `CRITERIA_ADVISE=0` | 2.1.326 (Claude Code), criteria at the prompt-hook PR | with advice: answered the injected fact; without: "UNKNOWN" and the server got no advise call; one advise request with installation, session, cwd and prompt; no errors in `errors.log` |
| 2026-12-13 | Conversation reply filtering | Replayed nine test-server sessions from two Macs through the built viewer summary and browser filter, using read-only database access | PR #12 | All 209 events remained available. The Claude session showed three replies from five records. Two Codex sessions each showed two replies from four records. Two Stop-only sessions showed one reply each. Four sessions had no replies. |
| 2026-12-13 | Trace viewer on the test server, over the internet | deployed with the README's steps (password generated on the server, only its hash in `.env`); `curl` from a laptop: the page, the API without a session, a wrong and the right password, the session list, one session's events | server at the viewer PR | page 200 with its CSP; API 401 without a session; wrong password 401; sign-in 204 with the cookie; 3 sessions listed (2 Codex, 1 Claude with a subagent); the Claude session's 101 events, 16 in the conversation view (prompt, tool calls, results, reasoning, the subagent's lane) |
| 2026-12-13 | Codex sends real sessions to the test server | On a developer's Mac: `criteria install --agent codex --server http://189.12.111.83:3000` (Claude untouched, checked by hash); the user trusted the hooks in Codex's `/hooks`; two `codex exec` runs (read a file; read two files and try a subagent); the server's database queried as `criteria_reader` | codex-cli 0.174.0-alpha.17 (ChatGPT app), criteria at #8 + the turn fix | both runs answered right; every hook "Completed"; the spool emptied itself, no errors; 80 events, seq 1–80, none missing or repeated, 2 sessions, `codex.hook` + `codex.rollout` + `codex.turn` (prompt and answer); rollout lines with a turn 9/25 before the fix, 34/35 after (the one left is `session_meta`, before any turn). Codex didn't spawn a subagent: `codex exec` has delegation off |
| 2026-12-13 | Reinstalling criteria for Codex | `criteria install --agent codex --server …` run twice, the second without a token | criteria at #8 | first try failed without a token (fixed in #9); after the fix: `hooks.json` identical (11 events, 11 handlers), `config.json` unchanged, `~/.claude/settings.json` untouched |
| 2026-12-13 | Criteria sends a real session to the test server | `criteria install --server http://189.12.111.83:3000` (token from `CRITERIA_TOKEN`) in a temp HOME; `claude -p` with one subagent through those hooks; then the server's database queried as `criteria_reader` | Claude Code 2.1.326, criteria at the client PR, server at #6 | the spool emptied itself (background `criteria flush`), no errors; 101 events on the server, seq 1–101, none missing or repeated; one session, the subagent's 4 hooks and 28 transcript lines; `turn_id` on every line after the first prompt |
| 2026-12-13 | Ingest API on the test server, over the internet | `curl` from a laptop to `POST /v1/events`: health, no token, a batch with one invalid event, the same batch again; Postgres port probed from outside; test rows deleted after | server at #6 | health ok; 401; `accepted 1`, one rejected with its issue; retry `duplicates 1`; 5432 closed |
| 2026-12-13 | API container locally | `docker compose up api` + `curl`: health, 401, 400, accepted, retry; container logs checked for request bodies | server at #6 | all as expected; no bodies in logs |
| 2026-12-13 | Database on the test server | rsync as `deploy`, `up --wait db`, `run migrate`, `deploy/smoke.sh` in the container; 5432 probed from outside | Postgres 18, server at #5 | smoke passed; 5432 bound to 127.0.0.1, closed from outside |
| 2026-12-13 | Background subagent captured | `claude -p` with Criteria's hooks (`--settings`, temp `CRITERIA_HOME`): one subagent with `run_in_background: true` | Claude Code 2.1.326 | every line of both transcripts stored once; Agent call answers `async_launched` + `agentId`; the result comes back as a `UserPromptSubmit` holding a `<task-notification>`; `SubagentStop` after the main `Stop` |
| 2026-12-13 | Nested subagents captured | `claude -p`: a subagent that launches another | Claude Code 2.1.326 | every line of three transcripts stored once; the tree comes from the Agent call's hooks (`agent_id` of the caller, `tool_response.agentId` of the child) |
| 2026-12-13 | Parallel subagents captured | `claude -p`: two subagents in parallel | Claude Code 2.1.326 | 47 + 28 + 29 lines stored once; subagent hooks carry `agent_id`; reasoning summaries present |

How to repeat the subagent runs (they cost about US$0.25 each):

```sh
make build
H=$(mktemp -d) && mkdir -p "$H/home" "$H/criteria" "$H/work"
env -i HOME="$H/home" PATH=/usr/bin:/bin ./bin/criteria install --thinking-summaries
python3 -c 'import json,sys; s=json.load(open(sys.argv[1])); json.dump({"hooks": s["hooks"]}, open(sys.argv[2], "w"))' \
  "$H/home/.claude/settings.json" "$H/settings.json"
cd "$H/work" && printf 'alpha: 3\nbeta: 7\n' > numbers.txt
CRITERIA_HOME="$H/criteria" claude -p --settings "$H/settings.json" --thinking-display summarized \
  --allowedTools "Read Glob Grep Agent" "<a prompt that launches the subagents>"
# then compare $H/criteria/events.jsonl with ~/.claude/projects/*/<session>.jsonl and its subagents/
```

## Not tested yet

| Gap | Why it matters |
|---|---|
| Codex's Go code (`internal/agent/codex`: install, inventory, context) has no unit tests, and Codex has never run for real against criteria | Codex support rests on its docs and one synthetic test |
| `internal/agent/hooks` (shared hooks-file editing) has no tests of its own | Covered only through the Claude tests |
| PR #2's end-to-end suite (`e2e/`: the built binary in a fake HOME, parallel hooks, installers on several OSes) isn't ported | Agreed to port it onto `main` (see AGENTS.md) |
| Codex subagents | `codex exec` doesn't delegate; needs an interactive session that spawns one |
| How long Codex waits on Criteria's hooks | Codex runs every hook synchronously; the detached sender keeps them short, but no one has measured it |
| Ephemeral machines (CI runners, sandboxes) | The sender runs detached after each hook; a machine destroyed right after the last one may lose the unsent tail (see storage-design.md) |
| Interactive Claude Code sessions, `/clear`, `claude -p` launched from Bash | See the open issues in [storage-design.md](storage-design.md) |
