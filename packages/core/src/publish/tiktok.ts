import type { ChannelRow } from '#src/publish/index.ts';
import { unsupportedPublisher } from '#src/publish/adapter.ts';
import type { Publisher } from '#src/publish/publisher.ts';

/** TikTok: chưa nối Content Posting API (cần app + OAuth token của từng user). */
export function createTiktokPublisher(channel: ChannelRow): Publisher {
  return unsupportedPublisher(`tiktok (kênh "${channel.name}")`, 'TikTok Content Posting API');
}
