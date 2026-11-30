CREATE TABLE "ai_usage" (
	"scope" text NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_usage_pk" PRIMARY KEY("scope","day","kind"),
	CONSTRAINT "ai_usage_kind_valid" CHECK ("ai_usage"."kind" in ('chat', 'pose'))
);
