CREATE TABLE "channel_sessions" (
	"channel_id" uuid,
	"session_id" uuid,
	"source" text NOT NULL,
	"data" jsonb DEFAULT '{}' NOT NULL,
	CONSTRAINT "channel_sessions_pkey" PRIMARY KEY("channel_id","session_id")
);
--> statement-breakpoint
CREATE TABLE "channels" (
	"id" uuid PRIMARY KEY,
	"workspace_id" uuid NOT NULL,
	"name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"installation_id" uuid,
	"seq" bigint,
	"session_id" uuid NOT NULL,
	"subagent_id" text,
	"turn_id" text,
	"call_id" text,
	"source" text NOT NULL,
	"type" text NOT NULL,
	"version" integer NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "events_pkey" PRIMARY KEY("installation_id","seq")
);
--> statement-breakpoint
CREATE TABLE "installations" (
	"id" uuid PRIMARY KEY,
	"workspace_id" uuid NOT NULL,
	"write_token_hash" text UNIQUE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY,
	"installation_id" uuid NOT NULL,
	"agent" text NOT NULL,
	"external_id" text NOT NULL,
	"parent_session_id" uuid,
	"parent_call_id" text,
	"started_at" timestamp with time zone NOT NULL,
	"data" jsonb DEFAULT '{}' NOT NULL,
	CONSTRAINT "sessions_installation_id_agent_external_id_unique" UNIQUE("installation_id","agent","external_id")
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "events_session_captured" ON "events" ("session_id","captured_at");--> statement-breakpoint
ALTER TABLE "channel_sessions" ADD CONSTRAINT "channel_sessions_channel_id_channels_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id");--> statement-breakpoint
ALTER TABLE "channel_sessions" ADD CONSTRAINT "channel_sessions_session_id_sessions_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id");--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_installation_id_installations_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "installations"("id");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_session_id_sessions_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id");--> statement-breakpoint
ALTER TABLE "installations" ADD CONSTRAINT "installations_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_installation_id_installations_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "installations"("id");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_parent_session_id_sessions_id_fkey" FOREIGN KEY ("parent_session_id") REFERENCES "sessions"("id");