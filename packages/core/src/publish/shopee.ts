import type { ChannelRow, Publisher } from '#src/publish/index.ts';

/** Shopee: hiện chỉ dùng để ghi nhận kênh affiliate, chưa có API đăng video. */
export function createShopeePublisher(channel: ChannelRow): Publisher {
  throw new Error(
    `đăng trực tiếp lên shopee chưa hỗ trợ: cần Shopee Video API và credential trong channel.credentials (mode=oauth) — kênh "${channel.name}"`,
  );
}
