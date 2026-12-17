import { canPublishToChannel, supportsDirectPublishing } from '#src/state.ts';
import { decryptCredentials, parseCredentialsKey } from '#src/publish/credentials.ts';
import { createFacebookPublisher } from '#src/publish/platforms/facebook/publisher.ts';
import type { ChannelRow, Publisher } from '#src/publish/types.ts';

/** Chọn adapter theo kênh và giải mã credential bằng `credentialsKey` nếu cần. */
export function createPublisher(row: ChannelRow, options: { credentialsKey?: string | undefined } = {}): Publisher {
  if (!supportsDirectPublishing(row.platform)) throw new Error(`đăng trực tiếp lên ${row.platform} chưa hỗ trợ`);
  if (!canPublishToChannel(row)) throw new Error(`kênh "${row.name}" không còn khả dụng để đăng trực tiếp`);
  return createFacebookPublisher({
    ...row,
    credentials: decryptCredentials(row.credentials, parseCredentialsKey(options.credentialsKey)),
  });
}
