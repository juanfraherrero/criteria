#!/bin/sh
# Checks a migrated database: tables, and that the writer
# can append (idempotently) but not update or delete. Leaves no rows behind.
#   ADMIN_URL=postgres://criteria_admin:…@host/criteria WRITER_URL=postgres://criteria_writer:…@host/criteria sh deploy/smoke.sh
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
  q "$ADMIN_URL" "delete from events where installation_id='$inst'; delete from sessions where id='$sess'; delete from installations where id='$inst'; delete from embeddings where subject_type='smoke'; delete from organizations where slug in ('smoke-test', 'smoke-installs');" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

tables=$(q "$ADMIN_URL" "select string_agg(tablename, ',' order by tablename) from pg_tables where schemaname='public'")
[ "$tables" = "advice_log,api_tokens,attempt_analyses,attempt_sessions,attempts,category_models,channel_sessions,channels,device_codes,embeddings,events,features,group_members,groups,insights,installations,memberships,note_deliveries,note_votes,notes,organizations,replay_runs,repositories,session_refs,sessions,users" ] || fail "tables: $tables"
echo "ok   tables: $tables"

# The seeded 'default' survives only where it holds data (servers that
# recorded before organizations); a fresh database has no organization.
[ "$(q "$ADMIN_URL" "select count(*) from organizations o where id='00000000-0000-0000-0000-000000000000' and not exists (select 1 from installations i where i.organization_id = o.id)")" = 0 ] || fail "an empty seeded default organization"
echo "ok   no empty seeded organization"

[ "$(q "$ADMIN_URL" "select has_table_privilege('criteria_reader', 'events', 'SELECT')
                       and not has_table_privilege('criteria_reader', 'events', 'INSERT,UPDATE,DELETE')")" = t ] || fail "reader grants"
echo "ok   reader can read events but cannot write them"

[ "$(q "$ADMIN_URL" "select attcompression from pg_attribute where attrelid='events'::regclass and attname='data'")" = l ] || fail "events.data is not lz4"
echo "ok   events.data compressed with lz4"

sorg=55555555-5555-4555-8555-555555555555
q "$ADMIN_URL" "insert into organizations (id, name, slug) values ('$sorg', 'smoke', 'smoke-installs') on conflict do nothing"
q "$WRITER_URL" "insert into installations (id, organization_id, data) values ('$inst', '$sorg', '{\"host\":\"smoke\"}')"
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

# Organizations, people and tokens change (a token is revoked, a member
# leaves): the writer manages them.
org=44444444-4444-4444-8444-444444444444
q "$WRITER_URL" "insert into organizations (id, name, slug) values ('$org', 'smoke', 'smoke-test')"
q "$WRITER_URL" "update organizations set github_owners='{smoke}' where id='$org'"
q "$WRITER_URL" "delete from organizations where id='$org'"
echo "ok   writer manages organizations"

# Live notes: the writer inserts notes and bumps their counters (each change
# takes a new rev); votes are append-only.
nid=22222222-2222-4222-8222-222222222222
q "$WRITER_URL" "insert into notes (id, organization_id, repo, client_id, installation_id, session_external, agent, kind, text, normalized, scope, expires_at)
                 values ('$nid', '$sorg', 'smoke/notes', 'smoke-note-1', '$inst', 'smoke-session', 'claude', 'pitfall', 'x', 'x', 'swarm', now() + interval '1 day')"
rev=$(q "$WRITER_URL" "select rev from notes where id='$nid'")
q "$WRITER_URL" "insert into note_votes (note_id, voter, vote) values ('$nid', 'smoke', 'confirm')"
q "$WRITER_URL" "update notes set confirmations = confirmations + 1, rev = nextval('notes_rev_seq') where id='$nid'"
[ "$(q "$WRITER_URL" "select rev > $rev from notes where id='$nid'")" = t ] || fail "note rev did not move"
q "$WRITER_URL" "delete from note_votes where note_id='$nid'" 2>/dev/null && fail "writer could delete a vote"
echo "ok   writer stores notes, bumps their rev, and can't delete votes"

[ "$(q "$ADMIN_URL" "select extname from pg_extension where extname='vector'")" = vector ] || fail "pgvector not installed"
echo "ok   pgvector installed"

# Derived tables: the writer may insert, update and delete, and search by cosine.
emb=33333333-3333-4333-8333-333333333333
v() { q "$ADMIN_URL" "select '[' || string_agg(case when i = $1 then '1' else '0' end, ',') || ']' from generate_series(1, 1024) i"; }
q "$WRITER_URL" "insert into embeddings (subject_type, subject_id, model, text, embedding) values
  ('smoke', '$emb', 'a', 'a', '$(v 1)'), ('smoke', '$emb', 'b', 'b', '$(v 2)')"
q "$WRITER_URL" "update embeddings set text='a2' where subject_type='smoke' and model='a'"
[ "$(q "$WRITER_URL" "select model from embeddings where subject_type='smoke' order by embedding <=> '$(v 2)' limit 1")" = b ] || fail "cosine search"
q "$WRITER_URL" "delete from embeddings where subject_type='smoke'"
[ "$(q "$WRITER_URL" "select count(*) from embeddings where subject_type='smoke'")" = 0 ] || fail "writer could not delete derived rows"
echo "ok   writer updates and deletes derived tables; cosine search works"

[ "$(q "$ADMIN_URL" "select count(*) from drizzle.__drizzle_migrations")" -ge 2 ] || fail "migrations not recorded"
echo "ok   migrations recorded"
echo "smoke test passed"
