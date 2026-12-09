import { newId } from '#src/db/id.ts';
import { createFacebookPublisher } from '#src/publish/facebook.ts';
import { createShopeePublisher } from '#src/publish/shopee.ts';
import { createTiktokPublisher } from '#src/publish/tiktok.ts';
import { createYoutubePublisher } from '#src/publish/youtube.ts';
import type { ChannelRow } from '#src/publish/index.ts';

/**
 * Đăng tải video lên nền tảng: mỗi platform một adapter trong thư mục `publish/`.
 * `mode` quyết định giả lập (stub) hay gọi API thật, `platform` quyết định adapter nào.
 */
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
}

/** Adapter giả lập: chạy được toàn bộ luồng khi chưa có credential nền tảng thật. */
const stubPublisher: Publisher = {
  async publish(request) {
    return {
      externalId: `stub_${newId('publication').slice(-12)}`,
      url: `https://stub.affilio.local/${request.platform}/stub`,
    };
  },
};

/** Adapter thật của từng nền tảng; thêm platform mới = thêm file + đăng ký ở đây. */
const ADAPTERS: Record<Platform, (channel: ChannelRow) => Publisher> = {
  facebook: createFacebookPublisher,
  tiktok: createTiktokPublisher,
  youtube: createYoutubePublisher,
  shopee: createShopeePublisher,
};

/**
 * Publisher theo kênh: stub thì dùng adapter giả lập cho mọi platform; mode oauth thì
 * chọn adapter thật theo `platform` (thiếu credential thì adapter ném lỗi rõ ràng).
 */
export function createPublisher(row: ChannelRow): Publisher {
  if (row.mode === 'stub') return stubPublisher;
  const factory = ADAPTERS[row.platform];
  if (!factory) throw new Error(`chưa có adapter cho nền tảng ${row.platform}`);
  return factory(row);
}
