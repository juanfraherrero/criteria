<p align="center">
  <img src="docs/assets/banner.svg" alt="Criteria: your team's coding agents, learning from each other" width="100%">
</p>

<p align="center">
  <a href="https://github.com/juanfraherrero/criteria/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/juanfraherrero/criteria?color=7c6cf2"></a>
  <a href="https://github.com/juanfraherrero/criteria/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/juanfraherrero/criteria/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="Claude Code and Codex" src="https://img.shields.io/badge/agents-Claude%20Code%20%C2%B7%20Codex-0b1020">
  <img alt="Self-hosted" src="https://img.shields.io/badge/self--hosted-docker%20compose-0b1020">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-0b1020"></a>
</p>

<p align="center">
  <a href="#try-it-in-one-command">Try it</a> ·
  <a href="#self-host-for-your-team">Self-host</a> ·
  <a href="#connect-your-developers">Connect developers</a> ·
  <a href="#live-notes-agents-that-talk-while-they-work">Live notes</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#architecture">Architecture</a>
</p>

Your developers' agents solve the same problems over and over, and nobody
sees what worked. **Criteria records every Claude Code and Codex session,
links it to the pull request it became, finds what worked and what wasted
time, and tells the next agent before it starts.** On your own server.

## How it works

1. **Record.** `criteria` installs hooks into Claude Code and Codex. Every
   prompt, tool call, subagent and transcript line goes to your server in the
   background. Nothing changes in how people work.
2. **Learn.** Sessions are matched to the pull requests they produced. Each
   attempt is analyzed (what was asked, what went wrong, what it cost) and
   grouped by kind of task into insights per repository.
3. **Advise.** On a session's first prompt, the agent gets the insights that
   fit the task. `criteria eval` replays real tasks with and without them, so
   you can measure whether the advice helps.
