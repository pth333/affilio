import type { channel } from '#src/db/schema.ts';

export type ChannelRow = typeof channel.$inferSelect;
export type Platform = ChannelRow['platform'];

export interface PublishRequest {
  fileName: string;
  bytes: Buffer;
  caption: string;
  /** Gọi trước khi công khai video. Nếu không giành được quyền đăng, dừng và trả null. */
  beforeFinish(externalId: string, uploadSessionId?: string): Promise<boolean>;
  signal?: AbortSignal | undefined;
}

export interface PublishResult {
  /** ID bài đăng do nền tảng trả về. */
  externalId: string;
  url: string;
}

export interface Publisher {
  facebookPageId?: string;
  /** Dùng cùng externalId cho beforeFinish và kết quả để tránh đăng trùng. */
  publish(request: PublishRequest): Promise<PublishResult | null>;
  finishUpload?(request: { externalId: string; uploadSessionId: string; caption: string; signal?: AbortSignal | undefined }): Promise<PublishResult>;
  checkPublished?(externalId: string, signal?: AbortSignal): Promise<PublishResult | null>;
  comment?(request: { externalId: string; message: string; signal?: AbortSignal | undefined }): Promise<string>;
}

/** Chỉ dùng khi nền tảng xác nhận chắc chắn bài chưa được đăng. */
export class PublishRejectedError extends Error {}

export class PublishRateLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
    /** Chỉ bật khi có thể gọi lại finish an toàn trên cùng phiên upload. */
    readonly finishRejected = false,
    readonly limitedPageId?: string,
  ) {
    super(message);
  }
}
