// Endpoint đăng tải — kênh đã nối + hàng đợi video đã render xong + bản ghi đăng.
// Nuxt tự import `channelApi` / `publicationApi`.
import type { AxiosRequestConfig } from 'axios';
import type { ChannelOverview, ChannelProfile, FacebookPageVideo, MetricsOverview, MetricSnapshot, Platform, PublicationItem, PublishChannel, PublishQueueItem } from '~/types';
import { http } from '~/utils/http';

const CHANNELS = '/channels';
const PUBLICATIONS = '/publications';

export const channelApi = {
  list: (config?: AxiosRequestConfig) => http.get<{ items: PublishChannel[] }>(CHANNELS, config),
  overview: (days?: number, config?: AxiosRequestConfig) =>
    http.get<{ items: ChannelOverview[]; summary: { ready: number; published: number } }>(`${CHANNELS}/overview`, { ...config, params: { days } }),
  update: (id: string, body: Partial<ChannelProfile> & { archived?: boolean }, config?: AxiosRequestConfig) =>
    http.patch<PublishChannel>(`${CHANNELS}/${encodeURIComponent(id)}`, body, config),
  duplicate: (id: string, config?: AxiosRequestConfig) =>
    http.post<PublishChannel>(`${CHANNELS}/${encodeURIComponent(id)}/duplicate`, undefined, config),
  /** URL đăng nhập Facebook (OAuth) — user không phải dán token tay. */
  facebookStart: (returnTo: '/channels' | '/publishing', config?: AxiosRequestConfig) =>
    http.get<{ url: string }>(`${CHANNELS}/facebook/oauth/start`, { ...config, params: { returnTo } }),
  /** Video đã đăng trên Page Facebook (đọc bằng Graph API + Page token của kênh). */
  facebookVideos: (channelId: string, params: { limit?: number } = {}, config?: AxiosRequestConfig) =>
    http.get<{ items: FacebookPageVideo[] }>(`${CHANNELS}/${encodeURIComponent(channelId)}/facebook-videos`, { ...config, params }),

  /** accessToken bỏ trống = kênh stub (chạy thử luồng đăng khi chưa có app OAuth). */
  connect: (
    body: { platform: Platform; name: string; account?: string; accessToken?: string },
    config?: AxiosRequestConfig,
  ) => http.post<PublishChannel>(CHANNELS, body, config),
  remove: (id: string, config?: AxiosRequestConfig) => http.delete<unknown>(`${CHANNELS}/${encodeURIComponent(id)}`, config),
};

export interface CreatePublicationBody {
  videoId: string;
  channelId?: string;
  platform?: Platform;
  caption?: string;
}

export const publicationApi = {
  /** Video đã render xong kèm caption/hashtag gợi ý + URL mp4. */
  queue: (config?: AxiosRequestConfig) => http.get<{ items: PublishQueueItem[] }>(`${PUBLICATIONS}/queue`, config),
  /** Lịch sử đăng (mới nhất trước). */
  list: (config?: AxiosRequestConfig) => http.get<{ items: PublicationItem[] }>(PUBLICATIONS, config),
  /** Tạo bản ghi đăng và giao worker upload (trả 202 ngay). */
  create: (body: CreatePublicationBody, config?: AxiosRequestConfig) =>
    http.post<{ publicationId: string; workflowId: string; runId: string | null }>(PUBLICATIONS, body, config),
  /** Ghi nhận đã đăng tay ngoài hệ thống bằng link bài đăng. */
  confirm: (id: string, url: string, config?: AxiosRequestConfig) =>
    http.post<{ id: string; status: string; url: string | null; postedAt: string | null }>(
      `${PUBLICATIONS}/${encodeURIComponent(id)}/confirm`,
      { url },
      config,
    ),
};
export interface AddMetricsBody {
  checkpoint: '1h' | '24h' | '7d' | 'manual';
  views: number;
  clicks?: number;
  orders?: number;
  revenue?: number;
  completionRate?: number;
}

export const metricsApi = {
  /** Nhập số liệu hiệu quả cho một lần đăng. */
  add: (publicationId: string, body: AddMetricsBody, config?: AxiosRequestConfig) =>
    http.post<MetricSnapshot>(`${PUBLICATIONS}/${encodeURIComponent(publicationId)}/metrics`, body, config),
  /** Tổng hợp + bảng hiệu quả (lần đo mới nhất của mỗi lần đăng). */
  overview: (params: { limit?: number; channelId?: string } = {}, config?: AxiosRequestConfig) =>
    http.get<MetricsOverview>(`${PUBLICATIONS}/metrics/overview`, { ...config, params }),
};
