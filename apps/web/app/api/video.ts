// Endpoint video — đổi đường dẫn chỉ cần sửa ở file này. Nuxt tự import `videoApi`.
// Lỗi tự hiện bằng message.error; truyền config { silent: true } nếu muốn tự xử lý ở chỗ gọi.
import type { AxiosRequestConfig } from 'axios';
import type {
  Page,
  PageParams,
  ReviewDecision,
  VideoDetail,
  VideoEdit,
  VideoListItem,
  VideoStatus,
  VideoVersionDetail,
  VideoVersionList,
  OutputSize,
} from '~/types';
import { http } from '~/utils/http';
import { dataUrlBytes, dataUrlMime, tryPresignUpload, type PresignResponse } from '~/utils/upload';

export interface VideoListParams extends PageParams {
  status?: VideoStatus;
  channelId?: string;
  cursor?: string;
  group?: 'library' | 'rendering' | 'other';
}

/** Video trong danh sách kèm URL ảnh sản phẩm (API trả thêm để bảng có thumbnail). */
export interface VideoListItemView extends VideoListItem {
  scriptName: string | null;
  productImageUrl: string | null;
  templateId: string | null;
}

const VIDEOS = '/videos';
const buildVideoPath = (id: string): string => `${VIDEOS}/${encodeURIComponent(id)}`;

export interface CreateVideoBody {
  productId: string;
  channelId?: string;
  /** Định dạng kịch bản; bỏ trống = template mặc định. */
  templateId?: string;
}

