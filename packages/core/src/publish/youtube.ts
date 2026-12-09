import type { ChannelRow } from '#src/publish/index.ts';
import { unsupportedPublisher } from '#src/publish/adapter.ts';
import type { Publisher } from '#src/publish/publisher.ts';

/** YouTube: chưa nối YouTube Data API v3 (resumable upload + OAuth token). */
export function createYoutubePublisher(channel: ChannelRow): Publisher {
  return unsupportedPublisher(`youtube (kênh "${channel.name}")`, 'YouTube Data API v3');
}
