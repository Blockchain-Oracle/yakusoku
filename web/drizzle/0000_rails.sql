CREATE TABLE "blocks" (
	"network" text NOT NULL,
	"hash" text NOT NULL,
	"height" bigint NOT NULL,
	"slot" bigint NOT NULL,
	"time" bigint NOT NULL,
	"previous_hash" text,
	"tx_count" integer NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blocks_network_hash_pk" PRIMARY KEY("network","hash")
);
--> statement-breakpoint
CREATE TABLE "chain_cursor" (
	"network" text PRIMARY KEY NOT NULL,
	"hash" text NOT NULL,
	"height" bigint NOT NULL,
	"slot" bigint NOT NULL,
	"time" bigint NOT NULL,
	"chain_tip" bigint,
	"status" text DEFAULT 'starting' NOT NULL,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"key" text,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"locked_until" timestamp with time zone,
	"locked_by" text,
	"last_error" text,
	"done_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "blocks_network_height" ON "blocks" USING btree ("network","height");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_key" ON "jobs" USING btree ("key");--> statement-breakpoint
CREATE INDEX "jobs_due" ON "jobs" USING btree ("run_at");