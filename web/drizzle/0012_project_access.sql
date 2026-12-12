CREATE TABLE "project_access" (
	"id" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"project" text NOT NULL,
	"key_hash" text NOT NULL,
	"label" text NOT NULL,
	"role" text NOT NULL,
	"created_by" text NOT NULL,
	"invite" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"joined_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"delivery" text,
	CONSTRAINT "project_access_invite_unique" UNIQUE("invite")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "active_project_access" ON "project_access" USING btree ("network","project","key_hash") WHERE "project_access"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "access_by_wallet" ON "project_access" USING btree ("network","key_hash");