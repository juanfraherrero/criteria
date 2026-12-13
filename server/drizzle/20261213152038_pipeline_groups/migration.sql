CREATE TABLE "category_models" (
	"repo" text PRIMARY KEY,
	"model" jsonb NOT NULL,
	"labels" jsonb NOT NULL,
	"unsure_rate" double precision NOT NULL,
	"trained_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_members" (
	"group_id" text,
	"attempt_id" uuid,
	CONSTRAINT "group_members_pkey" PRIMARY KEY("group_id","attempt_id")
);
--> statement-breakpoint
CREATE TABLE "groups" (
	"id" text PRIMARY KEY,
	"repo" text NOT NULL,
	"category" text NOT NULL,
	"parent_id" text,
	"depth" integer NOT NULL,
	"centroid" vector(1024) NOT NULL,
	"members" integer NOT NULL,
	"name" text,
	"no_fit" jsonb DEFAULT '[]' NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "embeddings" DROP CONSTRAINT "embeddings_subject_type_subject_id_model_unique";--> statement-breakpoint
ALTER TABLE "embeddings" ADD COLUMN "kind" text DEFAULT 'attempt' NOT NULL;--> statement-breakpoint
ALTER TABLE "insights" ADD COLUMN "node_id" text;--> statement-breakpoint
ALTER TABLE "insights" ADD COLUMN "source" text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "insights" ADD COLUMN "deliver_kind" text;--> statement-breakpoint
ALTER TABLE "insights" ADD COLUMN "steps" jsonb;--> statement-breakpoint
ALTER TABLE "insights" ADD COLUMN "evidence_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "insights" ADD COLUMN "saving_usd" double precision;--> statement-breakpoint
ALTER TABLE "embeddings" ADD CONSTRAINT "embeddings_subject_type_subject_id_model_kind_unique" UNIQUE("subject_type","subject_id","model","kind");--> statement-breakpoint
CREATE INDEX "group_members_attempt" ON "group_members" ("attempt_id");--> statement-breakpoint
CREATE INDEX "groups_repo_category" ON "groups" ("repo","category");--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_group_id_groups_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_attempt_id_attempts_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_parent_id_groups_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "groups"("id") ON DELETE CASCADE;