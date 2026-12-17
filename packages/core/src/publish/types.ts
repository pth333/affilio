import type { channel } from '#src/db/schema.ts';

export type ChannelRow = typeof channel.$inferSelect;
export type Platform = ChannelRow['platform'];

export interface PublishRequest {
  platform: Platform;
  channel: ChannelRow;
  fileName: string;
  bytes: Buffer;
  caption: string;
  signal?: AbortSignal | undefined;
}

export interface PublishResult {
  /** ID bài đăng do nền tảng trả về. */
  externalId: string;
  url: string;
}

export interface Publisher {
  publish(request: PublishRequest): Promise<PublishResult>;
  comment?(request: { externalId: string; message: string; signal?: AbortSignal | undefined }): Promise<string>;
}
