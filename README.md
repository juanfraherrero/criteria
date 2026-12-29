# Criteria

**Your team's coding agents, learning from each other.** Criteria records every
Claude Code and Codex session your developers run, links them to the pull
requests they became, finds what worked and what wasted time, and hands that
to the next agent before it starts.

- **Records everything**: prompts, tool calls, subagents, permissions,
  transcripts, cost. One small Go binary installs the hooks; nothing changes
  in how people work.
- **Self-hosted**: your traces (they hold prompts, code and secrets) stay on
  your server. One command brings it up, with HTTPS.
- **Organizations → repositories → sessions**: everyone in your organization
  shares the same context per repository; other organizations on the server
  see nothing.
- **Advice that's measured**: insights are injected on a session's first
  prompt, and `criteria eval` replays tasks with and without them.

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
```

## Self-host in 5 minutes

You need a Linux machine with Docker (Compose included) and, for HTTPS, a
domain pointing at it with ports 80 and 443 open.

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

No domain yet? `--open` serves plain HTTP on port 3000 (private networks
only); with neither flag it listens on `127.0.0.1:3000` to try it locally.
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

## Configuration

Everything lives in `deploy/.env` (`setup.sh` writes it; template:
[deploy/.env.example](deploy/.env.example)). Apply changes with
`docker compose -f deploy/compose.yaml --env-file deploy/.env up -d`.

| Variable | Needed | What it does |
|---|---|---|
| `CRITERIA_ADMIN_PASSWORD`, `CRITERIA_WRITER_PASSWORD`, `CRITERIA_READER_PASSWORD` | yes (generated) | Postgres roles: migrations, the app (append-only on events), read-only analysis |
| `CRITERIA_UI_SESSION_SECRET` | yes (generated) | Signs UI sessions; the UI is off without it. Changing it signs everyone out |
| `CRITERIA_DOMAIN` | for HTTPS | Caddy serves it and gets the certificate (`--profile https`) |
| `CRITERIA_PUBLIC_URL` | recommended | Where people reach Criteria (`https://criteria.acme.dev`): login links, GitHub callback, secure cookies |
| `CRITERIA_TRUST_PROXY` | with Caddy | `1` when a reverse proxy is in front (client IPs, https) |
| `CRITERIA_API_BIND`, `CRITERIA_API_PORT` | no | Where the API listens: `127.0.0.1:3000` (default, behind Caddy) or `0.0.0.0` |
| `CRITERIA_GITHUB_CLIENT_ID`, `CRITERIA_GITHUB_CLIENT_SECRET` | for GitHub sign-in | A [GitHub OAuth App](https://github.com/settings/applications/new) with callback `PUBLIC_URL/ui/auth/github/callback` |
| `CRITERIA_ANTHROPIC_API_KEY` | for insights | Attempt analysis, grouping names, advice intent (Claude Haiku and Sonnet) |
| `CRITERIA_VOYAGE_API_KEY` | for insights | Embeddings for grouping and advice |
| `CRITERIA_GITHUB_TOKEN` or `CRITERIA_GITHUB_OWNER_TOKENS` (`owner=token,…`) | for private repos | Reads pull requests to link sessions to features (public repos work without) |
| `CRITERIA_UI_PASSWORD_HASH` | no | A server-wide administrator password (creates organizations, sees all). Hash: `printf %s "$PW" \| docker compose … run --rm api node dist/viewer/hash-password.js` |
| `CRITERIA_INGEST_TOKEN` | no | Legacy shared token for the `default` organization. Leave empty |

Recording works with only the generated values. The API keys turn on the
analysis: `criteria analyze` (from a repository clone) syncs its pull
requests, analyzes the attempts and writes the insights (details below).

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
criteria status                  # hooks, server, account, pending records
criteria flush                   # send the spool to the server now
criteria analyze                 # sync this repo's PRs, analyze new attempts, rebuild its insights
criteria eval --session ID       # replay a recorded session with and without advice (docs/eval.md)
criteria logout                  # forget this machine's token
criteria uninstall               # remove the Criteria hooks, nothing else
```

`install` keeps everything else in the settings file (other hooks, keys and
their order), backs it up first (`settings.json.criteria-backup-<time>`), and
is safe to run again. Sessions already open aren't recorded until restarted.
Hooks run in the background except `SessionStart`, `UserPromptSubmit` and
`SessionEnd`, always exit 0, and only `UserPromptSubmit` prints (the advice).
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
| API and UI | `server/` (NestJS 12, TypeScript) | `/v1/events` ingest (Zod-validated, idempotent by installation + seq), `/v1/advise`, `/v1/analysis/*`, `/v1/auth/*`; the UI at `/ui` (traces, features, insights, settings) |
| Database | Postgres 18 + pgvector (`server/drizzle/` migrations) | Append-only `events`; organizations, users, tokens, repositories; derived tables (features, attempts, groups, insights, embeddings) recomputed at will |
| Edge | Caddy (`deploy/compose.yaml`, profile `https`) | TLS with automatic certificates, reverse proxy to the API |
| Analysis | `server/src/analysis`, `server/src/pipeline` | GitHub PRs → attempts → LLM digest → task groups → friction / pattern / contrast insights → advice block |

Deeper docs: [storage design](docs/storage-design.md) ·
[organizations and access](docs/organizations.md) ·
[ingest API](docs/ingest-api.md) · [advise API](docs/advise-api.md) ·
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
