ALTER TABLE "channel" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "channel" ADD COLUMN "series" text;--> statement-breakpoint
ALTER TABLE "channel" ADD COLUMN "tone" text;--> statement-breakpoint
ALTER TABLE "channel" ADD COLUMN "followers" integer;--> statement-breakpoint
ALTER TABLE "channel" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "video" ADD COLUMN "channel_id" text;--> statement-breakpoint
ALTER TABLE "video" ADD CONSTRAINT "video_channel_id_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channel"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "publication_ws_channel_posted_idx" ON "publication" USING btree ("workspace_id","channel_id","posted_at");--> statement-breakpoint
CREATE INDEX "video_ws_channel_status_idx" ON "video" USING btree ("workspace_id","channel_id","status");
