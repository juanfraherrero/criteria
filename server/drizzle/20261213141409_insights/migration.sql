CREATE TABLE "attempt_analyses" (
	"attempt_id" uuid,
	"prompt_version" text,
	"model" text NOT NULL,
	"category" text NOT NULL,
	"output" jsonb NOT NULL,
	"usage" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attempt_analyses_pkey" PRIMARY KEY("attempt_id","prompt_version")
);
--> statement-breakpoint
CREATE TABLE "insights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"repo" text NOT NULL,
	"category" text NOT NULL,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"applies_when" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"savings" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "insights_repo_category" ON "insights" ("repo","category","active");--> statement-breakpoint
ALTER TABLE "attempt_analyses" ADD CONSTRAINT "attempt_analyses_attempt_id_attempts_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "insights" ADD CONSTRAINT "insights_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id");