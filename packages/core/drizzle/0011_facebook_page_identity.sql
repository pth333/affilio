CREATE TABLE "facebook_page_cooldown" (
	"page_id" text PRIMARY KEY NOT NULL,
	"retry_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint
LOCK TABLE "channel", "video", "publication" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
DROP INDEX "channel_ws_platform_name_uq";
--> statement-breakpoint
UPDATE channel SET account = coalesce(nullif(trim(credentials->>'pageId'), ''), nullif(trim(account), ''))
WHERE platform = 'facebook';
--> statement-breakpoint
-- Keep the newest active connection and preserve references to renamed Pages.
CREATE TEMP TABLE facebook_channel_merge ON COMMIT DROP AS
SELECT id, first_value(id) OVER (
  PARTITION BY workspace_id, account
  ORDER BY (status = 'connected' AND archived_at IS NULL) DESC, created_at DESC, id
) AS keep_id FROM channel WHERE platform = 'facebook' AND account IS NOT NULL;
--> statement-breakpoint
UPDATE video SET channel_id = m.keep_id FROM facebook_channel_merge m
WHERE video.channel_id = m.id AND m.keep_id <> m.id;
--> statement-breakpoint
UPDATE publication SET channel_id = m.keep_id FROM facebook_channel_merge m
WHERE publication.channel_id = m.id AND m.keep_id <> m.id;
--> statement-breakpoint
DELETE FROM channel USING facebook_channel_merge m WHERE channel.id = m.id AND m.keep_id <> m.id;
--> statement-breakpoint
-- Preserve active Page limits when upgrading workers with a deferred finish.
INSERT INTO facebook_page_cooldown (page_id, retry_at)
SELECT c.account, max(p.finish_retry_at)
FROM publication p JOIN channel c ON p.channel_id = c.id
WHERE c.platform = 'facebook' AND c.account IS NOT NULL AND p.finish_retry_at > now()
GROUP BY c.account;
--> statement-breakpoint
CREATE UNIQUE INDEX "channel_ws_facebook_page_uq" ON "channel" USING btree ("workspace_id","account") WHERE platform = 'facebook';
--> statement-breakpoint
CREATE UNIQUE INDEX "channel_ws_platform_name_uq" ON "channel" USING btree ("workspace_id","platform","name") WHERE platform <> 'facebook';
