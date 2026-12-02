ALTER TABLE "user_model" DROP CONSTRAINT "user_model_status_valid";--> statement-breakpoint
ALTER TABLE "user_model" ADD COLUMN "complete_checks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_model" ADD CONSTRAINT "user_model_expiry_present" CHECK ("user_model"."status" = 'ready' or "user_model"."upload_expires_at" is not null);--> statement-breakpoint
ALTER TABLE "user_model" ADD CONSTRAINT "user_model_status_valid" CHECK ("user_model"."status" in ('pending', 'ready', 'deleted'));