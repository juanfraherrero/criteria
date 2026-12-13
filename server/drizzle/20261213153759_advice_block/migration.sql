ALTER TABLE "advice_log" ADD COLUMN "block" text;--> statement-breakpoint
ALTER TABLE "advice_log" ADD COLUMN "node_id" text;--> statement-breakpoint
ALTER TABLE "advice_log" ADD COLUMN "fit" text;--> statement-breakpoint
ALTER TABLE "advice_log" ADD COLUMN "kinds" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "advice_log" ADD COLUMN "mode" text;--> statement-breakpoint
ALTER TABLE "advice_log" ADD COLUMN "intent" text;--> statement-breakpoint
CREATE INDEX "advice_log_session" ON "advice_log" ("session_id");