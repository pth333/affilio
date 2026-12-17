-- The API can save credentials while the old schema still defaults mode to 'stub'.
-- Identify those connections before migration 0009 disables the remaining stub channels.
LOCK TABLE "channel" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
UPDATE "channel"
SET "mode" = 'oauth'
WHERE "platform" = 'facebook'
  AND "mode" = 'stub'
  AND (
    (
      jsonb_typeof("credentials"->'accessToken') = 'string'
      AND nullif(btrim("credentials"->>'accessToken'), '') IS NOT NULL
      AND (
        (jsonb_typeof("credentials"->'pageId') = 'string' AND nullif(btrim("credentials"->>'pageId'), '') IS NOT NULL)
        OR nullif(btrim("account"), '') IS NOT NULL
      )
    )
    OR (
      nullif(btrim("account"), '') IS NOT NULL
      AND "credentials" @> '{"v": 1}'::jsonb
      AND jsonb_typeof("credentials"->'iv') = 'string'
      AND jsonb_typeof("credentials"->'tag') = 'string'
      AND jsonb_typeof("credentials"->'data') = 'string'
      AND nullif(btrim("credentials"->>'iv'), '') IS NOT NULL
      AND nullif(btrim("credentials"->>'tag'), '') IS NOT NULL
      AND nullif(btrim("credentials"->>'data'), '') IS NOT NULL
    )
  );
