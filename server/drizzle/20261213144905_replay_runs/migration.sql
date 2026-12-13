CREATE TABLE "replay_runs" (
	"repo" text,
	"experiment" text,
	"task" text,
	"side" text,
	"run" integer,
	"model" text NOT NULL,
	"prompt" text NOT NULL,
	"session_id" text,
	"cost_usd" double precision,
	"turns" integer,
	"duration_s" double precision,
	"check_passed" boolean NOT NULL,
	"patch_lines" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "replay_runs_pkey" PRIMARY KEY("repo","experiment","task","side","run")
);
