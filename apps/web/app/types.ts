// Kiểu dữ liệu API trả về (giữ tối thiểu, khớp apps/api/src/routes/*).
import type { IconName } from '~/utils/icons';

import type { ChannelStatus, PublishStatus, ReviewDecision, ScriptStatus, VideoStatus } from '#affilio-state';
export { VIDEO_STATUSES, SCRIPT_STATUSES, PUBLISH_STATUSES } from '#affilio-state';
export type { PublishStatus, ReviewDecision, ScriptStatus, VideoStatus };

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  pagination?: Pagination;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
}

export interface PagedItems<T> {
  items: T[];
  pagination?: Pagination;
}

export interface PageParams {
  page?: number;
  limit?: number;
}

export interface VideoListItem {
  id: string;
  status: VideoStatus;
  productId: string;
  productName: string;
  channelId: string | null;
  channelName: string | null;
  currentVersionId: string | null;
  failedReason: string | null;
  /** Bước bị lỗi (vd. `scripting` = AI viết kịch bản lỗi) để chọn nút xử lý phù hợp. */
  failedStep: string | null;
  /** Kịch bản nguồn; null nếu AI viết trong workflow của video. */
  scriptId: string | null;
  /** URL ảnh chính của sản phẩm; API danh sách trả kèm để hiện thumbnail. */
  productImageUrl?: string | null;
  updatedAt: string;
}

export interface Product {
  id: string;
  name: string;
  /** Thương hiệu/nhãn hiển thị; null = UI tự suy ra từ tên. */
  brand: string | null;
  /** Giá tham khảo (VND). */
  price: number;
  affiliateUrl: string;
  description: string | null;
  category: string | null;
  /** URL ảnh chính; có trong response danh sách sản phẩm. */
  imageUrl?: string | null;
  /** Trạng thái kịch bản AI; có trong response danh sách sản phẩm. */
  aiScriptStatus?: ScriptStatus | null;
}

/** Ảnh sản phẩm (bảng `product_image` + asset trong storage). */
export interface ProductImage {
  id: string;
  assetId: string;
  /** Đường dẫn `/api/media/...` để hiển thị. */
  url: string;
  alt: string | null;
  position: number;
  isPrimary: boolean;
  mime: string;
}

export interface Scene {
  id: string;
  role: string;
  title?: string;
  description?: string;
  narration: string;
  /** Thời lượng đã đặt (giây); null = lấy theo độ dài TTS/ước tính. */
  duration?: number | null;
  /** Giọng đọc của cảnh; dùng để ước tính thời lượng khớp worker khi duration null. */
  voice?: { provider?: string; name?: string; rate?: number };
  /** Khóa cảnh: null = AI được sửa, user/user_edit = người dùng đã sửa tay. */
  lock?: 'user' | 'user_edit' | null;
  visual: {
    type: 'image' | 'ai_image' | 'ai_clip' | 'video';
    prompt?: string | null;
    variant?: string;
    asset_id: string | null;
    motion: string;
  };
}

/** Mốc thời gian thực tế của cảnh trong file render. */
export interface SceneTiming {
  sceneId: string;
  start: number;
  duration: number;
}

/** Font hỗ trợ tiếng Việt; key khớp packages/core/src/spec/schema.ts. */
export const TEXT_FONTS = ['be-vietnam', 'montserrat', 'nunito', 'oswald', 'playfair', 'lora', 'dancing'] as const;
export type TextFont = (typeof TEXT_FONTS)[number];
export const TEXT_POSITIONS = ['top', 'center', 'bottom'] as const;
export type TextPosition = (typeof TEXT_POSITIONS)[number];

export interface TextLayer {
  id: string;
  content: string;
  font: TextFont;
  /** Cỡ chữ theo px ở canvas 1080×1920. */
  size: number;
  color: string;
  position: TextPosition;
  background: boolean;
}

/** Thư viện nhạc nền Phase 1; key khớp packages/core/src/spec/schema.ts. */
export const MUSIC_TRACK_IDS = [
  'lofi-sunset',
  'lofi-rain',
  'edm-pulse',
  'edm-night',
  'cinematic-rise',
  'cinematic-soft',
  'acoustic-morning',
  'acoustic-drive',
] as const;
export type MusicTrackId = (typeof MUSIC_TRACK_IDS)[number];

