CREATE TABLE "attempt_sessions" (
	"attempt_id" uuid,
	"session_id" uuid,
	CONSTRAINT "attempt_sessions_pkey" PRIMARY KEY("attempt_id","session_id")
);
--> statement-breakpoint
CREATE TABLE "attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"repo" text NOT NULL,
	"branch" text NOT NULL,
	"feature_id" uuid,
	"outcome" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb DEFAULT '{}' NOT NULL,
	CONSTRAINT "attempts_repo_branch_unique" UNIQUE("repo","branch")
);
--> statement-breakpoint
CREATE TABLE "embeddings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"model" text NOT NULL,
	"text" text NOT NULL,
	"embedding" vector(1024) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "embeddings_subject_type_subject_id_model_unique" UNIQUE("subject_type","subject_id","model")
);
--> statement-breakpoint
CREATE TABLE "features" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"repo" text NOT NULL,
	"pr_number" integer NOT NULL,
	"title" text NOT NULL,
	"state" text NOT NULL,
	"head_branch" text NOT NULL,
	"merged_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb DEFAULT '{}' NOT NULL,
	CONSTRAINT "features_repo_pr_number_unique" UNIQUE("repo","pr_number")
);
--> statement-breakpoint
CREATE INDEX "attempts_feature" ON "attempts" ("feature_id");--> statement-breakpoint
CREATE INDEX "embeddings_cosine" ON "embeddings" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
ALTER TABLE "attempt_sessions" ADD CONSTRAINT "attempt_sessions_attempt_id_attempts_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "attempt_sessions" ADD CONSTRAINT "attempt_sessions_session_id_sessions_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id");--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id");--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_feature_id_features_id_fkey" FOREIGN KEY ("feature_id") REFERENCES "features"("id");--> statement-breakpoint
ALTER TABLE "features" ADD CONSTRAINT "features_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id");