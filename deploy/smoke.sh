#!/bin/sh
# Checks a migrated database: tables, the default workspace, and that the writer
# can append (idempotently) but not update or delete. Leaves no rows behind.
#   ADMIN_URL=postgres://thought_admin:…@host/thought WRITER_URL=postgres://thought_writer:…@host/thought sh deploy/smoke.sh
# Locally, inside the db container (it has psql):
#   docker compose -f deploy/compose.yaml --env-file deploy/.env exec -T \
#     -e ADMIN_URL=… -e WRITER_URL=… db sh -s < deploy/smoke.sh
set -eu
: "${ADMIN_URL:?}" "${WRITER_URL:?}"
q() { psql "$1" -v ON_ERROR_STOP=1 -qtAX -c "$2"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

inst=11111111-1111-4111-8111-111111111111
sess=22222222-2222-4222-8222-222222222222
cleanup() {
  q "$ADMIN_URL" "delete from events where installation_id='$inst'; delete from sessions where id='$sess'; delete from installations where id='$inst';" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

tables=$(q "$ADMIN_URL" "select string_agg(tablename, ',' order by tablename) from pg_tables where schemaname='public'")
[ "$tables" = "channel_sessions,channels,events,installations,sessions,workspaces" ] || fail "tables: $tables"
echo "ok   tables: $tables"

[ "$(q "$ADMIN_URL" "select name from workspaces where id='00000000-0000-0000-0000-000000000000'")" = default ] || fail "no default workspace"
echo "ok   default workspace"

[ "$(q "$ADMIN_URL" "select attcompression from pg_attribute where attrelid='events'::regclass and attname='data'")" = l ] || fail "events.data is not lz4"
echo "ok   events.data compressed with lz4"

q "$WRITER_URL" "insert into installations (id, workspace_id, data) values ('$inst', '00000000-0000-0000-0000-000000000000', '{\"host\":\"smoke\"}')"
q "$WRITER_URL" "insert into sessions (id, installation_id, agent, external_id, started_at) values ('$sess', '$inst', 'claude', 'smoke-session', now())"
for i in 1 2; do
  q "$WRITER_URL" "insert into events (installation_id, seq, session_id, source, type, version, captured_at, data)
                   values ('$inst', 1, '$sess', 'claude.hook', 'SessionStart', 1, now(), '{\"source\":\"startup\"}')
                   on conflict do nothing"
done
[ "$(q "$WRITER_URL" "select count(*) from events where installation_id='$inst'")" = 1 ] || fail "retry duplicated the event"
echo "ok   writer appends; a retry with the same (installation_id, seq) is a no-op"

q "$WRITER_URL" "delete from events where installation_id='$inst'" 2>/dev/null && fail "writer could delete"
q "$WRITER_URL" "update events set type='x' where installation_id='$inst'" 2>/dev/null && fail "writer could update"
echo "ok   writer can't update or delete"

q "$WRITER_URL" "insert into workspaces (id, name) values (gen_random_uuid(), 'x')" 2>/dev/null && fail "writer could create a workspace"
echo "ok   writer can't create workspaces"

[ "$(q "$ADMIN_URL" "select count(*) from drizzle.__drizzle_migrations")" -ge 2 ] || fail "migrations not recorded"
echo "ok   migrations recorded"
echo "smoke test passed"
