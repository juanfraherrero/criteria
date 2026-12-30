# deploy

A self-hosted Criteria server: Postgres, the API (which serves the UI) and,
optionally, Caddy with automatic HTTPS. The quick path is
[the README's self-host section](../README.md#self-host-in-5-minutes):
`./deploy/setup.sh --org NAME --owner GITHUB_LOGIN [--domain DOMAIN | --open] [--port 3000] [--db-port 5432]`.
The schema and why it looks like this: [docs/storage-design.md](../docs/storage-design.md);
organizations and access: [docs/organizations.md](../docs/organizations.md).

- `criteria up` (cmd/criteria/up.go) is the one-command path on a developer's
  own machine: the binary embeds `compose.yaml` and `initdb/` (`embed.go`),
  writes them with a generated `.env` to `~/.criteria/server/`, and runs them
  as the Compose project `criteria-up` with `CRITERIA_IMAGE` set to the
  release's image (`ghcr.io/juanfraherrero/criteria-server:<version>`,
  published by the Release workflow) or to a build of the release's source.
  It creates the roles itself when Postgres skipped `initdb/` (a folder the
  Docker VM can't see), then migrates, starts the API, creates the
  organization and installs the agents. `criteria down [--purge]` stops it.
- `setup.sh`: writes `.env` with fresh secrets (only when missing), starts
  `db`, runs `migrate`, starts `api` (and `caddy` with a domain), creates the
  organization and prints its owner's token. Safe to re-run.
- `compose.yaml`: `db` (Postgres 18, bound to `127.0.0.1` only), `api` (the
  API from `server/`, connected as `criteria_writer`), `migrate` (the
  same image running `npm run db:migrate`, then exiting) and `caddy`
  (profile `https`: TLS for `CRITERIA_DOMAIN`, proxying to `api`).
- `initdb/10-roles.sh` sets login passwords on a new volume. The first SQL
  files grant permissions under the original role names. The `criteria_roles`
  change renames the same roles to `criteria_writer` and `criteria_reader`.
  Use SCRAM passwords. PostgreSQL clears MD5 passwords on a role rename.
- `smoke.sh`: checks a migrated database (tables, no empty seeded organization, lz4, the
  writer appends but can't update or delete events). CI runs it.
- `.env.example`: every setting, explained. The real `.env` is never committed.

## Administer organizations

From the UI: `/ui/settings` (owners and admins: members, roles, repositories,
GitHub owners, tokens). From the host, the admin CLI:

```sh
dc="docker compose -f deploy/compose.yaml --env-file deploy/.env"
$dc exec api node dist/admin.js help
$dc exec api node dist/admin.js org create --name "Acme Labs" --github-owner acme-labs
$dc exec api node dist/admin.js member add --org acme-labs --login octocat --role admin
$dc exec api node dist/admin.js token create --org acme-labs --login ci-bot --name ci
$dc exec api node dist/admin.js user disable --login someone   # every token and session stops
```

Migrations live in `server/drizzle/`. A schema change is a new one
(`cd server && npm run db:generate -- --name <what>`), never an edit to one
already applied. Hand-written SQL (roles, grants, compression) goes in a
custom one: `npm run db:generate -- --custom --name <what>`.

## Run it locally

```sh
cp deploy/.env.example deploy/.env     # then set real passwords
docker compose -f deploy/compose.yaml --env-file deploy/.env up -d --wait db
docker compose -f deploy/compose.yaml --env-file deploy/.env run --rm --build migrate
docker compose -f deploy/compose.yaml --env-file deploy/.env up -d --wait api
curl http://127.0.0.1:3000/health
```

Sending events: [docs/ingest-api.md](../docs/ingest-api.md).

Connect as the writer, e.g. for the server's e2e test:

```sh
. deploy/.env
cd server && DATABASE_URL="postgres://criteria_writer:$CRITERIA_WRITER_PASSWORD@127.0.0.1:${CRITERIA_DB_PORT:-5432}/criteria" \
  npm run test:e2e   # creates an `e2e` organization, member and token
```

For a disposable local database only, delete its data with
`docker compose -f deploy/compose.yaml --env-file deploy/.env down -v`.

## Deploy

**Off since 2026-12-30:** the test VPS was emptied and the Deploy workflow
disabled in GitHub (`gh workflow enable Deploy` turns it back on). What
follows describes how it worked.

GitHub Actions deploys the current `main` commit after the push CI run passes.
The [Deploy workflow](../.github/workflows/deploy.yml) uses repository secrets.
It needs no GitHub environment. Running **Deploy** by hand checks the current
main commit and the VPS without changing a service. To retry a deployment,
rerun the automatic Deploy job for that commit.

The SSH key can only call [receive.sh](receive.sh). It pins GitHub repository
ID `1495213896` so renaming the repository does not change the deploy source.
The VPS checks the commit and CI status directly with GitHub and downloads
that commit. It uses the job's temporary read-only token over SSH.
It stores no GitHub credential.
A stale run skips deployment. A lock prevents overlapping updates.

[apply.sh](apply.sh) syncs only `server/` and `deploy/`, excluding `.env` and
the separate proxy files. It starts Postgres, checks Nginx in a temporary
container, builds the image, runs migrations and waits for a healthy API.
It then copies the two proxy files, starts the proxy, reloads Nginx and
checks the workspace. The database volume and backups stay in place.

### Set up the VPS once

The current server already has these directories and both environment
files. On a new Linux server, install Bash, Docker Engine with Compose,
curl, jq, rsync, tar, flock and OpenSSH. Create a dedicated `deploy` account
with Docker access. Docker access grants control of the host. Restrict who
can change `main` and review changes to the deployment files.

1. Install the SSH entry point from a reviewed checkout as root. Repeat
   the first command if the entry point changes. The application script
   comes from the tested commit on each deployment.

   ```sh
   sudo install -o root -g root -m 755 deploy/receive.sh /usr/local/bin/criteria-deploy
   sudo install -d -o deploy -g deploy /opt/criteria /opt/criteria/{server,deploy}
   sudo install -d /opt/criteria-proxy
   sudo install -o deploy -g deploy -m 644 deploy/criteria/{compose.yaml,default.conf} /opt/criteria-proxy/
   ```

2. On a new server only, create the two environment files. Use
   `deploy/.env.example` for `/opt/criteria/deploy/.env`. Set unique database
   passwords and an ingest token. Set the viewer password hash and session
   secret as described [below](#criteria-workspace). The proxy health
   check requires the viewer. Set `CRITERIA_IMAGE` in
   `/opt/criteria-proxy/.env` to the Nginx image digest tested in
   [CI](../.github/workflows/ci.yml). Keep both files readable by the
   deployment account and out of Git.

3. Generate a dedicated Ed25519 key on a trusted machine. Add its public
   key to the deploy account's `~/.ssh/authorized_keys` on one line with
   this exact prefix. Keep any existing keys.

   ```text
   restrict,command="/usr/local/bin/criteria-deploy" ssh-ed25519 <public-key> criteria-actions-deploy
   ```

4. In **Settings → Secrets and variables → Actions**, set these values
   at repository level. Verify the host key through a trusted connection.
   Remove the temporary private key from the setup machine after testing.

   | Kind | Name | Value |
   |---|---|---|
   | Secret | `DEPLOY_SSH_KEY` | Dedicated SSH private key |
   | Secret | `DEPLOY_KNOWN_HOSTS` | Verified OpenSSH host key line for the VPS |
   | Variable | `CRITERIA_VPS` | Matching host name or IP address |

5. Run **Deploy** by hand to check the setup. A successful check prints
   the verified commit ID. An automatic run prints the deployed ID only
   after both services pass their checks.

### Reaching the database

Postgres listens on the server's `127.0.0.1` only. From a laptop, a tunnel:

```sh
ssh -N -L 5432:127.0.0.1:5432 deploy@<server>
psql "postgres://criteria_reader:<password>@127.0.0.1:5432/criteria"
```

Criteria hooks don't connect to Postgres: they send events to the API, and
the database stays private.

### Reaching the API

With `CRITERIA_DOMAIN` set, start the `https` profile
(`docker compose … --profile https up -d`): Caddy listens on 80 and 443, gets
a Let's Encrypt certificate for the domain and forwards to the API, which
stays on `127.0.0.1`. Set `CRITERIA_PUBLIC_URL=https://DOMAIN` and
`CRITERIA_TRUST_PROXY=1` (setup.sh does). Behind your own proxy instead, do
the same and point it at `127.0.0.1:CRITERIA_API_PORT`.

Without TLS, `CRITERIA_API_BIND=0.0.0.0` opens `CRITERIA_API_PORT` over plain
HTTP: only on a private network, since prompts, file contents and secrets
would travel in the clear. Rocky/RHEL with firewalld also needs
`firewall-cmd --permanent --add-port=3000/tcp && firewall-cmd --reload`
(or 80 and 443 for Caddy).

## Criteria workspace

The API serves the workspace at `/ui`. The optional proxy in `deploy/criteria`
serves the same page at `http://127.0.0.1:4183/criteria/`. It forwards the
viewer routes and scopes the cookie to `/criteria/`. Sign in once at each
address, with a personal token or the master password (GitHub sign-in needs
`/ui` at `PUBLIC_URL`). The viewer is off until `UI_SESSION_SECRET` is set.

Each workspace link starts with `/ui` or `/criteria`. Open a link directly or
use the browser's Back and Forward controls. A refresh keeps the current page.

| Section | Path after the workspace prefix |
|---|---|
| Criteria (home) | `/impact` compares costs per 1,000 successful runs by organization. Select an organization to see its repositories at `/impact?org=owner`. |
| Features | `/features`, `/features/launched` |
| Feature details | `/features/:code` and its `/attempts`, `/insights`, `/replays`, `/contributors` and `/contributors/traces` pages |
| Traces | `/traces`, `/traces/:id`, `/traces/:id/turns`, `/traces/:id/conversation`, `/traces/:id/events` |
| Repository insights | `/insights`, `/insights/attempts`, `/insights/replays` with the repository in the `repo` query parameter |
| Task costs | `/insights/impact?repo=owner/name` shows costs and test results for each task and links to the replay player. |
| Board and comparison | `/board`, `/compare`, `/compare/:left/:right` |

Criteria groups repositories by owner. If there is only one owner, Criteria shows
the repositories directly. It compares tasks from the same experiment
with equal run counts and complete prices on both sides. For each side it divides
the cost of all matched runs by the number of successful runs and multiplies
the result by 1,000. The run counts show the actual sample size. Use [criteria eval](../docs/eval.md) to record a comparison.

On Features, circle size shows the number of traces. Hover over a circle or focus it with
the keyboard to highlight the corresponding feature in the list. Select a
count to open the trace links. Traces open in Turns and refresh every three seconds.
Use the panel button to hide or show the session list. On small screens, select Sessions to return to the list.
Green text identifies prompts that received Criteria insights and shows the injected text.
On Replays, drag the slider to pause and inspect both recordings.

The server requests public GitHub photos for repository owners from
`avatars.githubusercontent.com`. Only the account name and image size go
in the request. Photos identify repository owners. Developer names come
from the recorded machine accounts.

Search with Cmd+K or Ctrl+K. Search includes features, the 200 most recent
sessions and identifiers of older sessions linked to attempts.

**How to record attempt metrics**

1. Use a repository with a Git remote and [Criteria hooks](../README.md).
   Start a live agent session on a feature branch. The default branch and
   detached HEAD do not create attempts. Use a private connection for traces.
2. Let the hooks send the records. Run `criteria flush` to send pending events.
   Sync the repository through the authenticated `POST /v1/analysis/sync`
   endpoint with a JSON body such as `{"repo":"owner/name"}`.
3. Open Insights → Attempts, select the repository and expand a row.
   Check the linked traces for provider readings. Reload after the last
   usage events arrive. Sync again to update activity metrics or branch links.

Claude Code reports token counts in assistant message usage and USD cost in
`cost-state` events. Codex reports tokens in its rollout. The workspace does
not convert token counts into prices. When a trace has no reading, its cost
or token count stays unknown. The summary counts each trace once. A shared
trace can appear under multiple attempts, so do not add their totals.

The category comes from the saved attempt analysis or a single active
insight category that cites the branch. The viewer labels categories inferred
from changed paths. It does not call an external model. A sample trace cannot
supply missing provider measurements. Record a new run to measure that work.

Run `npm run build` in `server/` to build the API and the local bundle.
Deploy the API image to update both pages. The proxy needs no static files.

Turn it on (on the server, as `deploy`). The password is shown once and never
stored: only its scrypt hash goes in `.env`.

```sh
cd /opt/criteria
PASSWORD=$(openssl rand -base64 33 | tr -d '/+=' | cut -c1-32)
HASH=$(printf %s "$PASSWORD" | docker compose -f deploy/compose.yaml --env-file deploy/.env \
  run --rm -T --no-deps --entrypoint node api dist/viewer/hash-password.js)
printf 'CRITERIA_UI_PASSWORD_HASH=%s\nCRITERIA_UI_SESSION_SECRET=%s\n' "$HASH" "$(openssl rand -hex 32)" >> deploy/.env
docker compose -f deploy/compose.yaml --env-file deploy/.env up -d --wait api
echo "$PASSWORD"   # save it now
```

- A new password: replace both lines in `.env` the same way and restart
  `api`. A new `CRITERIA_UI_SESSION_SECRET` signs everyone out.
- Sign-in sets an `HttpOnly`, `SameSite=Strict` cookie for 12 hours by default.
  The cookie name is `criteria_ui`. Sign in again after the rename.
  With `rememberMe: true`, the cookie and its signed session expire after 30 days.
  Sign-out clears the cookie in that browser. Five wrong passwords from one
  address lock it out for 15 minutes.
- Without TLS the password and the cookie travel in the clear, like
  everything else on the test server.

## Analysis keys

The analysis (docs/storage-design.md → Derived tables) uses three optional
keys. The API starts without them; the work that needs one says so when it
runs. Add them to `deploy/.env` on the server, never to the repository, and
restart `api`:

```sh
CRITERIA_ANTHROPIC_API_KEY=…   # LLM calls (Claude)
CRITERIA_VOYAGE_API_KEY=…      # embeddings
CRITERIA_GITHUB_TOKEN=…        # read pull requests of the analysed repos
CRITERIA_GITHUB_OWNER_TOKENS=… # optional: a token per repository owner
```

`CRITERIA_ADVISE_MIN_SIMILARITY` (default 0.35) sets how similar a prompt
must be to recorded attempts before advice is added.

Voyage accounts without a payment method are limited to a few requests a
minute: advise answers `""` (logged as `error`) past it. Add a payment method
in dash.voyageai.com (the free tokens still apply).

The GitHub token only needs read access to pull requests (a fine-grained
token with "Pull requests: read" on the analysed repos). Public repositories
can be synced without one, at GitHub's anonymous rate limit (60 requests an
hour: one per page of pull requests and one per changed pull request).

A private repo of another account (a teammate's) returns 404 with your token.
`CRITERIA_GITHUB_OWNER_TOKENS` gives a token per repository owner, as
`owner=token` pairs separated by commas (`Joaco-gavernet=ghp_x,acme=ghp_y`).
The owner is matched ignoring case; its token is used before
`CRITERIA_GITHUB_TOKEN`, which still serves every other owner. Tokens are never
logged. Load one from the clipboard without showing it (copy the token first;
this replaces an existing line and recreates `api`):

```sh
pbpaste | ssh <server> 'read -r t; umask 077; cd /opt/criteria/deploy && { grep -v "^CRITERIA_GITHUB_OWNER_TOKENS=" .env; echo "CRITERIA_GITHUB_OWNER_TOKENS=<owner>=$t"; } > .env.new && mv .env.new .env && docker compose up -d --force-recreate api'
```

Replace `<owner>` with the account name. To keep several owners, set the whole
line by hand instead.

Then sync a repo, with a personal token (`crt_…`, from `criteria login` or
Settings → Tokens) in `CRITERIA_TOKEN`:

```sh
curl -s -X POST http://127.0.0.1:3000/v1/analysis/sync \
  -H "Authorization: Bearer $CRITERIA_TOKEN" -H 'Content-Type: application/json' \
  -d '{"repo":"owner/name"}'
```

The database image is `pgvector/pgvector:pg18` (Postgres 18 with pgvector).
On a server that ran `postgres:18`, the data volume works as is: pull, recreate
`db`, then migrate as usual.

## Not done yet

- Scheduled backups. To make a manual backup on the server, run
  `docker compose -f deploy/compose.yaml --env-file deploy/.env exec -T db pg_dump -U criteria_admin criteria | gzip > criteria-$(date +%F).sql.gz`
- Partitioning `events` by `captured_at`, retention, and moving large payloads
  to object storage: see the open issues in docs/storage-design.md.
