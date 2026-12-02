CREATE TABLE "model_usage" (
	"scope" text NOT NULL,
	"month" date NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "model_usage_pk" PRIMARY KEY("scope","month","kind"),
	CONSTRAINT "model_usage_kind_valid" CHECK ("model_usage"."kind" in ('uploads', 'download_bytes'))
);
--> statement-breakpoint
CREATE TABLE "user_model" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"name" varchar(80) NOT NULL,
	"format" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"storage_key" text NOT NULL,
	"status" text NOT NULL,
	"upload_expires_at" timestamp (3) with time zone,
	"download_ticket" text,
	"download_ticket_expires_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_model_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "user_model_id_sha256" CHECK ("user_model"."id" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "user_model_format_valid" CHECK ("user_model"."format" in ('vrm', 'glb')),
	CONSTRAINT "user_model_status_valid" CHECK ("user_model"."status" in ('pending', 'ready')),
	CONSTRAINT "user_model_size_positive" CHECK ("user_model"."size_bytes" > 0),
	CONSTRAINT "user_model_name_not_blank" CHECK (char_length(btrim("user_model"."name")) > 0)
);
--> statement-breakpoint
ALTER TABLE "user_model" ADD CONSTRAINT "user_model_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_model_status_expiry_idx" ON "user_model" USING btree ("status","upload_expires_at");