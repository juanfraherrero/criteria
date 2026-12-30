# AGENTS.md (server/)

The NestJS service in front of Criteria's Postgres. It owns the schema
(Drizzle migrations), takes the events Criteria's hooks send
(`POST /v1/events`, contract in [../docs/ingest-api.md](../docs/ingest-api.md))
and answers `GET /health`. The repo's own guide is
[../AGENTS.md](../AGENTS.md): read it first. The schema's design is
[../docs/storage-design.md](../docs/storage-design.md); running and deploying
it, [../deploy/README.md](../deploy/README.md).

## This service

- `src/db/schema.ts` is the schema. `drizzle/<timestamp>_<name>/migration.sql`
  are the migrations, applied in order. Changing a table means
  `npm run db:generate -- --name <what>`, reading the generated SQL, and
  committing it. Never edit a migration that was already applied. SQL drizzle-kit
  can't generate (roles, grants, compression, seed rows) goes in a custom one:
  `npm run db:generate -- --custom --name <what>`.
- Migrations are a release step (`npm run db:migrate`, the `migrate` service
  in deploy/compose.yaml), run as the owner `criteria_admin`, through
  `MIGRATE_DATABASE_URL`. The app never migrates at startup.
- The app connects as `criteria_writer` (`DATABASE_URL`): it can insert and
  select, never update or delete. `events` is append-only, and idempotent on
  `(installation_id, seq)`: insert with `on conflict do nothing`. A new table the
  writer needs gets its `GRANT` in the same migration. The derived tables
  (`features`, `attempts`, `attempt_sessions`, `embeddings`, `groups`,
  `group_members`, `category_models`) are the exception:
  recomputed from events and GitHub, so the writer may also update and delete
  them. `session_refs` is not derived that way: insert-only, written at ingest.
- **Every input is validated with Zod.** The environment at startup
  (`src/env/env.ts`), every request body through `@Body({ schema })` (the
  global `StandardSchemaValidationPipe`, registered as `APP_PIPE`), and each
  event's payload by its source (`src/ingest/sources.ts`). Envelopes are
  `z.strictObject` (unknown fields are a 400); payload schemas are
  `z.looseObject` (require what we extract, store the rest whole). A new agent
  format is a new source version there, with a test in `sources.spec.ts`.
- Layout: `src/ingest/` is the feature (controller: HTTP only; service: rules;
  repository: queries; `ingest.schemas.ts`: the envelope; `sources.ts`: the
  payloads). `src/setup.ts` holds what `main.ts` and the e2e test both apply
  (body limit, shutdown hooks).
- `src/analysis/` turns events into features: `github.ts` (the REST calls,
  Zod-read), `link.ts` (pure: sessions on branches → attempts), `digest.ts` (pure:
  Claude transcript lines → turns, steps and metrics), the repository and
  service behind `POST /v1/analysis/sync` and `GET /v1/analysis/attempts/:id/digest`;
  `insights.*` (the LLM steps behind `POST`/`GET /v1/analysis/insights`:
  `llm.ts` wraps the Anthropic SDK behind the `Llm` interface, which tests fake).
  The analysis stages inject `ANALYSIS_LLM`: Anthropic with a key, else
  `broker.ts`, which hands each call to the requesting organization's
  `criteria analyze` (`harness.controller.ts`: `GET /v1/analysis/harness`,
  `POST …/next`, `POST …/jobs/:id`; answers checked against the Zod schema).
  Controllers that run stages wrap them in `asOrganization`. `LLM` stays
  Anthropic-or-null for the hot paths (advise). Without an embedder,
  grouping is one group per category and advise picks by words
  (`advise.lexical.ts`). See ../docs/insight-pipeline.md → Without API keys.
- `src/advise/` answers `POST /v1/advise` (docs/advise-api.md): first prompt of
  a session only, eval shadows replay the original block, Haiku intent
  (`advise.intent.ts`, 2.5 s, raw prompt as fallback), Voyage embedding, a walk
  down the repo's group tree (`advise.walk.ts`, pure; nodes cached 60 s) and
  `pipeline/deliver`'s `buildBlock`; a repo without groups keeps the legacy
  vote (`advise.logic.ts`). Each answer is a row of `advice_log` with its block.
- `src/notes/` is live notes (../docs/live-notes.md): `POST /v1/notes` (write;
  idempotent on `clientId`; a duplicate, by text or by Voyage similarity,
  becomes a confirmation and a rediscovery if that session was never shown it;
  10 notes per session, then 429), `GET /v1/notes?repo&since` (changes by
  `rev`, one sequence bumped on every update), `POST /v1/notes/search`,
  `POST /v1/notes/:id/vote` (id or clientId; one vote per session),
  `POST /v1/notes/deliveries`, and `/ui/api/notes{,/stats}`. Rules are pure in
  `notes.logic.ts` and mirrored by the Go client: keep them in step. The writer
  may update `notes` (counters); `note_votes` and `note_deliveries` are insert-only.
