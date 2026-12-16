import type { AxiosRequestConfig } from 'axios';
import type { Page, PageParams, VideoStatus } from '~/types';
import { http } from '~/utils/http';

type BatchStatus = 'open' | 'running' | 'done' | 'cancelled';

export interface VideoBatchSummary {
  id: string;
  name: string;
  status: BatchStatus;
  createdAt: string;
  total: number;
}

export interface VideoBatchItem {
  productId: string;
  productName: string;
  videoId: string | null;
  videoStatus: VideoStatus | null;
  failedReason: string | null;
  status: 'queued' | 'running' | 'done' | 'failed';
}

export interface VideoBatchDetail extends Omit<VideoBatchSummary, 'total'> {
  items: VideoBatchItem[];
}

interface CreateVideoBatchBody {
  requestId: string;
  name: string;
  productIds: string[];
  templateId: string;
  channelId?: string | undefined;
}

interface DispatchResult {
  id: string;
  started: boolean;
}

const VIDEO_BATCHES = '/video-batches';
const batchPath = (id: string) => `${VIDEO_BATCHES}/${encodeURIComponent(id)}`;

export const videoBatchApi = {
  list: (params: PageParams, config?: AxiosRequestConfig) => http.get<Page<VideoBatchSummary>>(VIDEO_BATCHES, { ...config, params }),
  detail: (id: string, config?: AxiosRequestConfig) => http.get<VideoBatchDetail>(batchPath(id), config),
  create: (body: CreateVideoBatchBody) => http.post<DispatchResult>(VIDEO_BATCHES, body),
  start: (id: string) => http.post<DispatchResult>(`${batchPath(id)}/start`, {}),
};
