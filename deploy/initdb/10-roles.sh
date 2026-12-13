#!/bin/sh
# The first grants refer to these exact role names. The criteria_roles DDL
# renames both principals after those grants. Keep credentials out of argv.
set -eu
: "${CRITERIA_WRITER_PASSWORD:?set it in deploy/.env}"
: "${CRITERIA_READER_PASSWORD:?set it in deploy/.env}"
psql -X -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv writer CRITERIA_WRITER_PASSWORD
\getenv reader CRITERIA_READER_PASSWORD
CREATE ROLE thought_writer LOGIN PASSWORD :'writer';
CREATE ROLE thought_reader LOGIN PASSWORD :'reader';
SQL
