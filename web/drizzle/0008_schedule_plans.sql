CREATE TABLE "schedule_plans" (
	"network" text NOT NULL,
	"project" text NOT NULL,
	"schedule" text NOT NULL,
	"recipient" text NOT NULL,
	"cadence" text NOT NULL,
	"mode" text NOT NULL,
	"revision" text NOT NULL,
	"next_at" timestamp with time zone NOT NULL,
	"state" text NOT NULL,
	"hash" text,
	"last_at" timestamp with time zone,
	"problem" text,
	CONSTRAINT "schedule_plans_network_project_schedule_pk" PRIMARY KEY("network","project","schedule")
);
--> statement-breakpoint
CREATE INDEX "schedule_plan_due" ON "schedule_plans" USING btree ("state","next_at");