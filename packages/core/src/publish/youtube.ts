import type { ChannelRow, Publisher } from '#src/publish/index.ts';

/** YouTube: chưa nối YouTube Data API v3 (resumable upload + OAuth token). */
export function createYoutubePublisher(channel: ChannelRow): Publisher {
  throw new Error(
    `đăng trực tiếp lên youtube chưa hỗ trợ: cần YouTube Data API v3 và credential trong channel.credentials (mode=oauth) — kênh "${channel.name}"`,
  );
}
