CREATE TABLE "api_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL UNIQUE,
	"prefix" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "device_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"device_code_hash" text NOT NULL UNIQUE,
	"user_code" text NOT NULL UNIQUE,
	"client_name" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"user_id" uuid,
	"organization_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"organization_id" uuid,
	"user_id" uuid,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_pkey" PRIMARY KEY("organization_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "repositories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" uuid NOT NULL,
	"full_name" text NOT NULL UNIQUE,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"login" text NOT NULL UNIQUE,
	"name" text,
	"email" text,
	"github_id" bigint UNIQUE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disabled_at" timestamp with time zone,
	"data" jsonb DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" RENAME TO "organizations";--> statement-breakpoint
ALTER TABLE "attempts" RENAME COLUMN "workspace_id" TO "organization_id";--> statement-breakpoint
ALTER TABLE "channels" RENAME COLUMN "workspace_id" TO "organization_id";--> statement-breakpoint
ALTER TABLE "features" RENAME COLUMN "workspace_id" TO "organization_id";--> statement-breakpoint
ALTER TABLE "insights" RENAME COLUMN "workspace_id" TO "organization_id";--> statement-breakpoint
ALTER TABLE "installations" RENAME COLUMN "workspace_id" TO "organization_id";--> statement-breakpoint
ALTER TABLE "organizations" RENAME CONSTRAINT "workspaces_pkey" TO "organizations_pkey";--> statement-breakpoint
ALTER TABLE "attempts" RENAME CONSTRAINT "attempts_workspace_id_workspaces_id_fkey" TO "attempts_organization_id_organizations_id_fkey";--> statement-breakpoint
ALTER TABLE "channels" RENAME CONSTRAINT "channels_workspace_id_workspaces_id_fkey" TO "channels_organization_id_organizations_id_fkey";--> statement-breakpoint
ALTER TABLE "features" RENAME CONSTRAINT "features_workspace_id_workspaces_id_fkey" TO "features_organization_id_organizations_id_fkey";--> statement-breakpoint
ALTER TABLE "insights" RENAME CONSTRAINT "insights_workspace_id_workspaces_id_fkey" TO "insights_organization_id_organizations_id_fkey";--> statement-breakpoint
ALTER TABLE "installations" RENAME CONSTRAINT "installations_workspace_id_workspaces_id_fkey" TO "installations_organization_id_organizations_id_fkey";--> statement-breakpoint
ALTER TABLE "installations" ADD COLUMN "user_id" uuid;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "slug" text;--> statement-breakpoint
-- The organization that existed before organizations did ('default', the
-- all-zero id) keeps every row recorded so far.
UPDATE "organizations" SET "slug" = CASE WHEN "id" = '00000000-0000-0000-0000-000000000000' THEN 'default' ELSE "id"::text END;--> statement-breakpoint
ALTER TABLE "organizations" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "github_owners" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "data" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_slug_key" UNIQUE("slug");--> statement-breakpoint
CREATE INDEX "api_tokens_user" ON "api_tokens" ("user_id");--> statement-breakpoint
CREATE INDEX "memberships_user" ON "memberships" ("user_id");--> statement-breakpoint
CREATE INDEX "repositories_organization" ON "repositories" ("organization_id");--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "device_codes" ADD CONSTRAINT "device_codes_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "device_codes" ADD CONSTRAINT "device_codes_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "installations" ADD CONSTRAINT "installations_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "repositories" ADD CONSTRAINT "repositories_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
-- Every repository already recorded belongs to the default organization.
INSERT INTO "repositories" ("organization_id", "full_name", "source")
SELECT '00000000-0000-0000-0000-000000000000', repo, 'ingest' FROM (
  SELECT repo FROM session_refs WHERE repo IS NOT NULL
  UNION SELECT repo FROM attempts
  UNION SELECT repo FROM features
  UNION SELECT repo FROM replay_runs
) r
ON CONFLICT ("full_name") DO NOTHING;
