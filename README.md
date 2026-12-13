# thought

Records what coding agents do. `thought` adds hooks to the agent's settings;
from then on every session event (prompts, tool calls, permissions, subagents,
compactions, session start and end) and every new line of the session
transcript (messages, tool inputs and results, reasoning summaries) is stored.

Supported agents are **Claude Code** and **Codex**. Claude Code is the default.

## Install

**macOS and Linux**

```sh
curl -fsSL https://raw.githubusercontent.com/Joaco-gavernet/thought/main/install.sh | sh
```

**Windows (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/Joaco-gavernet/thought/main/install.ps1 | iex
```

Both download the latest [release](https://github.com/Joaco-gavernet/thought/releases)
for your OS and CPU (amd64 or arm64), check its checksum, install the binary
(`/usr/local/bin` or `~/.local/bin`; `%LOCALAPPDATA%\Programs\thought` on
Windows) and run `thought install`, which registers the hooks.

| Variable | Effect |
|---|---|
| `THOUGHT_VERSION=v0.1.0` | install that release instead of the latest |
| `THOUGHT_INSTALL_DIR=DIR` | install the binary there |
| `THOUGHT_NO_HOOKS=1` | install the binary only; run `thought install` later |

From this checkout, use `make install AGENT=claude` or `make install AGENT=codex`. Run both commands to register both agents.

**With Go**: `go install github.com/Joaco-gavernet/thought/cmd/thought@latest`, then `thought install`.

> While this repository is private, the scripts can't download releases
> without authentication. Use the Go install (with access to the repository),
> or download the release with `gh release download -R Joaco-gavernet/thought`.

## Use

```sh
thought install                 # hooks in ~/.claude/settings.json: every project
thought install --scope project # hooks in ./.claude/settings.json: this project only
thought install --thinking-summaries  # also ask Claude Code for reasoning summaries
thought install --server http://host:3000 --token TOKEN  # also send records to a thought server
thought status                  # which hooks are installed, the server, how many records
thought flush                   # send the spool to the server now
thought uninstall               # remove thought's hooks, nothing else
```

`install` keeps everything else in the settings file (other hooks, keys and
their order), backs the file up first (`settings.json.thought-backup-<time>`),
and can be run again safely: it replaces its own hooks instead of adding more.
Sessions that were already open aren't recorded until they're restarted.

The Claude hooks run `"<absolute path to thought>" hook claude`. All of them run in
the background except `SessionStart` and `SessionEnd`. A hook never prints
and always exits 0, so it can't break or slow down a session; problems go to
`~/.thought/errors.log`.

### Codex

Run `thought install --agent codex --scope project` from the project directory.
Open a new Codex session and use `/hooks` to review and trust the Thought hooks.
Use `thought status --agent codex --scope project` to check the installation.
Omit `--scope project` for user hooks in `$CODEX_HOME/hooks.json`.

`UserPromptSubmit` records the prompt and the available skills and connected
MCP servers reported by the local Codex app server. Unavailable lists are null.
`PostToolUse` records observed MCP tools and skill use. `Stop` records the
final answer, observed tools and skills, and instructions present in the
matching session and turn. Raw events and new transcript lines go to the local
spool. Hook errors go to `errors.log` and allow the session to continue.

After `Stop` and `SessionEnd`, a background process asks the local Codex
app server for the thread's cumulative USD cost. Thought records a `usage`
event only when Codex returns a native USD amount for that thread. A reported
zero is valid. If Codex supplies only credits or estimates, the viewer leaves
the reported cost blank. The analysis pipeline labels token estimates separately.

Update the Thought server before updating the hooks. Older servers reject
batches that contain the new `usage` event.

Each turn has a directory under `$THOUGHT_HOME/turns` (default
`~/.thought/turns`). Open `prompt-submitted.v2.json` to read the prompt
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

After the events that change the transcript, thought also reads the new lines
of the session transcript and of its subagents' transcripts, remembering how
far it read (`~/.thought/state/`).

Each record is one JSON object:

```json
{"seq":41,"kind":"hook","agent":"claude","received_at":"…","host":"…","session_id":"…","event":"PostToolUse",
 "tool_name":"Bash","tool_use_id":"…","cwd":"…","transcript_path":"…","payload":{…}}
{"seq":42,"kind":"transcript","agent":"claude","received_at":"…","session_id":"…","event":"PostToolUse",
 "source":"…/<session>.jsonl","line":{…}}
```

### Where it goes

Records are appended to `~/.thought/events.jsonl` (`THOUGHT_HOME` changes
the directory), each with the next `seq`. With a server configured
(`thought install --server URL --token TOKEN`, or `THOUGHT_SERVER` and
`THOUGHT_TOKEN`), every hook starts `thought flush` in the background, which
sends the spool to the server's ingest API and empties it once the server has
it all; no hook waits for the network. Without one, records stay in the spool.
The server side: [server/](server/), [deploy/](deploy/), and
[docs/ingest-api.md](docs/ingest-api.md).

**The records hold everything the agent saw**: prompts, file contents,
command output, and any secret that appeared in them. Treat
`~/.thought/` (and later the database) as sensitive.

## Develop

```sh
make build   # bin/thought
make test    # gofmt, go vet, go test
```

Releases: push a `v*` tag; `.github/workflows/release.yml` runs goreleaser,
which builds linux, darwin and windows for amd64 and arm64.
