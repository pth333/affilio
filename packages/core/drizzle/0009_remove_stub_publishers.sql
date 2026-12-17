UPDATE "publication" AS p
SET "channel_id" = NULL, "status" = 'failed', "error" = 'Kênh chưa kết nối với nền tảng'
FROM "channel" AS c
WHERE p."channel_id" = c."id" AND c."mode" = 'stub' AND p."status" IN ('queued', 'uploading', 'failed');--> statement-breakpoint
UPDATE "channel" SET "status" = 'disabled' WHERE "mode" = 'stub';--> statement-breakpoint
ALTER TABLE "channel" DROP COLUMN "mode";
