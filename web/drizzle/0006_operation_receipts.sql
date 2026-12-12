CREATE TABLE "operations" (
	"network" text NOT NULL,
	"hash" text NOT NULL,
	"project" text NOT NULL,
	"kind" text NOT NULL,
	"state" text DEFAULT 'prepared' NOT NULL,
	"effect" jsonb,
	"signed_tx" text,
	"submitted_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"applied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operations_network_hash_pk" PRIMARY KEY("network","hash")
);
--> statement-breakpoint
CREATE INDEX "operations_pending" ON "operations" USING btree ("network","state","submitted_at");