export interface AudioLayer {
  id: string;
  track: MusicTrackId;
  /** 0..1 */
  volume: number;
}

/** Kích thước xuất video; khớp packages/core/src/spec/schema.ts. */
export const OUTPUT_SIZES = ['9:16', '16:9', '1:1', '4:5'] as const;
export type OutputSize = (typeof OUTPUT_SIZES)[number];

/** Lớp chỉnh sửa; Phase 1 mới có chữ + nhạc, timeline sẽ mở rộng thêm. */
export interface VideoEdit {
  textLayers: TextLayer[];
  audioTracks: AudioLayer[];
  /** Kích thước xuất; bản cũ có thể chưa có → mặc định 9:16. */
  outputSize?: OutputSize;
}

export interface VideoVersionSummary {
  id: string;
  versionNo: number;
  source: string;
  changeSummary: string | null;
  createdAt: string;
}

export interface VideoVersionList {
  currentVersionId: string | null;
  versions: VideoVersionSummary[];
}

export interface VideoVersionDetail {
  version: {
    id: string;
    versionNo: number;
    source: string;
    changeSummary: string | null;
    createdAt: string;
    spec: { scenes: Scene[]; edit?: VideoEdit | null; recordedNarration?: { assetId: string; durationSec: number } };
  };
  check: VideoDetail['check'];
  isCurrent: boolean;
  /** sceneId → URL media để hiển thị ảnh của cảnh. */
  sceneImages?: Record<string, string>;
}

export const VERSION_SOURCE_LABEL: Record<string, string> = {
  ai_draft: 'AI viết',
  ai_revise: 'AI sửa',
  user_edit: 'Sửa tay',
  restore: 'Khôi phục',
  from_script: 'Từ kịch bản',
};

export interface VideoDetail {
  video: { id: string; status: VideoStatus; currentVersionId: string | null; failedReason: string | null; failedStep: string | null; updatedAt: string };
  product: Product;
  version: {
    id: string;
    versionNo: number;
    source: string;
    spec: { scenes: Scene[]; edit?: VideoEdit | null; recordedNarration?: { assetId: string; durationSec: number } };
    createdAt: string;
  } | null;
  check: { passed: boolean; rules: { rule: string; passed: boolean; message?: string }[] } | null;
  notes: { id: string; sceneId: string; text: string; status: string; createdAt: string }[];
  reviews: { id: string; decision: ReviewDecision; createdAt: string }[];
  /** sceneId → URL media (`/api/media/...`) để UI hiển thị ảnh từng cảnh. */
  sceneImages?: Record<string, string>;
  /** sceneId → URL clip nguồn của cảnh `video` (để phát trước khi có bản render). */
  sceneVideos?: Record<string, string>;
  /** sceneId → hiệu ứng mặc định của template (để chọn "Theo mẫu" trong sửa cảnh). */
  sceneMotionDefaults?: Record<string, string>;
  /** Bản render của version đang xem (mp4) để phát trong khung xem trước. */
  renders?: {
    preview: {
      status: string;
      url: string | null;
      finishedAt: string | null;
      presetVersion?: number;
      error?: string;
      sceneTimings?: SceneTiming[];
    } | null;
    final: {
      status: string;
      url: string | null;
      finishedAt: string | null;
      presetVersion?: number;
      error?: string;
      sceneTimings?: SceneTiming[];
    } | null;
  };
  /** Bản dựng preview gần nhất của version cũ khi bản hiện tại lỗi/chưa có. */
  lastPreview?: {
    status: string;
    url: string | null;
    finishedAt: string | null;
    versionNo: number;
    error?: string;
    sceneTimings?: SceneTiming[];
  } | null;
}

export interface VoiceOption {
  provider: string;
  name: string;
  language: string;
  gender: 'female' | 'male';
  label: string;
}

export interface VoiceCatalog {
  activeProvider: string;
  voices: VoiceOption[];
}

export const STATUS_LABEL: Record<VideoStatus, string> = {
  queued: 'Đang chờ viết kịch bản', drafting: 'AI đang viết kịch bản', auto_check: 'Đang kiểm tra', previewing: 'Đang dựng preview',
  pending_review: 'Chờ duyệt', approved: 'Đã duyệt', rendering: 'Đang render', ready: 'Sẵn sàng',
  published: 'Đã đăng', rejected_auto: 'Bị luật chặn', rejected: 'Bị từ chối', needs_changes: 'Cần sửa',
  revising: 'Đang sửa', failed: 'Lỗi',
};

