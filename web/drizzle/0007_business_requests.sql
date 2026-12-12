CREATE TABLE "work_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"project" text NOT NULL,
	"kind" text NOT NULL,
	"owner" text NOT NULL,
	"parent" text,
	"subject" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"phase" text DEFAULT 'sent' NOT NULL,
	"payment" text,
	"payload" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"decision" text,
	"decided_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_files" (
	"id" text PRIMARY KEY NOT NULL,
	"encrypted" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "work_files" ADD CONSTRAINT "work_files_id_work_requests_id_fk" FOREIGN KEY ("id") REFERENCES "public"."work_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_by_project" ON "work_requests" USING btree ("network","project","kind");--> statement-breakpoint
CREATE INDEX "work_by_owner" ON "work_requests" USING btree ("network","owner");--> statement-breakpoint
CREATE UNIQUE INDEX "work_successor" ON "work_requests" USING btree ("parent");--> statement-breakpoint
CREATE UNIQUE INDEX "work_payment" ON "work_requests" USING btree ("payment");--> statement-breakpoint
CREATE UNIQUE INDEX "work_active_subject" ON "work_requests" USING btree ("network","project","kind","subject") WHERE phase <> 'declined';