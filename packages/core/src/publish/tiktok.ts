import type { ChannelRow, Publisher } from '#src/publish/index.ts';

/** TikTok: chưa nối Content Posting API (cần app + OAuth token của từng user). */
export function createTiktokPublisher(channel: ChannelRow): Publisher {
  throw new Error(
    `đăng trực tiếp lên tiktok chưa hỗ trợ: cần TikTok Content Posting API và credential trong channel.credentials (mode=oauth) — kênh "${channel.name}"`,
  );
}
