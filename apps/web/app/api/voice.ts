// Danh mục giọng đọc lấy từ backend (nguồn dữ liệu chung với template/spec).
import type { AxiosRequestConfig } from 'axios';
import type { VoiceCatalog } from '~/types';
import { http } from '~/utils/http';

export const voiceApi = {
  getVoices: (config?: AxiosRequestConfig) => http.get<VoiceCatalog>('/voices', config),
};
