#!/bin/sh
# Runs once, when the Postgres volume is first created (docker-entrypoint-initdb.d),
# before any migration. Creates the login roles with their passwords; the first
# migration finds them and grants their permissions. To change a password later:
#   docker compose exec db psql -U thought_admin -d thought -c "ALTER ROLE thought_writer PASSWORD '…'"
set -eu
: "${THOUGHT_WRITER_PASSWORD:?set it in deploy/.env}"
: "${THOUGHT_READER_PASSWORD:?set it in deploy/.env}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v writer="$THOUGHT_WRITER_PASSWORD" -v reader="$THOUGHT_READER_PASSWORD" <<'SQL'
CREATE ROLE thought_writer LOGIN PASSWORD :'writer';
CREATE ROLE thought_reader LOGIN PASSWORD :'reader';
SQL
