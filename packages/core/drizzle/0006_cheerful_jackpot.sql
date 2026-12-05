ALTER TABLE "render" ADD COLUMN IF NOT EXISTS "spec_hash" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "render_cache_idx" ON "render" USING btree ("spec_hash","kind","preset_version");
