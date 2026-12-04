CREATE TABLE "channel" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"platform" text NOT NULL,
	"name" text NOT NULL,
	"account" text,
	"mode" text DEFAULT 'stub' NOT NULL,
	"credentials" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "channel_id" text;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "status" text DEFAULT 'queued' NOT NULL;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "caption" text;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "channel" ADD CONSTRAINT "channel_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_channel_id_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channel"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_ws_platform_name_uq" ON "channel" USING btree ("workspace_id","platform","name");--> statement-breakpoint
CREATE INDEX "channel_ws_platform_idx" ON "channel" USING btree ("workspace_id","platform");--> statement-breakpoint
CREATE INDEX "publication_ws_status_idx" ON "publication" USING btree ("workspace_id","status");