export const videoApi = {
  getVideos: (params: VideoListParams = {}, config?: AxiosRequestConfig) =>
    http.get<Page<VideoListItemView>>(VIDEOS, { ...config, params }),
  getVideoDetail: (id: string, config?: AxiosRequestConfig) => http.get<VideoDetail>(buildVideoPath(id), config),
  /** Lịch sử version (mới nhất trước) để xem/khôi phục. */
  getVersions: (id: string, config?: AxiosRequestConfig) => http.get<VideoVersionList>(`${buildVideoPath(id)}/versions`, config),
  /** Chi tiết spec/check của một version để xem trong tab lịch sử. */
  getVersionDetail: (id: string, versionId: string, config?: AxiosRequestConfig) =>
    http.get<VideoVersionDetail>(`${buildVideoPath(id)}/versions/${encodeURIComponent(versionId)}`, config),
  /** Khôi phục version cũ thành version mới; video quay về chờ duyệt. */
  restoreVersion: (id: string, body: { versionId: string }, config?: AxiosRequestConfig) =>
    http.post<{ versionId: string; versionNo: number }>(`${buildVideoPath(id)}/restore`, body, config),
  /** Dự phòng khi job preview backend không vào queue (API bản cũ/Temporal lỗi): xin enqueue lại. */
  requestPreview: (id: string, body: { versionId: string }, config?: AxiosRequestConfig) =>
    http.post<{ workflowId: string; runId: string | null }>(`${buildVideoPath(id)}/preview`, body, config),
  /** Tạo bản ghi video rồi giao workflow viết kịch bản và dựng bản xem trước. */
  createVideo: (body: CreateVideoBody, config?: AxiosRequestConfig) =>
    http.post<{ video: { id: string }; workflowId: string }>(VIDEOS, body, config),
  /** Gửi kèm versionId: server từ chối nếu đã có bản mới hơn (tránh duyệt nhầm bản cũ). */
  submitReview: (id: string, body: { versionId: string; decision: ReviewDecision }, config?: AxiosRequestConfig) =>
    http.post<unknown>(`${buildVideoPath(id)}/review`, body, config),
  addSceneNote: (id: string, body: { versionId: string; sceneId: string; text: string }, config?: AxiosRequestConfig) =>
    http.post<unknown>(`${buildVideoPath(id)}/notes`, body, config),
  /** Người duyệt sửa tay lời thoại / hiệu ứng một cảnh: tạo phiên bản mới, video vẫn chờ duyệt. */
  updateScene: (
    id: string,
    sceneId: string,
    body: { versionId: string; narration: string; motion?: string; spec?: Record<string, unknown> },
    config?: AxiosRequestConfig,
  ) =>
    http.patch<{ versionId: string; versionNo: number }>(
      `${buildVideoPath(id)}/scenes/${encodeURIComponent(sceneId)}`,
      body,
      config,
    ),
  /** Nhờ AI viết lại một cảnh; video tạm rời hộp duyệt rồi tự quay lại khi worker xong. */
  reviseScene: (id: string, sceneId: string, body: { versionId: string; instruction?: string }, config?: AxiosRequestConfig) =>
    http.post<{ workflowId: string }>(`${buildVideoPath(id)}/scenes/${encodeURIComponent(sceneId)}/revise`, body, config),
  /** Upload ảnh thật cho một cảnh; presign (browser → R2) trước, fallback base64 relay. */
  uploadSceneImage: async (
    id: string,
    sceneId: string,
    body: { versionId: string; dataUrl: string },
    config?: AxiosRequestConfig,
  ): Promise<{ assetId: string; url: string; versionId: string; versionNo: number }> => {
    type Result = { assetId: string; url: string; versionId: string; versionNo: number };
    const path = `${buildVideoPath(id)}/scenes/${encodeURIComponent(sceneId)}/image`;
    let uploaded: Result | null = null;
    const done = await tryPresignUpload(
      body.dataUrl,
      () =>
        http.post<PresignResponse>(
          `${path}/presign`,
          { versionId: body.versionId, contentType: dataUrlMime(body.dataUrl), sizeBytes: dataUrlBytes(body.dataUrl) },
          config,
        ),
      async (presign) => {
        uploaded = await http.post<Result>(`${path}/confirm`, { versionId: body.versionId, key: presign.key }, config);
      },
    );
    if (done && uploaded) return uploaded;
    return http.post<Result>(path, body, config);
  },
  /** Upload clip thật (mp4/webm/mov) cho một cảnh; presign (browser → R2) trước, fallback relay. */
  uploadSceneVideo: async (
    id: string,
    sceneId: string,
    body: { versionId: string; dataUrl: string },
    config?: AxiosRequestConfig,
  ): Promise<{ assetId: string; url: string; versionId: string; versionNo: number; durationSec: number }> => {
    type Result = { assetId: string; url: string; versionId: string; versionNo: number; durationSec: number };
    const path = `${buildVideoPath(id)}/scenes/${encodeURIComponent(sceneId)}/video`;
    let uploaded: Result | null = null;
    const done = await tryPresignUpload(
      body.dataUrl,
      () =>
        http.post<PresignResponse>(
          `${path}/presign`,
          { versionId: body.versionId, contentType: dataUrlMime(body.dataUrl), sizeBytes: dataUrlBytes(body.dataUrl) },
          config,
        ),
      async (presign) => {
        uploaded = await http.post<Result>(`${path}/confirm`, { versionId: body.versionId, key: presign.key }, config);
      },
    );
    if (done && uploaded) return uploaded;
    return http.post<Result>(path, body, config);
  },
  /** Đổi prompt ảnh AI của một cảnh và sinh ảnh mới (lời thoại giữ nguyên). */
  generateSceneImage: (
    id: string,
    sceneId: string,
    body: { versionId: string; prompt: string },
    config?: AxiosRequestConfig,
  ) =>
    http.post<{ versionId: string; versionNo: number; url: string | null; sceneImages: Record<string, string> }>(
      `${buildVideoPath(id)}/scenes/${encodeURIComponent(sceneId)}/image/generate`,
      body,
      config,
    ),
  /** Đổi lớp chữ/nhạc tuỳ chọn; tạo phiên bản mới và vẫn giữ video trong hộp duyệt. */
  updateEdit: (id: string, body: { versionId: string; edit: VideoEdit }, config?: AxiosRequestConfig) =>
    http.patch<{ versionId: string; versionNo: number }>(`${buildVideoPath(id)}/edit`, body, config),
  /** Đổi kích thước xuất; video ready/failed sẽ quay về chờ duyệt. */
  updateOutputSize: (id: string, body: { versionId: string; size: OutputSize }, config?: AxiosRequestConfig) =>
    http.patch<{ versionId: string; versionNo: number }>(`${buildVideoPath(id)}/output-size`, body, config),
  /** Đổi giọng đọc cho cả video; giọng lưu vào spec chứ không phải env. */
  setVoice: (id: string, body: { versionId: string; name: string; language?: string; rate?: number }, config?: AxiosRequestConfig) =>
    http.patch<{ versionId: string; versionNo: number; changed: boolean }>(`${buildVideoPath(id)}/voice`, body, config),
};
