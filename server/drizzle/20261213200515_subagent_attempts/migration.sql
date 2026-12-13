ALTER TABLE "attempt_sessions" ADD COLUMN "subagent_id" text DEFAULT '';--> statement-breakpoint
ALTER TABLE "session_refs" ADD COLUMN "subagent_id" text;--> statement-breakpoint
ALTER TABLE "attempt_sessions" DROP CONSTRAINT "attempt_sessions_pkey";--> statement-breakpoint
ALTER TABLE "attempt_sessions" ADD PRIMARY KEY ("attempt_id","session_id","subagent_id");