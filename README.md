# thought

Records what coding agents do. `thought` adds hooks to the agent's settings;
from then on every session event (prompts, tool calls, permissions, subagents,
compactions, session start and end) and every new line of the session
transcript (messages, tool inputs and results, reasoning summaries) is stored.

Supported agents: **Claude Code** and **Codex**. `thought install` sets up
every one it finds on the machine (its config directory exists, or its command
is on PATH).

| Agent | Hooks file | Events |
|---|---|---|
| Claude Code | `~/.claude/settings.json` (`$CLAUDE_CONFIG_DIR`) | 15 |
| Codex | `~/.codex/hooks.json` (`$CODEX_HOME`) | 13 |

> **Codex**: Codex runs new or changed hooks only after you trust them. After
> installing, open Codex and approve thought's hooks in `/hooks` (once; again
> after an update moves the binary).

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
| `THOUGHT_BASE_URL=URL` | download the release from there instead of GitHub (mirrors, tests) |

**With Go**: `go install github.com/Joaco-gavernet/thought/cmd/thought@latest`, then `thought install`.

> While this repository is private, the scripts can't download releases
> without authentication. Use the Go install (with access to the repository),
> or download the release with `gh release download -R Joaco-gavernet/thought`.

## Use

```sh
thought install                 # every agent found, for every project
thought install --agent codex   # one agent (or --agent claude,codex / all)
thought install --scope project # this project only (.claude/ or .codex/ in the current directory)
thought install --thinking-summaries  # also ask Claude Code for reasoning summaries
thought status                  # which hooks are installed, how many records
thought uninstall               # remove thought's hooks from every agent, nothing else
```

`install` keeps everything else in the settings file (other hooks, keys and
their order), backs the file up first (`settings.json.thought-backup-<time>`),
and can be run again safely: it replaces its own hooks instead of adding more.
Sessions that were already open aren't recorded until they're restarted.

The hooks run `"<absolute path to thought>" hook claude` (or `hook codex`). All of them run in
the background except `SessionStart` and `SessionEnd`. A hook never prints
and always exits 0, so it can't break or slow down a session; problems go to
`~/.thought/errors.log`.

### What is recorded

Hook events, each with the full JSON the agent sent:
- Claude Code: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`,
  `PostToolUseFailure`, `PermissionRequest`, `PermissionDenied`, `Notification`,
  `Stop`, `StopFailure`, `SubagentStart`, `SubagentStop`, `PreCompact`,
  `PostCompact`, `SessionEnd`.
- Codex: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`,
  `PostToolUse`, `PostModelRequest` (token usage), `PreCompact`, `PostCompact`,
  `SubagentStart`, `SubagentStop`, `Stop`, `Interrupt`, `SessionEnd`.

After the events that change the transcript, thought also reads the new lines
of the session transcript and of its subagents' transcripts, remembering how
far it read (`~/.thought/state/`). Lines are stored as the agent wrote them
(Claude Code's and Codex's transcript formats differ).

Each record is one JSON object:

```json
{"kind":"hook","agent":"claude","received_at":"…","host":"…","session_id":"…","event":"PostToolUse",
 "tool_name":"Bash","tool_use_id":"…","cwd":"…","transcript_path":"…","payload":{…}}
{"kind":"transcript","agent":"claude","received_at":"…","session_id":"…","event":"PostToolUse",
 "source":"…/<session>.jsonl","line":{…}}
```

### Where it goes

For now records are appended to `~/.thought/events.jsonl` (`THOUGHT_HOME`
changes the directory). That spool is temporary: the destination is Postgres,
already written in `internal/store/postgres.go` but commented out until the
database exists.

**The records hold everything the agent saw**: prompts, file contents,
command output, and any secret that appeared in them. Treat
`~/.thought/` (and later the database) as sensitive.

## Develop

```sh
make build           # bin/thought
make test            # gofmt, go vet, unit tests and the e2e suite
make e2e-installer   # install.sh end to end, against a release built here
make e2e-agents      # a real Claude Code and Codex session (needs their login; costs money)
```

### Tests

Everything runs in throwaway directories: no test reads or changes your own
`~/.claude`, `~/.codex` or `~/.thought`.

| Level | What | Where it runs |
|---|---|---|
| Unit (`internal/...`) | settings merge, transcript offsets, hook behaviour | `go test`, CI on Linux/macOS/Windows |
| e2e (`e2e/`) | the built binary as agents run it, in a fake HOME: which agents `install` detects, installed hooks vs golden files (`e2e/testdata/install`), install twice = once, uninstall restores; recorded sessions of each agent replayed (`e2e/testdata/sessions`) with parallel hooks: every event and every transcript line stored exactly once; 40 concurrent hooks; garbage input | `go test`, CI on Linux/macOS/Windows |
| Installer (`e2e/installer/`) | `install.sh` / `install.ps1` against the release archives served locally: bad checksum refused, binary installed, hooks for both agents with the user's own kept, the installed hooks record, uninstall restores, `THOUGHT_NO_HOOKS`, no agent found | CI: macOS, Windows, Ubuntu runner, and ubuntu, debian, fedora and alpine containers |
| Agents (`e2e/agents/`) | one real session of Claude Code / Codex with thought's hooks | by hand, or the "e2e agents" workflow (needs `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` secrets) |

After an intended change to the installed hooks, `make e2e-update` rewrites
the golden files; review the diff.

Releases: push a `v*` tag; `.github/workflows/release.yml` runs goreleaser,
which builds linux, darwin and windows for amd64 and arm64.
