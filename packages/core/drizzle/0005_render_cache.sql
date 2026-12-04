ALTER TABLE "render" ADD COLUMN "spec_hash" text;--> statement-breakpoint
CREATE INDEX "render_cache_idx" ON "render" USING btree ("spec_hash","kind","preset_version");
