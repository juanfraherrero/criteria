CREATE TABLE "session_refs" (
	"installation_id" uuid,
	"seq" bigint,
	"session_id" uuid NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"repo" text,
	"branch" text,
	"commit" text,
	CONSTRAINT "session_refs_pkey" PRIMARY KEY("installation_id","seq")
);
--> statement-breakpoint
CREATE INDEX "session_refs_repo_branch" ON "session_refs" ("repo","branch");--> statement-breakpoint
CREATE INDEX "session_refs_session" ON "session_refs" ("session_id");--> statement-breakpoint
ALTER TABLE "session_refs" ADD CONSTRAINT "session_refs_session_id_sessions_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id");--> statement-breakpoint
ALTER TABLE "session_refs" ADD CONSTRAINT "session_refs_event_fkey" FOREIGN KEY ("installation_id","seq") REFERENCES "events"("installation_id","seq");