# Live notes: agents in parallel learning from each other, while they work

Status: implemented (2026-12-30). Code: `internal/notes/` (client: local
index, relevance, delivery, sync), `cmd/criteria/mcp.go` and
`cmd/criteria/note.go` (the tools), `server/src/notes/` (storage, search,
votes). Tests: [testing.md](testing.md), sections "live notes".

## The problem

Criteria's insights come from finished work: a session ends, its pull request
merges or not, the pipeline analyses the attempt and the next session gets
the lesson. That loop takes hours. It fits one developer running one agent
after another.

It doesn't fit **agents in parallel**: subagents of one session, several
sessions in worktrees, swarms an orchestrator starts. They run at the same
time, on the same repository, and stumble on the same things. When one
discovers that `make test` needs `DOCKER_HOST` set, or that the payments
module mocks the clock, the four others discover it again, each paying the
tokens and minutes. A nightly job is too late: the swarm is over in twenty
minutes.

## The idea

Two speeds of learning:

| | Durable insights (existing) | Live notes (this) |
|---|---|---|
| Written by | the pipeline, from finished sessions and PRs | the agent itself, while it works |
| Latency | hours | seconds |
| Trust | backed by outcomes (merged PRs, costs) | an unverified hint from a peer |
| Reaches | new sessions, on their first prompt | sessions running now, on their next tool call |
| Lives | until the evidence changes | a day for a swarm, two weeks for a repo |

An agent that discovers something non-obvious **writes a note** with a tool.
Criteria **routes it** to the sessions it's relevant to, and **injects it**
into their context at the next moment they can take it. They **confirm or
refute** it, which decides how long it lives and how loudly it's repeated.

```mermaid
sequenceDiagram
  autonumber
  participant A as Agent A (worktree 1)
  participant MA as criteria (A's machine)
  participant S as Criteria server
  participant MB as criteria (B's machine or same one)
  participant B as Agent B (worktree 2)
  Note over A,B: SessionStart: both learn they have criteria_note_write / search / vote
  A->>MA: criteria_note_write("make test needs DOCKER_HOST", files: Makefile)
  MA->>MA: local index (instant for agents on this machine)
  MA->>S: POST /v1/notes (dedupe, embed, store)
  S-->>MB: GET /v1/notes?since=cursor (background sync, ~30 s)
  B->>MB: PostToolUse hook (after any tool call)
  MB->>MB: inbox: new, relevant to B's task, not seen
  MB-->>B: additionalContext: "Live note (unverified): make test needs DOCKER_HOST…"
  B->>MB: criteria_note_vote(id, confirm)
  MB->>S: POST /v1/notes/:id/vote (extends its life)
```

## Design

### 1. The tools

