# deploy

Postgres for thought's traces, and how it reaches the server. The schema and
why it looks like this: [docs/storage-design.md](../docs/storage-design.md).

- `compose.yaml`: `db` (Postgres 18, bound to `127.0.0.1` only), `api` (the
  ingest API from `server/`, connected as `thought_writer`) and `migrate` (the
  same image running `npm run db:migrate`, then exiting).
- `initdb/10-roles.sh`: runs once, when the volume is created. Makes the login
  roles `thought_writer` (append only: what the ingest service connects as) and
  `thought_reader` (read only), with the passwords from `.env`.
- `smoke.sh`: checks a migrated database (tables, default workspace, lz4, the
  writer appends but can't update or delete). CI runs it.
- `.env.example`: the passwords and port. The real `.env` is never committed.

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
cd server && DATABASE_URL="postgres://thought_writer:$THOUGHT_WRITER_PASSWORD@127.0.0.1:${THOUGHT_DB_PORT:-5432}/thought" \
  INGEST_TOKEN="$THOUGHT_INGEST_TOKEN" npm run test:e2e
```

Start over (deletes the data): `docker compose -f deploy/compose.yaml down -v`.

## Deploy

`.github/workflows/deploy.yml` runs after CI passes on `main` (or by hand,
from the Actions tab). It copies `server/` and `deploy/` to the server with
rsync over SSH, then runs `up -d --wait db`, `run --rm --build migrate` and
`up -d --wait api` there. The server needs no access to GitHub.

### Set up the server once

On the VPS (Ubuntu/Debian):

1. Install Docker Engine with the compose plugin
   (https://docs.docker.com/engine/install/).
2. A user for deploys, allowed to use Docker, and the folder it deploys to:

   ```sh
   sudo adduser --disabled-password --gecos "" deploy
   sudo usermod -aG docker deploy
   sudo install -d -o deploy -g deploy /opt/thought/deploy
   ```

3. The passwords, before the first deploy (the workflow never touches this
   file):

   ```sh
   sudo -u deploy sh -c 'umask 077; cat > /opt/thought/deploy/.env' <<EOF
   THOUGHT_ADMIN_PASSWORD=$(openssl rand -hex 24)
   THOUGHT_WRITER_PASSWORD=$(openssl rand -hex 24)
   THOUGHT_READER_PASSWORD=$(openssl rand -hex 24)
   THOUGHT_INGEST_TOKEN=$(openssl rand -hex 32)
   THOUGHT_DB_PORT=5432
   THOUGHT_API_BIND=127.0.0.1
   THOUGHT_API_PORT=3000
   EOF
   ```

4. A key pair only for this workflow. On your machine:

   ```sh
   ssh-keygen -t ed25519 -N "" -C thought-deploy -f thought-deploy
   ssh-copy-id -i thought-deploy.pub deploy@<server>
   ssh-keyscan <server>                # the known_hosts line(s) for step 5
   ```

5. In GitHub, Settings → Environments → `production`:

   | Kind | Name | Value |
   |---|---|---|
   | secret | `DEPLOY_SSH_KEY` | contents of `thought-deploy` (the private key) |
   | secret | `DEPLOY_KNOWN_HOSTS` | the `ssh-keyscan` output |
   | variable | `DEPLOY_HOST` | the server's host or IP |
   | variable | `DEPLOY_USER` | `deploy` |
   | variable | `DEPLOY_PATH` | `/opt/thought` (the default) |

   Then delete the local private key. Until `DEPLOY_HOST` is set, the workflow
   skips.

6. Run **Deploy** from the Actions tab and check it on the server:

   ```sh
   cd /opt/thought && docker compose -f deploy/compose.yaml --env-file deploy/.env ps
   ```

### Reaching the database

Postgres listens on the server's `127.0.0.1` only. From a laptop, a tunnel:

```sh
ssh -N -L 5432:127.0.0.1:5432 deploy@<server>
psql "postgres://thought_reader:<password>@127.0.0.1:5432/thought"
```

thought's hooks don't connect to Postgres: they send events to the API, and
the database stays private.

### Reaching the API

`THOUGHT_API_BIND` decides who reaches it: `127.0.0.1` (the default) keeps it
on the server; `0.0.0.0` opens `THOUGHT_API_PORT` to the network. There's no
TLS yet, so open it only on a test server with test data: prompts, file
contents and secrets would travel in the clear. Rocky/RHEL with firewalld also
needs `firewall-cmd --permanent --add-port=3000/tcp && firewall-cmd --reload`.

## Thought workspace

The API serves the workspace at `/ui`. The optional proxy in `deploy/criteria`
serves the same page at `http://127.0.0.1:4183/criteria/`. It forwards the
viewer routes and scopes the cookie to `/criteria/`. Sign in once at each
address. Both use the same master password. The viewer is off until configured.

Each workspace link starts with `/ui` or `/criteria`. Open a link directly or
use the browser's Back and Forward controls. A refresh keeps the current page.

| Section | Path after the workspace prefix |
|---|---|
| Features | `/features`, `/features/launched` |
| Feature details | `/features/:code` and its `/attempts`, `/insights`, `/replays`, `/contributors` and `/contributors/traces` pages |
| Traces | `/traces`, `/traces/:id`, `/traces/:id/turns`, `/traces/:id/events` |
| Repository insights | `/insights`, `/insights/attempts`, `/insights/replays` with the repository in the `repo` query parameter |
| Board and comparison | `/board`, `/compare`, `/compare/:left/:right` |

Circle size shows the number of traces. Hover over a circle or focus it with
the keyboard to highlight the corresponding feature in the list. Select a
count to open the trace links. Traces refresh every three seconds.
On Replays, drag the slider to pause and inspect both recordings.

The server requests public GitHub photos for repository owners from
`avatars.githubusercontent.com`. Only the account name and image size go
in the request. Photos identify repository owners. Developer names come
from the recorded machine accounts.

Search with Cmd+K or Ctrl+K. Search includes features, the 200 most recent
sessions and identifiers of older sessions linked to attempts.

**How to record attempt metrics**

1. Use a repository with a Git remote and [Thought hooks](../README.md).
   Start a live agent session on a feature branch. The default branch and
   detached HEAD do not create attempts. Use a private connection for traces.
2. Let the hooks send the records. Run `thought flush` to send pending events.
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
cd /opt/thought
PASSWORD=$(openssl rand -base64 33 | tr -d '/+=' | cut -c1-32)
HASH=$(printf %s "$PASSWORD" | docker compose -f deploy/compose.yaml --env-file deploy/.env \
  run --rm -T --no-deps --entrypoint node api dist/viewer/hash-password.js)
printf 'THOUGHT_UI_PASSWORD_HASH=%s\nTHOUGHT_UI_SESSION_SECRET=%s\n' "$HASH" "$(openssl rand -hex 32)" >> deploy/.env
docker compose -f deploy/compose.yaml --env-file deploy/.env up -d --wait api
echo "$PASSWORD"   # save it now
```

- A new password: replace both lines in `.env` the same way and restart
  `api`. A new `THOUGHT_UI_SESSION_SECRET` signs everyone out.
- Sign-in sets an `HttpOnly`, `SameSite=Strict` cookie for 12 hours by default.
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
THOUGHT_ANTHROPIC_API_KEY=…   # LLM calls (Claude)
THOUGHT_VOYAGE_API_KEY=…      # embeddings
THOUGHT_GITHUB_TOKEN=…        # read pull requests of the analysed repos
```

`THOUGHT_ADVISE_MIN_SIMILARITY` (default 0.35) sets how similar a prompt
must be to recorded attempts before advice is added.

Voyage accounts without a payment method are limited to a few requests a
minute: advise answers `""` (logged as `error`) past it. Add a payment method
in dash.voyageai.com (the free tokens still apply).

The GitHub token only needs read access to pull requests (a fine-grained
token with "Pull requests: read" on the analysed repos). Public repositories
can be synced without one, at GitHub's anonymous rate limit (60 requests an
hour: one per page of pull requests and one per changed pull request). Then
sync a repo:

```sh
curl -s -X POST http://127.0.0.1:3000/v1/analysis/sync \
  -H "Authorization: Bearer $THOUGHT_INGEST_TOKEN" -H 'Content-Type: application/json' \
  -d '{"repo":"owner/name"}'
```

The database image is `pgvector/pgvector:pg18` (Postgres 18 with pgvector).
On a server that ran `postgres:18`, the data volume works as is: pull, recreate
`db`, then migrate as usual.

## Not done yet

- Backups. Until then, on the server:
  `docker compose -f deploy/compose.yaml --env-file deploy/.env exec -T db pg_dump -U thought_admin thought | gzip > thought-$(date +%F).sql.gz`
- Partitioning `events` by `captured_at`, retention, and moving large payloads
  to object storage: see the open issues in docs/storage-design.md.
