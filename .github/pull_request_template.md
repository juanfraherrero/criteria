## What

<!-- What changes and why. Link the issue or the doc it follows. -->

## Test plan

<!-- docs/testing.md has the rules. Tick what applies. -->

- [ ] CI green (every job)
- [ ] A behaviour change comes with a test that fails without it
- [ ] New or renamed tests are in the catalog in docs/testing.md, with what each guarantees
- [ ] Checks run by hand (real agent sessions, deploys) are recorded in docs/testing.md → "Checks run by hand"
- [ ] Nothing touched the real `~/.claude`, `~/.codex`, `~/.criteria` or a shared database

Ran:

<!-- e.g. `make test`, `npm test`, `npm run test:e2e` against compose Postgres, a `claude -p` run… -->