`criteria mcp` is a stdio [MCP](https://modelcontextprotocol.io) server inside
the same binary. `criteria install` registers it with each agent's own CLI
(`claude mcp add --scope user criteria -- criteria mcp`,
`codex mcp add criteria -- criteria mcp`), so there's nothing else to install.

| Tool | Input | Does |
|---|---|---|
| `criteria_note_write` | `text` (≤ 600 chars), `kind` (`pitfall`, `fix`, `fact`, `warning`), `files?`, `scope?` (`swarm` default, `repo`) | Stores the note locally at once, sends it to the server. A note very close to an existing one is merged into it as a confirmation (and counted as a *rediscovery* if its author hadn't been shown it). |
| `criteria_note_search` | `query`, `files?` | Notes about a topic: the local index first, then the server. |
| `criteria_note_vote` | `id`, `vote` (`confirm`, `refute`), `reason?` | Confirming extends a note's life; refuting buries it. |

The same operations exist in the shell (`criteria note write|search|vote|list`)
for harnesses without MCP, and the instructions mention both.

**Which session is calling?** An MCP server isn't told the session it serves.
The hooks are: each one leaves the session's state in
`~/.criteria/notes/sessions/` (id, cwd, repo, first prompt, files touched). The
tools pick the most recently active session in their working directory, or
`CRITERIA_SESSION_ID` when set. Parallel agents in one directory are subagents
of one session (the same id) or worktrees (different directories), so the
directory resolves it in practice.

### 2. Told at birth

`SessionStart` adds a short block to the agent's context: which tools it has
and, above all, **when to write**: only something non-obvious that would have
saved another agent time (a command that fails and its fix, an environment
quirk, a wrong assumption about the code). Never progress reports. This rule
is what keeps the channel useful; noise would drown it.

### 3. Who is "the swarm"

- **Subagents of one session** share the parent's `session_id` in both Claude
  Code and Codex: they're one swarm by construction. Delivery is per
  `session + subagent id`, so a sibling subagent gets what another wrote.
- **Separate sessions** (terminals, worktrees, orchestrators) are one swarm
  when they share `CRITERIA_SWARM` (an orchestrator sets it, e.g. a Vercel
  Board channel id), or, without it, when they work on the same repository
  at the same time.

### 4. Who gets a note: relevance

A pure function (`notes.Score`, unit-tested) scores a note against a live
session from what the hooks already know, without the network:

| Signal | Weight |
|---|---|
| Same explicit swarm (`CRITERIA_SWARM`) | 0.5 |
| Same repository, the note written while the session was active | 0.2 |
| A file the note names was touched by the session (or its directory) | 0.4 (0.2) |
| Words shared by the note and the session's task (first prompt + files), stop words aside | up to 0.4 |
| Kind `pitfall` or `warning` | +0.05 |

A note is **pushed** at 0.5 or more; below, it stays available to
`criteria_note_search`. So: within a declared swarm, any overlap in topic
reaches; across a repository, only notes clearly about the same task or files
do. Its author's own context never gets it back; refuted or expired notes
never go out. At most three notes per injection, 2,000 characters.

*Why not embeddings here?* The decision runs inside a hook on every tool
call, on the developer's machine, with no network. Lexical overlap with the
task and file overlap are cheap and explainable. The server does use
embeddings (when Voyage is configured) where latency allows: merging
duplicates and searching.

### 5. Delivered at the right moment

An agent takes new context only from a synchronous hook that prints
`additionalContext`. Criteria uses three:

| Hook | Delivers |
|---|---|
| `SessionStart` | the tool instructions, and notes of an explicit swarm |
| `UserPromptSubmit` | relevant notes, next to the prompt's advice (one block) |
| `PostToolUse` | notes that arrived since the last delivery: latency = until the next tool call, usually seconds |

`PostToolUse` was asynchronous in Claude Code; it's now synchronous with a
5-second timeout (Codex runs every hook synchronously already). To keep that
cheap the hook reads **only the local disk**: the inbox is a scan of the local
index, no request. Each delivery is remembered per session (and subagent), so
a note is never repeated to the same context.

### 6. The local index: a cache in the middle

`~/.criteria/notes/index.json` holds the notes of the repositories this machine
works on, with a cursor per repository. It's what makes delivery
network-free:

- **Writes are local first.** A note written by one agent is in the index
  immediately, so agents on the same machine (the common swarm) get it on
  their next tool call, even with the server down.
- **Sync rides on `criteria flush`**, which already runs in the background
  after hooks: push unsent notes, votes and deliveries; pull what changed
  since the cursor. Pulls are throttled to every 30 s per repository while
  sessions are active (`CRITERIA_NOTES_SYNC_SECONDS`); an idle machine doesn't
  poll at all. Thirty minutes, the first idea, would be too slow: a swarm is
  over by then.
- **The server is the source of truth.** The index is a cache: votes,
  refutations and expiries come down with the cursor (`rev`, bumped on every
  change, works like a tombstone), expired notes are pruned on every write.

### 7. When does a note get old

| Rule | Why |
|---|---|
| Swarm notes expire 24 h after their last confirmation; repo notes after 14 days | A swarm's discoveries are about its moment; a confirmed one keeps living |
| A note is **refuted** at 2 refutations, or more refutations than confirmations | Agents correct each other; a refuted note never goes out again |
| A note naming files that changed since its commit is shown as *possibly stale* | Code moves; the agent is told to check instead of trusting |
| Rewriting a known note confirms it instead of duplicating it | One note per lesson; its confirmations are the evidence |

The pipeline's durable insights stay the place where lessons become trusted:
confirmed notes are evidence it can use (see [backlog.md](backlog.md)).

### 8. Risks

- **Poisoning.** An agent that read a malicious file could write a note
  telling others to do something harmful. Notes are always framed as
  *unverified hints from a peer*, with their origin (agent, branch, age);
  they're length-limited, rate-limited per session (10 writes), and never
  leave the organization.
- **Noise.** The write rule, merging duplicates, the relevance threshold and
  the per-injection cap.
- **Latency.** The `PostToolUse` hook now makes the agent wait: it reads a
  small JSON file and writes the spool, as before. Measure it on real
  sessions ([backlog.md](backlog.md)).

### 9. Does it work? The rediscovery rate

The claim to prove is *fewer repeated stumbles*. Criteria measures it directly:
when an agent writes a note that merges into an existing one, it rediscovered
it. If that session had been shown the note, it's a confirmation; if not,
it's a **rediscovery**, a stumble the system didn't prevent. Per repository,
`GET /ui/api/notes/stats` reports notes written, deliveries, confirmations,
refutations and rediscoveries. Fewer rediscoveries per note delivered, over
time and in `criteria eval` runs of swarms with and without notes, is the
evidence.

## API (`/v1`, personal token, repository of the caller's organization)

| Endpoint | Body / query | Answer |
|---|---|---|
| `POST /v1/notes` | `{clientId, repo, swarm?, agent, sessionId, installationId, kind, text, files?, commit?, branch?, scope}` | `{note, merged}`: idempotent on `clientId`; `merged` when it confirmed an existing note |
| `GET /v1/notes` | `?repo=&since=<rev>&limit=` | `{notes, cursor}`: every note changed since `rev`, including refuted and expired ones |
| `POST /v1/notes/search` | `{repo, query, files?, limit?}` | `{notes}` ranked: embeddings when configured, else words and files |
| `POST /v1/notes/:id/vote` | `{vote, installationId, sessionId, reason?}` | `{note}`: one vote per session and note |
| `POST /v1/notes/deliveries` | `{installationId, items: [{noteId, sessionId, at}]}` | `{stored}`: what was shown to whom, for the rediscovery rate |
| `GET /ui/api/notes` · `/ui/api/notes/stats` | `?repo=` | the notes and their counters, for the UI |

A note: `{id, clientId, repo, swarm, kind, text, files, commit, branch, scope,
agent, author, confirmations, refutations, rediscoveries, status
(active | refuted), createdAt, expiresAt, rev}`.

## Configuration

| Variable | Effect |
|---|---|
| `CRITERIA_NOTES=0` | no instructions, no deliveries, no tools registered on install |
| `CRITERIA_SWARM=<id>` | sessions sharing it are one swarm (set by an orchestrator) |
| `CRITERIA_SESSION_ID=<id>` | the session the tools act for, when the directory can't tell |
| `CRITERIA_NOTES_SYNC_SECONDS` | how often an active machine pulls notes (default 30) |
| `criteria install --no-mcp` | hooks only; the shell commands still work |

## What is not built yet

- A viewer tab for notes and the rediscovery rate (the `/ui/api/notes`
  endpoints exist).
- Checks inside real Claude Code and Codex sessions (backlog).
- Promoting confirmed notes into the pipeline's durable insights.
- Delivery on `PostToolUseFailure` (Claude Code), where a failure has just
  happened: its `additionalContext` support needs checking first.
- Organization-wide notes across repositories.
