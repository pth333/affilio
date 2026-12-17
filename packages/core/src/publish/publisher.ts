import type { channel } from '#src/db/schema.ts';
import { decryptCredentials, parseCredentialsKey } from '#src/publish/credentials.ts';
import { createFacebookPublisher } from '#src/publish/platforms/facebook/videos.ts';
import { canPublishToChannel, supportsDirectPublishing } from '#src/state.ts';

export type ChannelRow = typeof channel.$inferSelect;
export type Platform = ChannelRow['platform'];

export interface PublishRequest {
  platform: Platform;
  channel: ChannelRow;
  fileName: string;
  bytes: Buffer;
  caption: string;
  /** Lưu ID video và giành quyền gọi finish. false nếu một lượt khác đã ghi ID. */
  beforeFinish(externalId: string, uploadSessionId: string): Promise<boolean>;
  signal?: AbortSignal | undefined;
}

export interface PublishResult {
  /** ID bài đăng do nền tảng trả về. */
  externalId: string;
  url: string;
}

export interface Publisher {
  publish(request: PublishRequest): Promise<PublishResult | null>;
  finishUpload(request: { externalId: string; uploadSessionId: string; caption: string; signal?: AbortSignal | undefined }): Promise<PublishResult>;
  checkPublished(externalId: string, signal?: AbortSignal): Promise<PublishResult | null>;
  comment?(request: { externalId: string; message: string; signal?: AbortSignal | undefined }): Promise<string>;
}

/** Chọn adapter theo kênh và giải mã credential bằng `credentialsKey` nếu cần. */
export function createPublisher(row: ChannelRow, options: { credentialsKey?: string | undefined } = {}): Publisher {
  if (!supportsDirectPublishing(row.platform)) throw new Error(`đăng trực tiếp lên ${row.platform} chưa hỗ trợ`);
  if (!canPublishToChannel(row)) throw new Error(`kênh "${row.name}" không còn khả dụng để đăng trực tiếp`);
  return createFacebookPublisher({
    ...row,
    credentials: decryptCredentials(row.credentials, parseCredentialsKey(options.credentialsKey)),
  });
}
