// Endpoint template (định dạng kịch bản) — Nuxt tự import `templateApi`.
// Lỗi tự hiện bằng message.error; truyền config { silent: true } nếu muốn tự xử lý ở chỗ gọi.
import type { AxiosRequestConfig } from 'axios';
import type { ScriptTemplate } from '~/types';
import { http } from '~/utils/http';

/** Template kèm cờ hệ thống để màn Định dạng & mẫu tách "Mẫu hệ thống" / "Mẫu của tôi". */
export interface TemplateItem extends ScriptTemplate {
  system: boolean;
}

export const templateApi = {
  /** Danh sách định dạng đang dùng được (hệ thống + của workspace). */
  getTemplates: (config?: AxiosRequestConfig) => http.get<{ items: TemplateItem[] }>('/templates', config),
  /** Tạo định dạng riêng của workspace từ khung cảnh người dùng khai báo. */
  createTemplate: (payload: { name: string; content: ScriptTemplate['content'] }, config?: AxiosRequestConfig) =>
    http.post<{ item: TemplateItem }>('/templates', payload, config),
};
