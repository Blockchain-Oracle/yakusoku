CREATE TABLE "cards" (
	"id" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"project" text NOT NULL,
	"number" integer NOT NULL,
	"holder_address" text NOT NULL,
	"holder_key" text NOT NULL,
	"label" text NOT NULL,
	"ref" jsonb NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"state" text DEFAULT 'planned' NOT NULL,
	"issued_by" text NOT NULL,
	"revoked_by" text,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voters" (
	"network" text NOT NULL,
	"key_hash" text NOT NULL,
	"address" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "kind" text DEFAULT 'payment' NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "detail" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "cards_project" ON "cards" USING btree ("network","project");--> statement-breakpoint
CREATE UNIQUE INDEX "cards_number" ON "cards" USING btree ("network","project","number");--> statement-breakpoint
CREATE UNIQUE INDEX "voters_key" ON "voters" USING btree ("network","key_hash");