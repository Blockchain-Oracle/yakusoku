CREATE TABLE "signer_departures" (
	"id" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"project" text NOT NULL,
	"key_hash" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "practice_signers" (
	"owner" text PRIMARY KEY NOT NULL,
	"key_hash" text NOT NULL,
	"address" text NOT NULL,
	"sealed" text NOT NULL,
	CONSTRAINT "practice_signers_key_hash_unique" UNIQUE("key_hash")
);
