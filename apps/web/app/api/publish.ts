// Endpoint đăng tải — kênh đã nối + hàng đợi video đã render xong + bản ghi đăng.
// Nuxt tự import `channelApi` / `publicationApi`.
import type { AxiosRequestConfig } from 'axios';
import type { ChannelOverview, ChannelProfile, FacebookPageVideo, MetricsOverview, MetricSnapshot, PageParams, PagedItems, Platform, PublicationItem, PublishChannel, PublishQueueItem } from '~/types';
import { http } from '~/utils/http';

const CHANNELS = '/channels';
const PUBLICATIONS = '/publications';

export interface ChannelOverviewParams extends PageParams {
  days?: number;
  channelId?: string;
  tab?: 'active' | 'archived';
}

export const channelApi = {
  list: (config?: AxiosRequestConfig) => http.get<{ items: PublishChannel[] }>(CHANNELS, config),
  getPage: (params: PageParams, config?: AxiosRequestConfig) =>
    http.get<PagedItems<PublishChannel>>(CHANNELS, { ...config, params }),
  overview: (params: ChannelOverviewParams, config?: AxiosRequestConfig) =>
    http.get<PagedItems<ChannelOverview> & {
      summary: { ready: number; published: number };
      counts?: { active: number; archived: number };
      bestHook?: (NonNullable<ChannelOverview['topHook']> & { channelName: string | null }) | null;
    }>(`${CHANNELS}/overview`, { ...config, params }),
  update: (id: string, body: Partial<ChannelProfile> & { archived?: boolean }, config?: AxiosRequestConfig) =>
    http.patch<PublishChannel>(`${CHANNELS}/${encodeURIComponent(id)}`, body, config),
  /** URL đăng nhập Facebook (OAuth) — user không phải dán token tay. */
  facebookStart: (returnTo: '/channels' | '/publishing', config?: AxiosRequestConfig) =>
    http.get<{ url: string }>(`${CHANNELS}/facebook/oauth/start`, { ...config, params: { returnTo } }),
  /** Video đã đăng trên Page Facebook (đọc bằng Graph API + Page token của kênh). */
  facebookVideos: (channelId: string, params: { limit?: number; after?: string; before?: string } = {}, config?: AxiosRequestConfig) =>
    http.get<{ items: FacebookPageVideo[]; nextCursor: string | null; previousCursor: string | null }>(
      `${CHANNELS}/${encodeURIComponent(channelId)}/facebook-videos`, { ...config, params }),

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
  queue: (params: PageParams & { unposted?: boolean }, config?: AxiosRequestConfig) =>
    http.get<PagedItems<PublishQueueItem>>(`${PUBLICATIONS}/queue`, { ...config, params }),
  /** Lịch sử đăng (mới nhất trước). */
  list: (params: PageParams, config?: AxiosRequestConfig) => http.get<PagedItems<PublicationItem>>(PUBLICATIONS, { ...config, params }),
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
  overview: (params: PageParams & { channelId?: string } = {}, config?: AxiosRequestConfig) =>
    http.get<MetricsOverview>(`${PUBLICATIONS}/metrics/overview`, { ...config, params }),
};
