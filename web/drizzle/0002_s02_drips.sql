CREATE TABLE "drips" (
	"id" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"key_hash" text NOT NULL,
	"address" text NOT NULL,
	"tx_hash" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "drips_by_key" ON "drips" USING btree ("network","key_hash","sent_at");