# Criteria

Records what coding agents do. `criteria` adds hooks to the agent's settings;
from then on every session event (prompts, tool calls, permissions, subagents,
compactions, session start and end) and every new line of the session
transcript (messages, tool inputs and results, reasoning summaries) is stored.

Supported agents are **Claude Code** and **Codex**. Claude Code is the default.

## Install

**macOS and Linux**

```sh
curl -fsSL https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.sh | sh
```

**Windows (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.ps1 | iex
```

Both download the latest [release](https://github.com/juanfraherrero/criteria/releases)
for your OS and CPU (amd64 or arm64), check its checksum, install the binary
(`/usr/local/bin` or `~/.local/bin`; `%LOCALAPPDATA%\Programs\criteria` on
Windows) and run `criteria install`, which registers the Claude Code hooks.
Records then stay in the local spool until you connect a server:

```sh
criteria install --server http://host:3000 --token TOKEN                 # Claude Code
criteria install --agent codex --server http://host:3000 --token TOKEN   # Codex, if you use it
```

The installer prints `server reached, token accepted` when both work.
Restart open agent sessions so they load the hooks.

| Variable | Effect |
|---|---|
| `CRITERIA_VERSION=v0.2.1` | install that release instead of the latest |
| `CRITERIA_INSTALL_DIR=DIR` | install the binary there |
| `CRITERIA_NO_HOOKS=1` | install the binary only; run `criteria install` later |

**With Go**: `go install github.com/juanfraherrero/criteria/cmd/criteria@latest`, then `criteria install`.
**From a checkout**: `make install AGENT=claude` (or `AGENT=codex`).

### Updating or moving from another recorder

Run the installer again to update the binary; the hooks point at its path and
keep working. If you already record sessions, close the agents and flush pending events with
your installed CLI first. Use that CLI to uninstall its hooks at each scope
where you installed them. Keep the **entire** data directory together,
including the installation ID, sequence counter, offsets and configuration.
Set `CRITERIA_HOME` to its location before installing and in each agent's
environment, or use `~/.criteria`. Do not run two recorders on the same data.
After installation, restart the agents and review the new hooks in Codex.

### Uninstall

```sh
criteria flush                     # send what's left in the spool first
criteria uninstall                 # Claude Code hooks (add --scope project where you used it)
criteria uninstall --agent codex   # Codex hooks
rm "$(command -v criteria)"        # the binary
```

`uninstall` only removes the hooks. `~/.criteria` (spool, installation ID,
server and token) stays; delete it only if you won't reinstall on this machine.

## Use

```sh
criteria install                 # hooks in ~/.claude/settings.json: every project
criteria install --scope project # hooks in ./.claude/settings.json: this project only
criteria install --thinking-summaries  # also ask Claude Code for reasoning summaries
criteria install --server http://host:3000 --token TOKEN  # also send records to a Criteria server
criteria status                  # which hooks are installed, the server, how many records
criteria flush                   # send the spool to the server now
criteria analyze                 # sync this repo's PRs, analyze new attempts, rebuild its insights, print the UI link
criteria eval --session ID       # replay a recorded session with and without advice (docs/eval.md)
criteria uninstall               # remove the Criteria hooks, nothing else
criteria version
```

`install` keeps everything else in the settings file (other hooks, keys and
their order), backs the file up first (`settings.json.criteria-backup-<time>`),
and can be run again safely: it replaces its own hooks instead of adding more.
Sessions that were already open aren't recorded until they're restarted.

The Claude hooks run `"<absolute path to criteria>" hook claude`. All of them run in
the background except `SessionStart`, `UserPromptSubmit` and `SessionEnd`.
Hooks exit with status 0. Only `UserPromptSubmit` can print advice.
Errors go to `~/.criteria/errors.log`.

### Analyze a repository

Run `criteria analyze` from a clone whose `origin` is on GitHub (or pass
`--repo owner/name`). It needs a server configured (`criteria install
--server … --token …`) and works on pull requests: each branch that agents
worked on and that became a PR is an *attempt* (merged, closed, abandoned or in
progress). It runs three steps on the server:

1. **sync**: reads the repository's pull requests and links them to the
   recorded sessions by branch.
2. **attempts**: a model summarizes what each new attempt did and how it went.
   Attempts already analyzed are skipped, so running it again only pays for new ones.
3. **pipeline**: groups the attempts by kind of task and writes the insights
   of each group.

It prints the counts of each step and the link to the insights UI
(`https://app.criteria.ar/criteria/insights`; `CRITERIA_UI` changes it).
`--min-split N` and `--min-leaf N` tune how groups split. A group needs a few
attempts (2 to 3) before it gets insights, so a new repository shows more
after several PRs. Each step can take minutes.

The server needs `ANTHROPIC_API_KEY` for steps 2 and 3, `VOYAGE_API_KEY` for
step 3 (the grouping embeds each attempt), and `GITHUB_TOKEN` (or `GITHUB_OWNER_TOKENS`) to sync private repositories;
public ones work without it. See [docs/insight-pipeline.md](docs/insight-pipeline.md).

### Codex

Run `criteria install --agent codex --scope project` from the project directory.
Open a new Codex session and use `/hooks` to review and trust the Criteria hooks.
Use `criteria status --agent codex --scope project` to check the installation.
Omit `--scope project` for user hooks in `$CODEX_HOME/hooks.json`.

`UserPromptSubmit` records the prompt and the available skills and connected
MCP servers reported by the local Codex app server. Unavailable lists are null.
`PostToolUse` records observed MCP tools and skill use. `Stop` records the
final answer, observed tools and skills, and instructions present in the
matching session and turn. Raw events and new transcript lines go to the local
spool. Hook errors go to `errors.log` and allow the session to continue.

After `Stop` and `SessionEnd`, a background process asks the local Codex
app server for the thread's cumulative USD cost. Criteria records a `usage`
event only when Codex returns a native USD amount for that thread. A reported
zero is valid. If Codex supplies only credits or estimates, the viewer leaves
the reported cost blank. The analysis pipeline labels token estimates separately.

Update the Criteria server before updating the hooks. Older servers reject
batches that contain the new `usage` event.

Each turn has a directory under `$CRITERIA_HOME/turns` (default
`~/.criteria/turns`). Open `prompt-submitted.v2.json` to read the prompt
and `prompt-answer.v1.<event_id>.json` to read an answer.
The answer's `parent_id` is the prompt's `event_id`. Repeated deliveries
reuse these records. Files contain the full local payload, including long
answers and any sensitive content in the transcript.

### What both agents record

The basic setup registers 11 events for each agent. The events are
`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`,
`PostToolUse`, `SubagentStart`, `SubagentStop`, `PreCompact`, `PostCompact`,
`Stop`, and `SessionEnd`. Tool hooks match every tool the agent reports.
Claude Code also records `PostToolUseFailure`, `PermissionDenied`,
`Notification`, and `StopFailure`. Each record includes the full hook payload.

After the events that change the transcript, Criteria also reads the new lines
of the session transcript and of its subagents' transcripts, remembering how
far it read (`~/.criteria/state/`).

Each record is one JSON object:

```json
{"seq":41,"kind":"hook","agent":"claude","received_at":"…","host":"…","session_id":"…","event":"PostToolUse",
 "tool_name":"Bash","tool_use_id":"…","cwd":"…","transcript_path":"…","payload":{…}}
{"seq":42,"kind":"transcript","agent":"claude","received_at":"…","session_id":"…","event":"PostToolUse",
 "source":"…/<session>.jsonl","line":{…}}
```

### Where it goes

Records are appended to `~/.criteria/events.jsonl` (`CRITERIA_HOME` changes
the directory), each with the next `seq`. With a server configured
(`criteria install --server URL --token TOKEN`, or `CRITERIA_SERVER` and
`CRITERIA_TOKEN`), every hook starts `criteria flush` in the background, which
sends the spool to the server's ingest API and empties it once the server has
it all. The prompt hook can wait up to five seconds for advice. Without a
server, records stay in the spool.
The server side: [server/](server/), [deploy/](deploy/), and
[docs/ingest-api.md](docs/ingest-api.md).

**The records hold everything the agent saw**: prompts, file contents,
command output, and any secret that appeared in them. Treat
`~/.criteria/` and the database as sensitive.

## Develop

```sh
make build   # bin/criteria
make test    # gofmt, go vet, go test
```

Releases: push a `v*` tag; `.github/workflows/release.yml` runs goreleaser,
which builds linux, darwin and windows for amd64 and arm64.