// ───────────── Dữ liệu giao diện (hiện đang dùng mock ở data/mock.ts) ─────────────

export type Tone = 'primary' | 'ok' | 'warn' | 'bad' | 'info' | 'muted';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  count?: number;
}

/** Clip người dùng kéo thả vào thư viện (URL tạm, chỉ sống trong phiên hiện tại). */
export interface ProductClip {
  id: string;
  name: string;
  size: number;
  url: string;
}

export interface LibraryProduct {
  id: string;
  name: string;
  brand: string;
  category: string;
  price: number;
  affiliateUrl: string;
  hasClip: boolean;
  color: string;
  /** Mô tả chi tiết (dùng cho AI viết kịch bản và popup sửa). */
  description?: string | null;
  /** Ảnh sản phẩm: URL `/api/media/...` sau khi tải lên API. */
  imageUrl?: string | null;
  aiScriptStatus: ScriptStatus | null;
  clips?: ProductClip[];
}

/** Định dạng kịch bản cho popup tạo video. */
export interface VideoFormat {
  id: string;
  name: string;
  description: string;
  glyph: string;
}

/** Template lấy từ API: định dạng kịch bản (thứ tự cảnh, giọng điệu, giọng đọc). */
export interface ScriptTemplate {
  id: string;
  version: number;
  name: string;
  content: {
    scenes: { role: string; brief?: string; motion?: string }[];
    tone: string;
    voice: { provider: string; name: string; language?: string };
    maxSentencesPerScene: number;
    /** Hiệu ứng mặc định của template; cảnh không khai báo `motion` riêng thì dùng giá trị này. */
    motion?: string;
  };
}

/** Kết quả kiểm luật cứng của một kịch bản. */
export interface RuleCheck {
  rule: string;
  passed: boolean;
  message?: string;
}

// ───────────── Thư viện kịch bản (/api/scripts) ─────────────

/** writing: AI đang viết · ready: dùng được · failed: AI viết lỗi · archived: đã lưu trữ. */
export type ScriptOrigin = 'ai' | 'manual';
export type ScriptVersionSource = 'ai_draft' | 'user_edit';

export const SCRIPT_STATUS_LABEL: Record<ScriptStatus, string> = {
  writing: 'AI đang viết', ready: 'Sẵn sàng', failed: 'Lỗi', archived: 'Đã lưu trữ',
};

export interface ScriptListItem {
  id: string;
  status: ScriptStatus;
  origin: ScriptOrigin;
  productId: string;
  productName: string;
  templateId: string | null;
  templateName: string | null;
  openingNarration: string | null;
  currentVersionId: string | null;
  currentSource: ScriptVersionSource | null;
  failedReason: string | null;
  videoCount: number;
  updatedAt: string;
  createdAt: string;
}

export interface ScriptRecord {
  idea: string | null;
  id: string;
  productId: string;
  templateId: string | null;
  templateVersion: number | null;
  origin: ScriptOrigin;
  status: ScriptStatus;
  currentVersionId: string | null;
  failedReason: string | null;
  updatedAt: string;
}

export interface ScriptDetail {
  revisions: { versionNo: number; prompt: string; scenes: string[] }[];
  script: ScriptRecord;
  productName: string | null;
  /** null khi AI chưa viết xong lần đầu. */
  version: { id: string; versionNo: number; source: ScriptVersionSource; spec: { scenes: Scene[] }; passed: boolean } | null;
  rules: RuleCheck[];
  /** Khung cảnh của template (role + gợi ý). */
  template: ScriptTemplate['content'];
  videoCount: number;
}

/** Kết quả giao AI viết kịch bản: workflowId null = chưa khởi chạy được (bấm "AI viết lại"). */
export interface AiScriptRequestResult {
  items: { script: ScriptRecord; workflowId: string | null }[];
}

export interface DraftScene {
  role: 'Mở đầu' | 'Thông tin' | 'Trải nghiệm' | 'Kêu gọi';
  start: number;
  end: number;
  text: string;
}

export interface Draft {
  id: string;
  productName: string;
  channelName: string;
  hook: string;
  score: number;
  price: number;
  createdAt: string;
  duration: number;
  color: string;
  scenes: DraftScene[];
  checks: { label: string; passed: boolean }[];
}

