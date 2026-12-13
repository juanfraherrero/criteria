-- Rename the principals in place. PostgreSQL keeps their grants, default
-- privileges and SCRAM credentials. No aliases or duplicate roles remain.
ALTER ROLE thought_writer RENAME TO criteria_writer;
--> statement-breakpoint
ALTER ROLE thought_reader RENAME TO criteria_reader;
