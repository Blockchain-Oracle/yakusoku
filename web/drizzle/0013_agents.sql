CREATE TABLE "agent_clients" (
	"id" text PRIMARY KEY NOT NULL,
	"agent" text NOT NULL,
	"label" text NOT NULL,
	"scope" text NOT NULL,
	"card" text,
	"approved_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_use" timestamp with time zone,
	"expires" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"client_id" text NOT NULL,
	"redirect" text NOT NULL,
	"challenge" text NOT NULL,
	"code_hash" text,
	"token_hash" text,
	CONSTRAINT "agent_clients_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "agent_clients_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "agent_events" (
	"id" text PRIMARY KEY NOT NULL,
	"client" text NOT NULL,
	"agent" text NOT NULL,
	"operation" text NOT NULL,
	"input" jsonb NOT NULL,
	"request" text,
	"state" text NOT NULL,
	"detail" text NOT NULL,
	"tx_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_agents" (
	"id" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"address" text NOT NULL,
	"key_hash" text NOT NULL,
	"sealed" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "agent_clients" ADD CONSTRAINT "agent_clients_agent_project_agents_id_fk" FOREIGN KEY ("agent") REFERENCES "public"."project_agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_events" ADD CONSTRAINT "agent_events_client_agent_clients_id_fk" FOREIGN KEY ("client") REFERENCES "public"."agent_clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_events" ADD CONSTRAINT "agent_events_agent_project_agents_id_fk" FOREIGN KEY ("agent") REFERENCES "public"."project_agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_request" ON "agent_events" USING btree ("agent","request");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_identity" ON "project_agents" USING btree ("network","key_hash");