export interface ContentTemplate {
  id: string;
  name: string;
  description: string;
  glyph: string;
  cover: string;
  structure: string[];
  completionRate: number;
  clickRate: number;
  system: boolean;
}

export interface PublishItem {
  id: string;
  productName: string;
  channelName: string;
  caption: string;
  hashtags: string[];
  affiliateUrl: string;
  approvedAt: string;
  color: string;
}

// ───────────── Đăng tải (/api/channels, /api/publications) ─────────────

export const PLATFORMS = ['tiktok', 'facebook', 'youtube', 'shopee'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_LABEL: Record<Platform, string> = {
  tiktok: 'TikTok',
  facebook: 'Facebook Reels',
  youtube: 'YouTube Shorts',
  shopee: 'Shopee Video',
};

export interface ChannelProfile {
  category: string | null;
  series: string | null;
  tone: string | null;
  followers: number | null;
}

export interface PublishChannel extends ChannelProfile {
  id: string;
  platform: Platform;
  name: string;
  account: string | null;
  status: ChannelStatus;
  archivedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface ChannelOverview extends PublishChannel {
  pending: number;
  ready: number;
  published: number;
  measured: number;
  views: number;
  clicks: number;
  orders: number;
  revenue: number;
  lastPostedAt: string | null;
  topHook: { publicationId: string; text: string; views: number; clicks: number; completionRate: number | null } | null;
}

export const PUBLISH_STATUS_LABEL: Record<PublishStatus, string> = {
  queued: 'Chờ đăng',
  uploading: 'Đang đăng',
  needs_confirmation: 'Chờ xác nhận',
  published: 'Đã đăng',
  failed: 'Lỗi',
};

/** Một video đã render xong (status ready) trong hàng đợi đăng. */
export interface PublishQueueItem {
  videoId: string;
  channelId: string | null;
  channelName: string | null;
  versionId: string;
  productId: string;
  productName: string;
  affiliateUrl: string;
  caption: string;
  hashtags: string[];
  /** URL mp4 bản final; null nếu chưa render xong. */
  videoUrl: string | null;
  postedCount: number;
  updatedAt: string;
}

/** Một lần đăng (thành công, đang chạy hoặc lỗi). */
export interface PublicationItem {
  id: string;
  videoId: string;
  platform: Platform;
  channelId: string | null;
  channelName: string | null;
  account: string | null;
  status: PublishStatus;
  caption: string | null;
  url: string | null;
  error: string | null;
  postedAt: string | null;
  createdAt: string;
  productName: string;
}

/** Một tiêu chí khi chấm điểm gợi ý; matched=false là điểm trừ (vd. vượt giá). */
export interface SuggestionReason {
  label: string;
  matched: boolean;
}

/** Sản phẩm được gợi ý cho một kênh, kèm điểm phù hợp (0–100) và lý do. */
export interface ProductSuggestion {
  product: LibraryProduct;
  score: number;
  reasons: SuggestionReason[];
}
/** Một lần đo hiệu quả của bài đăng. */
export interface MetricSnapshot {
  id: string;
  checkpoint: '1h' | '24h' | '7d' | 'manual';
  takenAt: string;
  views: number;
  clicks: number;
  orders: number;
  revenue: number | null;
  completionRate: number | null;
}

export interface PublicationMetricItem {
  publicationId: string;
  videoId: string;
  platform: Platform;
  channelId: string | null;
  channelName: string | null;
  caption: string | null;
  url: string | null;
  postedAt: string | null;
  latest: MetricSnapshot | null;
}

export interface MetricsSummary {
  publications: number;
  measured: number;
  views: number;
  clicks: number;
  orders: number;
  revenue: number;
}

export interface MetricsOverview {
  summary: MetricsSummary;
  publications: PublicationMetricItem[];
  pagination?: Pagination;
}
/** Video đã đăng trên Page Facebook (Graph API `/{page-id}/videos`). */
export interface FacebookPageVideo {
  id: string;
  description: string | null;
  createdAt: string | null;
  url: string;
}
/** Sự kiện SSE từ `/api/events` (worker/API phát qua Postgres NOTIFY). */
export type RealtimeEvent =
  | { type: 'video'; workspaceId: string; videoId: string; status: VideoStatus; versionId?: string | null }
  | { type: 'publication'; workspaceId: string; publicationId: string; videoId: string; status: PublishStatus };
