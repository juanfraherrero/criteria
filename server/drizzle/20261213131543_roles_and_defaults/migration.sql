-- What drizzle-kit doesn't generate: compression, roles, grants, and the
-- default workspace. Runs as the database owner (thought_admin).

-- Payloads are JSON text: lz4 compresses them faster than the default pglz.
ALTER TABLE "events" ALTER COLUMN "data" SET COMPRESSION lz4;
--> statement-breakpoint

-- Two roles. Deploy creates them with a password (deploy/initdb); anywhere else
-- (CI, a fresh database) they're created here without login.
--   thought_writer: what the ingest service connects as. Appends, never changes
--                   or deletes: the log is append-only.
--   thought_reader: read-only, for analysis.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'thought_writer') THEN
    CREATE ROLE thought_writer NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'thought_reader') THEN
    CREATE ROLE thought_reader NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO thought_writer, thought_reader;
--> statement-breakpoint
GRANT SELECT, INSERT ON installations, sessions, events, channels, channel_sessions TO thought_writer;
--> statement-breakpoint
GRANT SELECT ON workspaces TO thought_writer;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA public TO thought_reader;
--> statement-breakpoint
-- Tables later migrations create are readable too; the writer gets each grant
-- explicitly, in the migration that needs it.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO thought_reader;
--> statement-breakpoint

-- The POC's only workspace. thought uses this ID until workspaces are real.
INSERT INTO workspaces (id, name) VALUES ('00000000-0000-0000-0000-000000000000', 'default')
ON CONFLICT (id) DO NOTHING;