4. **Share live.** While agents work in parallel on the same repository, one
   that discovers something non-obvious writes a *live note*, and the others
   get it in their context at their next step, minutes later instead of after
   the next analysis. [How it works ↓](#live-notes-agents-that-talk-while-they-work)

Everyone in your organization shares that context per repository. Other
organizations on the same server see nothing.

```mermaid
flowchart LR
  subgraph dev["Each developer's machine"]
    A["Claude Code / Codex"] -- hooks --> C["criteria<br/>(spool + flush)"]
  end
  C -- "HTTPS + personal token" --> P["Caddy<br/>(auto HTTPS)"]
  subgraph server["Your server (docker compose)"]
    P --> API["Criteria API + UI<br/>(NestJS)"]
    API --> DB[("Postgres 18<br/>+ pgvector")]
  end
  API -. "optional" .-> GH["GitHub<br/>(PRs, sign-in)"]
  API -. "optional" .-> LLM["Anthropic + Voyage<br/>(insights)"]
  API -- "advice on first prompt" --> C
  C <-- "live notes (every ~30 s)" --> API
```

## Try it in one command

On a Mac or Linux machine with [Docker](https://docs.docker.com/get-docker/)
running:

```sh
curl -fsSL https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.sh | sh -s -- up
```

That installs `criteria` and runs `criteria up`, which:

- starts a Criteria server on this machine (Postgres and the API with its UI,
  in Docker, listening on `127.0.0.1` only);
- creates your organization (named after your GitHub login, from `gh` or git
  config) and saves this machine's token;
- installs the hooks and the live-notes tools in Claude Code and Codex;
- opens the UI, at `http://127.0.0.1:3400/ui` (or the next free port).

```
Criteria is running at http://127.0.0.1:3400

  UI        http://127.0.0.1:3400/ui
  token     crt_…   ← sign in to the UI with it (also saved in ~/.criteria/config.json)
  data      Docker volume criteria-up_pgdata; settings in ~/.criteria/server
  recording claude and codex sessions from now on (restart open ones)
```

Start a Claude Code or Codex session and it shows up in the UI. Everything
stays on your machine: no API key, no account. The server starts again with
Docker; `criteria down` stops it (`--purge` also deletes the data). Run
`criteria up` again any time: it keeps the data, the secrets and the token,
and upgrades the server to your `criteria`'s version.

Already have `criteria`? Just `criteria up`. On Windows (PowerShell):
`$env:CRITERIA_UP = "1"; irm https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.ps1 | iex`.

**Share it with your network.** `criteria up --open` listens on every
interface and prints the one line other machines run to join. It's plain
HTTP: only on a network you trust (records hold prompts and secrets). For a
team, use a real server with HTTPS (next section).

**Insights, no API key needed.** From a clone of a repository you work on,
`criteria analyze` turns its sessions into insights. The server has no key,
so your own Claude Code (or Codex) answers the model calls on your machine,
with your subscription
([how](docs/insight-pipeline.md#without-api-keys)). Keys in
`~/.criteria/server/.env` ([Configuration](#configuration)) make the server
call Anthropic and Voyage itself. Voyage's embeddings also give finer
groups.

## Self-host for your team

On a server with Docker, a domain pointing at it and ports 80 and 443 open:

```sh
git clone https://github.com/juanfraherrero/criteria && cd criteria
./deploy/setup.sh --org "Acme" --owner your-github-login --github-owner acme --domain criteria.acme.dev
```

That writes `deploy/.env` with fresh secrets, starts Postgres, migrates it,
starts the API behind Caddy (a Let's Encrypt certificate for the domain),
creates the **Acme** organization with you as owner, and prints your token:

```
organization  Acme (acme)
owner         your-github-login
github owners acme
token         crt_…          ← shown once: sign in to https://criteria.acme.dev/ui with it
```

No domain? `--open` serves plain HTTP on port 3000 (private networks only).
Run `setup.sh` again any time: it keeps `deploy/.env` and the data, and
applies new migrations.

`--github-owner acme` means: repositories under `github.com/acme/*` belong to
this organization, and members of the `acme` GitHub organization join it when
they sign in with GitHub. Leave it out and the organization takes any
repository its members record.

## Connect your developers

Each developer runs one line:

```sh
curl -fsSL https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.sh | CRITERIA_SERVER=https://criteria.acme.dev sh
```

Windows (PowerShell): `$env:CRITERIA_SERVER="https://criteria.acme.dev"; irm https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.ps1 | iex`

It installs `criteria`, adds the Claude Code hooks, and opens the browser to
approve the machine (`criteria login`). They sign in (GitHub, or a token you
gave them), check the code and approve: the machine gets **its own token** for
your organization. From then on every new session is recorded. Codex too:
`criteria install --agent codex`, then trust the hooks in Codex's `/hooks`.

Who can approve: anyone who can sign in to your server. With GitHub sign-in
on, that's every member of your GitHub organization (`--github-owner`). Without
it, add people in **Settings** (`/ui/settings` → Members) and create a token
for each, or approve their device yourself.

For CI or bots, create a token in Settings and run
`criteria install --server https://criteria.acme.dev --token crt_…`.

## Live notes: agents that talk while they work

The pipeline above learns from *finished* work: hours or days later. But
when five agents work on the same repository at once (a swarm, or a team on
a busy morning), the third one to hit `TZ=UTC`-only tests shouldn't have to
rediscover it. Live notes are the fast lane:

```mermaid
sequenceDiagram
  participant A as Agent A (session 1)
  participant CA as criteria (machine A)
  participant S as Criteria server
  participant CB as criteria (machine B)
  participant B as Agent B (session 2)
  A->>CA: criteria_note_write "export tests need TZ=UTC"
  CA->>S: POST /v1/notes (background flush)
  CB->>S: GET /v1/notes?since=cursor (every ~30 s)
  B->>CB: PostToolUse hook (edits internal/orders/export.go)
  CB-->>B: additionalContext: "[pitfall] export tests need TZ=UTC (unverified)"
  B->>CB: criteria_note_vote confirm
```

- **Write.** `criteria install` registers an MCP server (`criteria mcp`) with
  three tools: `criteria_note_write`, `criteria_note_search` and
  `criteria_note_vote` (`criteria note …` does the same from a shell). The
  SessionStart hook tells the agent when a note is worth writing.
- **Deliver.** The SessionStart, UserPromptSubmit and PostToolUse hooks add
  relevant notes from *other* sessions to the agent's context: scored by
  repository, swarm, shared files and the session's first prompt, at most three
  at a time, each once per context, marked as unverified. Hooks read a local
  index only, so they never wait on the network.
- **Keep it honest.** Notes expire (24 h; 14 days with `scope: repo`),
  confirmations extend them, refutations bury them, duplicates merge (by
  embeddings when the server has Voyage, by text otherwise), and a note
  whose files changed since its commit is flagged *possibly stale*. The server
  counts **rediscoveries** (a session writing what it was never shown), the
  number that says whether notes arrive in time.

`CRITERIA_NOTES=0` turns it off; `CRITERIA_SWARM=<name>` groups the sessions of
one swarm. The full design, trade-offs and API:
[docs/live-notes.md](docs/live-notes.md).

## Configuration

Everything lives in `deploy/.env` (`setup.sh` writes it; template:
[deploy/.env.example](deploy/.env.example)). Apply changes with
`docker compose -f deploy/compose.yaml --env-file deploy/.env up -d`.
With `criteria up` it's `~/.criteria/server/.env`, and `criteria up` applies it.

| Variable | Needed | What it does |
|---|---|---|
| `CRITERIA_ADMIN_PASSWORD`, `CRITERIA_WRITER_PASSWORD`, `CRITERIA_READER_PASSWORD` | yes (generated) | Postgres roles: migrations, the app (append-only on events), read-only analysis |
| `CRITERIA_UI_SESSION_SECRET` | yes (generated) | Signs UI sessions; the UI is off without it. Changing it signs everyone out |
| `CRITERIA_DOMAIN` | for HTTPS | Caddy serves it and gets the certificate (`--profile https`) |
| `CRITERIA_PUBLIC_URL` | recommended | Where people reach Criteria (`https://criteria.acme.dev`): login links, GitHub callback, secure cookies |
| `CRITERIA_TRUST_PROXY` | with Caddy | `1` when a reverse proxy is in front (client IPs, https) |
| `CRITERIA_API_BIND`, `CRITERIA_API_PORT` | no | Where the API listens: `127.0.0.1:3000` (default, behind Caddy) or `0.0.0.0` |
| `CRITERIA_GITHUB_CLIENT_ID`, `CRITERIA_GITHUB_CLIENT_SECRET` | for GitHub sign-in | A [GitHub OAuth App](https://github.com/settings/applications/new) with callback `PUBLIC_URL/ui/auth/github/callback` |
| `CRITERIA_ANTHROPIC_API_KEY` | no | Attempt analysis, grouping names, advice intent (Claude Haiku and Sonnet). Without it, `criteria analyze` answers the model calls with the developer's own Claude Code or Codex |
| `CRITERIA_VOYAGE_API_KEY` | no | Embeddings for grouping and advice. Without it: one group per category, advice picked by words |
| `CRITERIA_GITHUB_TOKEN` or `CRITERIA_GITHUB_OWNER_TOKENS` (`owner=token,…`) | for private repos | Reads pull requests to link sessions to features (public repos work without) |
| `CRITERIA_IMAGE` | no | The API's image. `setup.sh` builds `criteria-server:local`; `criteria up` uses `ghcr.io/juanfraherrero/criteria-server:<version>`, or builds the release's source when it can't pull it |
| `CRITERIA_UI_PASSWORD_HASH` | no | A server-wide administrator password (creates organizations, sees all). Hash: `printf %s "$PW" \| docker compose … run --rm api node dist/viewer/hash-password.js` |

Recording works with only the generated values, and so does the analysis:
`criteria analyze` (from a repository clone) syncs its pull requests,
analyzes the attempts and writes the insights (details below). Without
API keys, your own agent does the model's part.

## Organizations and access

```
organization ─┬─ members (owner · admin · member) ── personal API tokens, one per machine
              ├─ repositories (github owner/name, each in exactly one organization)
              └─ installations (one per machine) ── sessions ── events
```

- Every session, repository, insight and replay belongs to one organization.
  Other organizations get a 404, even for things that exist.
- A repository joins the organization that lists its GitHub owner, the first
  time a member records a session in it (or an owner adds it in Settings).
- `criteria` authenticates with a personal token (`crt_…`, only its SHA-256 is
  stored). Removing a member or revoking a token cuts access at once.
- People sign in to the UI with GitHub, a personal token, or the optional
  administrator password.

Server-side administration without the UI:
`docker compose -f deploy/compose.yaml --env-file deploy/.env exec api node dist/admin.js help`
(organizations, members, tokens, repositories, disabling users).

The full model, flows and security notes: [docs/organizations.md](docs/organizations.md).

## Use

```sh
criteria login --server URL      # sign this machine in (browser approval)
criteria install                 # Claude Code hooks for every project (~/.claude/settings.json)
criteria install --agent codex   # Codex hooks
criteria install --scope project # hooks in ./.claude/settings.json: this project only
criteria install --thinking-summaries  # also ask Claude Code for reasoning summaries
criteria install --no-mcp        # hooks only: don't give the agent the live-notes tools
criteria note write --kind pitfall "…"  # live notes from a shell (also: search, vote, list)
criteria status                  # hooks, server, account, pending records
criteria flush                   # send the spool to the server now
criteria analyze                 # sync this repo's PRs, analyze new attempts, rebuild its insights
criteria eval --session ID       # replay a recorded session with and without advice (docs/eval.md)
criteria logout                  # forget this machine's token
criteria uninstall               # remove the Criteria hooks and MCP server, nothing else
```

`install` keeps everything else in the settings file (other hooks, keys and
their order), backs it up first (`settings.json.criteria-backup-<time>`), and
is safe to run again. Sessions already open aren't recorded until restarted.
Hooks run in the background except `SessionStart`, `UserPromptSubmit`,
`PostToolUse` (Claude Code; it delivers live notes, local files only, 5 s cap)
and `SessionEnd`. They always exit 0, and only print context for the agent:
the advice and live notes.
Errors go to `~/.criteria/errors.log`.

### Analyze a repository

Run `criteria analyze` in a clone whose `origin` is on GitHub (or pass
`--repo owner/name`). Each branch agents worked on that became a pull request
is an *attempt* (merged, closed, abandoned or in progress). Three steps run on
the server:

1. **sync**: reads the pull requests and links them to recorded sessions by branch.
2. **attempts**: a model summarizes what each new attempt did and how it went
   (already analyzed attempts are skipped).
3. **pipeline**: groups attempts by kind of task and writes each group's insights.

A group needs a few attempts before it has insights, so a new repository shows
more after several PRs. See [docs/insight-pipeline.md](docs/insight-pipeline.md).

On a server without API keys, `criteria analyze` also answers the model
calls itself, running `claude -p` (or `codex exec`) on your machine:

```
The server has no API key: claude on this machine answers its model calls (3 at a time, your own subscription).
…
    claude answered 12 model calls (0 failed)
```

`--workers N` sets how many run at once, and `CRITERIA_HARNESS=codex` picks
Codex. Those runs aren't recorded: `CRITERIA_RECORD=0` makes every hook do
nothing.

### Codex

`criteria install --agent codex` (add `--scope project` for one project), open
a new Codex session and trust the Criteria hooks in `/hooks`. Criteria records
prompts with the available skills and MCP servers, tool use, final answers and
Codex's native USD cost per thread when it reports one. Per-turn files live in
`~/.criteria/turns`.

### What is recorded

Claude Code and Codex both register `SessionStart`, `UserPromptSubmit`,
`PreToolUse`, `PermissionRequest`, `PostToolUse`, `SubagentStart`,
`SubagentStop`, `PreCompact`, `PostCompact`, `Stop` and `SessionEnd`; Claude
Code also `PostToolUseFailure`, `PermissionDenied`, `Notification` and
`StopFailure`. Each record holds the full hook payload, plus every new line of
the session's (and its subagents') transcript. Records go to
`~/.criteria/events.jsonl` first; a background `criteria flush` sends them and
empties the spool once the server has them. Offline, they wait.

**The records hold everything the agent saw** (prompts, file contents,
command output, secrets). Treat `~/.criteria/` and the database as sensitive,
and serve the server over HTTPS.

## Install options

| Variable | Effect |
|---|---|
| `CRITERIA_SERVER=URL` | also sign in to that server after installing |
| `CRITERIA_VERSION=vX.Y.Z` | install that release instead of the latest |
| `CRITERIA_INSTALL_DIR=DIR` | install the binary there |
| `CRITERIA_NO_HOOKS=1` | install the binary only |

Binaries land in `/usr/local/bin` or `~/.local/bin` (`%LOCALAPPDATA%\Programs\criteria`
on Windows), checksum verified. **With Go**:
`go install github.com/juanfraherrero/criteria/cmd/criteria@latest`.
**Uninstall**: `criteria flush && criteria uninstall && rm "$(command -v criteria)"`
(`~/.criteria` keeps the spool and installation ID; delete it if you won't reinstall).

## Architecture

| Piece | Where | What it does |
|---|---|---|
| CLI and hooks | `cmd/criteria`, `internal/` (Go, one binary) | Installs hooks into Claude Code / Codex, appends each event and new transcript lines to a local spool, flushes it to the API in the background, asks for advice on the first prompt, `login` / `analyze` / `eval` |
| Live notes | `internal/notes`, `cmd/criteria/mcp.go`, `server/src/notes` | MCP server with the note tools, local index and per-session state, relevance scoring, delivery through hooks; `/v1/notes` (write, pull by cursor, search, votes, deliveries) |
| API and UI | `server/` (NestJS 12, TypeScript) | `/v1/events` ingest (Zod-validated, idempotent by installation + seq), `/v1/advise`, `/v1/analysis/*`, `/v1/auth/*`; the UI at `/ui` (traces, features, insights, settings) |
| Database | Postgres 18 + pgvector (`server/drizzle/` migrations) | Append-only `events`; organizations, users, tokens, repositories; derived tables (features, attempts, groups, insights, embeddings) recomputed at will |
| Edge | Caddy (`deploy/compose.yaml`, profile `https`) | TLS with automatic certificates, reverse proxy to the API |
| Analysis | `server/src/analysis`, `server/src/pipeline` | GitHub PRs → attempts → LLM digest → task groups → friction / pattern / contrast insights → advice block |

Deeper docs: [storage design](docs/storage-design.md) ·
[organizations and access](docs/organizations.md) ·
[ingest API](docs/ingest-api.md) · [advise API](docs/advise-api.md) ·
[live notes](docs/live-notes.md) ·
[insight pipeline](docs/insight-pipeline.md) · [eval](docs/eval.md) ·
[deploy and operations](deploy/README.md) · [tests](docs/testing.md).

## Develop

```sh
make build   # bin/criteria
make test    # gofmt, go vet, go test
cd server && npm ci && npm test        # server unit tests
```

Server e2e tests need a migrated Postgres: see
[deploy/README.md](deploy/README.md#run-it-locally). Releases: push a `v*` tag;
goreleaser builds linux, darwin and windows for amd64 and arm64.

Contributions are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Found a
security issue? Please report it privately: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
