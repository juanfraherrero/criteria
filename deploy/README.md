# deploy

Postgres for thought's traces, and how it reaches the server. The schema and
why it looks like this: [docs/storage-design.md](../docs/storage-design.md).

- `compose.yaml`: `db` (Postgres 18, bound to `127.0.0.1` only) and `migrate`
  (the `server/` image running `npm run db:migrate`, then exiting).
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
```

Connect as the writer, e.g. for the server's e2e test:

```sh
. deploy/.env
cd server && DATABASE_URL="postgres://thought_writer:$THOUGHT_WRITER_PASSWORD@127.0.0.1:${THOUGHT_DB_PORT:-5432}/thought" npm run test:e2e
```

Start over (deletes the data): `docker compose -f deploy/compose.yaml down -v`.

## Deploy

`.github/workflows/deploy.yml` runs after CI passes on `main` (or by hand,
from the Actions tab). It copies `server/` and `deploy/` to the server with
rsync over SSH, then runs `up -d --wait db` and `run --rm --build migrate`
there. The server needs no access to GitHub.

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
   THOUGHT_DB_PORT=5432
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

thought's hooks won't connect to Postgres directly: an ingest endpoint in
`server/` will (next PR), and the database stays private.

## Not done yet

- Backups. Until then, on the server:
  `docker compose -f deploy/compose.yaml --env-file deploy/.env exec -T db pg_dump -U thought_admin thought | gzip > thought-$(date +%F).sql.gz`
- Partitioning `events` by `captured_at`, retention, and moving large payloads
  to object storage: see the open issues in docs/storage-design.md.
