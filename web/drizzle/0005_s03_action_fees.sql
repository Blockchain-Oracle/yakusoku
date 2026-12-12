CREATE TABLE "action_fees" (
	"network" text NOT NULL,
	"key" text NOT NULL,
	"fee" bigint NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_fees_network_key_pk" PRIMARY KEY("network","key")
);
