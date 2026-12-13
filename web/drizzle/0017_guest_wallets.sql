CREATE TABLE "guest_wallets" (
	"id" text PRIMARY KEY NOT NULL,
	"key_hash" text NOT NULL,
	"address" text NOT NULL,
	"sealed" text NOT NULL,
	"ip_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"funded_tx" text,
	CONSTRAINT "guest_wallets_key_hash_unique" UNIQUE("key_hash")
);
