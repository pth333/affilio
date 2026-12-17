ALTER TABLE "publication" ADD COLUMN "upload_session_id" text;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "finish_retry_at" timestamp with time zone;