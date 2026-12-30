# Contributing

Thanks for helping. Criteria is a Go CLI (`cmd/`, `internal/`) plus a NestJS
server (`server/`) on Postgres. [AGENTS.md](AGENTS.md) is the map of the code
and the rules that must not break (hooks never print or fail, the user's
config is never reordered, `events` is append-only); read it first, whether
you're a person or a coding agent.

## Set up

```sh
make build && make test                  # the CLI: gofmt, vet, tests
cd server && npm ci && npm test          # the server's unit tests
```

The server's e2e tests need a migrated Postgres 18 with pgvector:
[deploy/README.md](deploy/README.md#run-it-locally).

## Pull requests

- One topic per PR, against `main`, with the test plan from the template.
- A behaviour change comes with a test that fails without it.
- Every test is listed in [docs/testing.md](docs/testing.md) with what it
  guarantees; CI fails when one is missing (`node scripts/test-catalog.mjs`).
- Schema changes are new migrations in `server/drizzle/`, never edits to an
  applied one.
- Tests never touch your real `~/.claude`, `~/.codex` or `~/.criteria`.
- Code, comments, commits and docs are in English.

Not sure where to start? [docs/backlog.md](docs/backlog.md) lists what's pending.
