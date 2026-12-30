CREATE SEQUENCE "public"."notes_rev_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "note_deliveries" (
	"note_id" uuid,
	"installation_id" uuid,
	"session_external" text,
	"delivered_at" timestamp with time zone NOT NULL,
	CONSTRAINT "note_deliveries_pkey" PRIMARY KEY("note_id","installation_id","session_external")
);
--> statement-breakpoint
CREATE TABLE "note_votes" (
	"note_id" uuid,
	"voter" text,
	"vote" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "note_votes_pkey" PRIMARY KEY("note_id","voter")
);
--> statement-breakpoint
CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" uuid NOT NULL,
	"repo" text NOT NULL,
	"client_id" text NOT NULL UNIQUE,
	"swarm" text,
	"installation_id" uuid NOT NULL,
	"session_external" text NOT NULL,
	"agent" text NOT NULL,
	"author_id" uuid,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"normalized" text NOT NULL,
	"files" text[] DEFAULT '{}'::text[] NOT NULL,
	"commit" text,
	"branch" text,
	"scope" text NOT NULL,
	"confirmations" integer DEFAULT 0 NOT NULL,
	"refutations" integer DEFAULT 0 NOT NULL,
	"rediscoveries" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"rev" bigint DEFAULT nextval('notes_rev_seq') NOT NULL
);
--> statement-breakpoint
CREATE INDEX "note_deliveries_session" ON "note_deliveries" ("note_id","session_external");--> statement-breakpoint
CREATE INDEX "notes_repo_rev" ON "notes" ("repo","rev");--> statement-breakpoint
CREATE INDEX "notes_repo_normalized" ON "notes" ("repo","normalized");--> statement-breakpoint
CREATE INDEX "notes_repo_session" ON "notes" ("repo","session_external");--> statement-breakpoint
ALTER TABLE "note_deliveries" ADD CONSTRAINT "note_deliveries_note_id_notes_id_fkey" FOREIGN KEY ("note_id") REFERENCES "notes"("id");--> statement-breakpoint
ALTER TABLE "note_votes" ADD CONSTRAINT "note_votes_note_id_notes_id_fkey" FOREIGN KEY ("note_id") REFERENCES "notes"("id");--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_author_id_users_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id");