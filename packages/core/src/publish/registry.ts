import { canPublishToChannel, supportsDirectPublishing } from '#src/state.ts';
import { decryptCredentials, parseCredentialsKey } from '#src/publish/credentials.ts';
import { createFacebookPublisher } from '#src/publish/platforms/facebook/videos.ts';
import type { ChannelRow, Publisher } from '#src/publish/publisher.ts';

export function createPublisher(channel: ChannelRow, options: { credentialsKey?: string } = {}): Publisher {
  if (!supportsDirectPublishing(channel.platform)) {
    throw new Error(`đăng trực tiếp lên ${channel.platform} chưa hỗ trợ`);
  }
  if (!canPublishToChannel(channel)) {
    throw new Error(`kênh "${channel.name}" không còn khả dụng để đăng trực tiếp`);
  }

  const key = parseCredentialsKey(options.credentialsKey);
  const credentials = decryptCredentials(channel.credentials, key);

  switch (channel.platform) {
    case 'facebook':
      return createFacebookPublisher({ ...channel, credentials });
  }
}
