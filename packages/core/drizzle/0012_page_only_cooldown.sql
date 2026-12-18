LOCK TABLE publication IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
INSERT INTO facebook_page_cooldown (page_id, retry_at)
SELECT c.account, max(p.finish_retry_at)
FROM publication p JOIN channel c ON c.id = p.channel_id
WHERE c.platform = 'facebook' AND c.account IS NOT NULL AND p.finish_retry_at > now()
GROUP BY c.account
ON CONFLICT (page_id) DO UPDATE SET retry_at = greatest(facebook_page_cooldown.retry_at, excluded.retry_at);
--> statement-breakpoint
ALTER TABLE publication RENAME COLUMN finish_retry_at TO finish_retry_pending;
--> statement-breakpoint
ALTER TABLE publication ALTER COLUMN finish_retry_pending TYPE boolean USING (finish_retry_pending IS NOT NULL);
--> statement-breakpoint
ALTER TABLE publication ALTER COLUMN finish_retry_pending SET DEFAULT false,
                        ALTER COLUMN finish_retry_pending SET NOT NULL;
