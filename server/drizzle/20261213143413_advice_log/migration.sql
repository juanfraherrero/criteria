CREATE TABLE "advice_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"repo" text,
	"branch" text,
	"agent" text NOT NULL,
	"session_id" text NOT NULL,
	"prompt" text NOT NULL,
	"category" text,
	"similarity" double precision,
	"insight_ids" jsonb DEFAULT '[]' NOT NULL,
	"injected" boolean NOT NULL,
	"reason" text NOT NULL,
	"latency_ms" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "advice_log_repo" ON "advice_log" ("repo","created_at");