- `src/eval/` answers `GET /v1/eval/seed/:sessionId` (docs/eval.md): a session's repo, base commit, first prompt and merged feature with its test files, for `criteria eval`.
- `src/pipeline/` holds the insight pipeline's stages, one folder each: `grouping`, `complexity`, `extract` and `deliver`, each with a pure core and unit tests. `pipeline.module.ts` wires stages B and C. Stage B: `POST /v1/analysis/pipeline {repo, minSplit?, minLeaf?, minCount?}` (ingest token) runs `grouping/grouping.service.ts` (task embeddings, classifier, tree per category, Haiku names) over `grouping.repository.ts` and stores `groups`, `group_members` and `category_models`. Stage C: `POST /v1/analysis/pipeline/extract {repo, minCount?, similarityThreshold?, force?}` (also run after grouping) runs `extract/extract.service.ts` per node (friction, pattern, contrast; Haiku and Sonnet; skips a node whose `groups.extract_hash` is unchanged, unless `force`) and replaces the node's non-legacy `insights`; facts and differences are grouped by meaning (`similarity.ts`, Voyage embeddings) and each node returns `diagnostics` counters. `minCount` (default 10) is how many same-complexity attempts a level needs for an expected cost; the repo level falls back to `min(3, minCount)`, so a small repo still rates its attempts. See [../docs/insight-pipeline.md](../docs/insight-pipeline.md).
- `src/viewer/` serves one page at `/ui` and the Criteria proxy serves the
  same page at `/criteria/`. Build the local workspace in `board/` with
  `npm run build:workspace`. Keep the nonce CSP, render data as text and
  load no scripts or fonts from external services. The viewer owns
  sign-in (scrypt hash of one master password, an HMAC-signed cookie, 5
  failures per IP per 15 min) and read-only endpoints under `/ui/api`
  (`UiSessionGuard`). `summarize.ts` turns each source's payload into one
  line; a new source or type gets a case and a test there. Features and Insights
  read `/ui/api/{repos,features,insights,replays}` (
  comparisons, insights, attempts) and `/ui/api/sessions/:id/playback`
  (`playback.ts`, pure: a session as timed lines for the side-by-side player).
  The Criteria home page opens first and reads `/ui/api/impact/summary` for the workspace.
  The organization filter uses the repository owner. The Task costs tab in Insights
  reads `/ui/api/impact?repo=` and `/ui/api/replays?repo=`. `impact.ts` owns
  the shared comparison rules for the workspace and the repository.
- The groups and engine APIs remain behind `UiSessionGuard`. The Criteria
  proxy gives engine requests a long timeout. `engine.runs.ts` limits each
  repository to one run per action.
- `src/auth/` is who may do what (docs/organizations.md). Every `/v1`
  controller uses `ApiTokenGuard` (personal `crt_` tokens only); every
  `/ui/api` one `UiSessionGuard`
  (signed cookie: expiry, organization, user; membership re-checked per
  request). Both set the request's `Principal`, read with `@CurrentPrincipal()`.
  **A new endpoint that takes a repo calls `auth.assertRepo(p, repo)`** (404
  for another organization's); one without a repo filters by
  `p.organizationId` in SQL (sessions through `installations.organization_id`).
  Derived rows take their organization from the repo (`db/organization.ts`).
  Ingest claims repositories (`claimSeen`, rules in `auth/rules.ts`). The
  writer may update and delete `organizations`, `users`, `memberships`,
  `api_tokens`, `device_codes` and `repositories`. `test/organizations.e2e-spec.ts`
  proves the isolation. E2e tests act as the `e2e` organization's owner
  (`E2E_TOKEN`, created by `test/setup-organization.ts`); tests that insert
  derived rows directly register their repo first (`claimRepo`).
- Never log request bodies.
- The data is sensitive (prompts, file contents, secrets): no telemetry to
  third-party services. The scaffold's `@nestjs/observe` was removed on purpose.

## NestJS notes

- This app's NestJS (12) is likely newer than what you know:
  https://docs.nestjs.com/llms.txt indexes its docs. The skills in `.claude/skills`
  and `.agents/skills` are NestJS's official ones (`npx @nestjs/skills add --agent all`
  updates them).
- Check Nest's first-party packages before adding a library
  (`@nestjs/config`, `@nestjs/terminus`, `@nestjs/throttler`, …). The database
  goes through `@nestjs/drizzle`: inject it with `@InjectDrizzle()`, and in
  tests override `getDrizzleToken()`.
- ESM only: relative imports end in `.js`, no `__dirname` (`import.meta.dirname`).
  Tests are Vitest (`vi.fn()`): unit tests beside the code as `*.spec.ts`
  (`npm test`), e2e in `test/` against a migrated database (`npm run test:e2e`).
- `npm run lint` (oxlint) and `npm run build` must pass; CI runs both, plus
  the migrations and deploy/smoke.sh against Postgres 18.
