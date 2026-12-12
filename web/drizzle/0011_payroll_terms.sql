CREATE TABLE "pay_agreements" (
	"id" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"project" text NOT NULL,
	"terms" jsonb NOT NULL,
	"author" text NOT NULL,
	"lead" text NOT NULL,
	"email" text,
	"invite" text,
	"stage" text DEFAULT 'invited' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"emailed_at" timestamp with time zone,
	"email_error" text,
	"payee" text,
	"address" text,
	"signed_name" text,
	"accepted_at" timestamp with time zone,
	"proof" jsonb,
	"change_id" text,
	"approved_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decision" text,
	"revision" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pay_agreements_invite_unique" UNIQUE("invite")
);
--> statement-breakpoint
CREATE TABLE "pay_cycles" (
	"agreement" text NOT NULL,
	"due" text NOT NULL,
	"payment" text NOT NULL,
	"rate" jsonb,
	CONSTRAINT "pay_cycles_agreement_due_pk" PRIMARY KEY("agreement","due")
);
--> statement-breakpoint
ALTER TABLE "pay_cycles" ADD CONSTRAINT "pay_cycles_agreement_pay_agreements_id_fk" FOREIGN KEY ("agreement") REFERENCES "public"."pay_agreements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_cycles" ADD CONSTRAINT "pay_cycles_payment_payments_id_fk" FOREIGN KEY ("payment") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pay_agreements_project" ON "pay_agreements" USING btree ("network","project");--> statement-breakpoint
CREATE INDEX "pay_agreements_payee" ON "pay_agreements" USING btree ("network","payee");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_current_wallet" ON "pay_agreements" USING btree ("network","project","payee") WHERE "pay_agreements"."stage" in ('accepted','pending','active');--> statement-breakpoint
CREATE INDEX "pay_cycles_payment" ON "pay_cycles" USING btree ("payment");