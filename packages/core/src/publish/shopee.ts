import type { ChannelRow } from '#src/publish/index.ts';
import { unsupportedPublisher } from '#src/publish/adapter.ts';
import type { Publisher } from '#src/publish/publisher.ts';

/** Shopee: hiện chỉ dùng để ghi nhận kênh affiliate, chưa có API đăng video. */
export function createShopeePublisher(channel: ChannelRow): Publisher {
  return unsupportedPublisher(`shopee (kênh "${channel.name}")`, 'Shopee Video API');
}
