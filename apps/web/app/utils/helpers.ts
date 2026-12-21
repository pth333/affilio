// Các hàm dùng lại nhiều nơi — gom vào một file (quy ước repo). Nuxt tự import, không cần `import`.
import axios from 'axios';
import { VIDEO_STATUSES } from '~/types';
import type { ChannelProfile, LibraryProduct, ProductSuggestion, Scene, SceneTiming, ScriptListItem, ScriptTemplate, SuggestionReason, VideoStatus } from '~/types';

const LOCALE = 'vi-VN';

// ───────────── Số & tiền ─────────────

/** 3842 → "3.842" */
export function formatNumber(value: number): string {
  return new Intl.NumberFormat(LOCALE).format(value);
}

/** 128500 → "128,5K"; 2400000 → "2,4M" */
export function formatCompact(value: number): string {
  if (Math.abs(value) < 1000) return formatNumber(value);
  const units = [
    { v: 1e9, s: 'B' },
    { v: 1e6, s: 'M' },
    { v: 1e3, s: 'K' },
  ];
  const unit = units.find((u) => Math.abs(value) >= u.v) ?? { v: 1e3, s: 'K' };
  return `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(value / unit.v)}${unit.s}`;
}

/** 289000 → "289.000đ" */
export function formatCurrency(value: number): string {
  return `${formatNumber(value)}đ`;
}

/** 76.8 → "76,8%"; signed=true: 24.6 → "+24,6%" */
export function formatPercent(value: number, signed = false): string {
  const text = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(value);
  return `${signed && value > 0 ? '+' : ''}${text}%`;
}

/** Giới hạn trong [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ───────────── Ngày giờ ─────────────

/** "Thứ hai, 18 tháng 5, 2026" */
export function formatLongDate(date: Date = new Date()): string {
  const text = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** ISO string/Date → "09:15 21/11/2026" */
export function formatDateTime(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(LOCALE, { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Lời chào theo giờ trong ngày. */
export function getGreetingByHour(date: Date = new Date()): string {
  const h = date.getHours();
  if (h < 11) return 'Chào buổi sáng';
  if (h < 14) return 'Chào buổi trưa';
  if (h < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

// ───────────── Chuỗi ─────────────

/** "Minh Anh" → "MA"; "Góc Công Nghệ" (max=1) → "G" */
export function getInitials(name: string, max = 2): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, max)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
}

// ───────────── Gợi ý sản phẩm theo kênh ─────────────

/** "Đồ công nghệ dưới 300K" → 300000; "dưới 1,5tr" → 1500000; không có mức giá → null. */
export function parseMaxPrice(text: string): number | null {
  const match = /(?:dưới|<)\s*(\d+(?:[.,]\d+)?)\s*(k|nghìn|tr|triệu)?/iu.exec(text);
  if (!match?.[1]) return null;
  const value = Number(match[1].replace(',', '.'));
  const unit = match[2]?.toLowerCase();
  const multiplier = unit === 'k' || unit === 'nghìn' ? 1_000 : unit === 'tr' || unit === 'triệu' ? 1_000_000 : 1;
  return Number.isFinite(value) ? value * multiplier : null;
}

/**
 * Chấm điểm sản phẩm theo định hướng kênh: cùng ngành hàng (bắt buộc), giá nằm trong mức của series, đã có clip.
 * Trả về danh sách giảm dần theo điểm; sản phẩm khác ngành bị loại.
 */
export function suggestProductsForChannel(channel: ChannelProfile, products: readonly LibraryProduct[]): ProductSuggestion[] {
  if (!channel.category) return [];
  const category = channel.category.toLocaleLowerCase('vi');
  const maxPrice = parseMaxPrice(channel.series ?? '');
  return products
    .filter((product) => product.category.toLocaleLowerCase('vi') === category)
    .map((product) => {
      let score = 60;
      const reasons: SuggestionReason[] = [{ label: 'Đúng ngành hàng', matched: true }];
      if (maxPrice !== null) {
        if (product.price <= maxPrice) {
          score += 25;
          reasons.push({ label: `Trong mức ${formatCurrency(maxPrice)}`, matched: true });
        } else {
          reasons.push({ label: `Vượt mức ${formatCurrency(maxPrice)}`, matched: false });
        }
      } else {
        score += 10;
      }
      if (product.hasClip) {
        score += 15;
        reasons.push({ label: 'Có clip sẵn', matched: true });
      }
      return { product, score: Math.min(score, 100), reasons };
    })
    .sort((a, b) => b.score - a.score || a.product.price - b.product.price);
}

// ───────────── Tệp người dùng tải lên ─────────────

/** 1536 → "1,5 KB"; 12_582_912 → "12 MB". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(value)} ${units[unit] ?? 'B'}`;
}

/** Kiểm tra file là ảnh (dựa trên MIME). */
export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/');
}

/** Kiểm tra file là video (dựa trên MIME). */
export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/');
}

/** Đọc file thành data URL để xem trước; từ chối khi trình duyệt không đọc được. */
export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Không đọc được tệp')));
    reader.onerror = () => reject(reader.error ?? new Error('Không đọc được tệp'));
    reader.readAsDataURL(file);
  });
}

// ───────────── Cảnh video ─────────────

/** Nhãn tiếng Việt cho vai trò cảnh trong spec. */
export function sceneLabel(scene: { role: string; title?: string | undefined }): string {
  if (scene.role === 'story') return scene.title || 'Cảnh truyện';
  return SCENE_ROLE_LABEL[scene.role] ?? scene.role;
}

export const SCENE_ROLE_LABEL: Record<string, string> = {
  hook: 'Mở đầu',
  intro: 'Giới thiệu',
  problem: 'Vấn đề',
  benefit: 'Lợi ích',
  demo: 'Demo',
  proof: 'Minh chứng',
  compare: 'So sánh',
  cta: 'Kết bài',
};

/** Hiệu ứng chuyển động có thể chọn cho một cảnh; khớp `MOTIONS` bên @affilio/core. */
export const MOTION_OPTIONS = ['static', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right'] as const;

/** Nhãn tiếng Việt cho hiệu ứng chuyển động. */
export const MOTION_LABEL: Record<string, string> = {
  static: 'Không hiệu ứng',
  zoom_in: 'Zoom in',
  zoom_out: 'Zoom out',
  pan_left: 'Pan trái',
  pan_right: 'Pan phải',
};

/** Giọng đọc có sẵn cho định dạng kịch bản; khớp provider `edge` của template trong core. */
export const TEMPLATE_VOICES = [
  { provider: 'edge', name: 'vi-VN-HoaiMyNeural', language: 'vi-VN', label: 'Nữ - HoaiMy' },
  { provider: 'edge', name: 'vi-VN-NamMinhNeural', language: 'vi-VN', label: 'Nam - NamMinh' },
] as const;

/** "vi-VN-HoaiMyNeural" → "Nữ — HoaiMy"; giọng lạ (chưa khai báo) thì giữ nguyên tên. */
export function templateVoiceLabel(name: string): string {
  return TEMPLATE_VOICES.find((voice) => voice.name === name)?.label ?? name;
}

/** Nhãn giọng ngắn cho select: "Nữ - Neural2 A (Cloud)" → "Nữ · Neural2 A". */
export function shortVoiceLabel(label: string): string {
  return label
    .replace(/\s*\(Cloud\)\s*/gi, '')
    .replace(/^Nữ\s*-\s*/, 'Nữ · ')
    .replace(/^Nam\s*-\s*/, 'Nam · ')
    .trim();
}

/** Bước worker bị lỗi → tiếng Việt cho người dùng. */
export const VIDEO_FAILED_STEP_LABEL: Record<string, string> = {
  queued: 'xếp hàng xử lý',
  drafting: 'viết kịch bản',
  auto_check: 'kiểm tra nội dung',
  image_quality: 'kiểm tra chất lượng ảnh AI',
  previewing: 'dựng bản xem trước',
  rendering: 'dựng video',
  revising: 'AI sửa cảnh',
  publishing: 'đăng tải',
};

export function videoFailedStepLabel(step: string | null | undefined): string {
  return step ? (VIDEO_FAILED_STEP_LABEL[step] ?? 'xử lý video') : 'xử lý video';
}

export function cloudflareQuotaMessage(reason: string | null | undefined): string | null {
  if (!reason || !/daily free allocation of [\d,.]+\s+neurons/i.test(reason)) return null;
  return 'Cloudflare AI đã hết hạn mức miễn phí trong ngày. Vui lòng thử lại khi hạn mức được cấp lại.';
}

/**
 * Lỗi kỹ thuật từ worker (Cloudflare/AI/ffmpeg…) → câu người dùng hiểu được.
 * Chi tiết gốc vẫn nằm trong log/DB để kỹ thuật tra cứu.
 */
export function videoErrorMessage(reason: string | null | undefined, step?: string | null): string {
  if (reason && /^Ảnh AI cảnh \d+:/.test(reason)) return reason;
  const quotaMessage = cloudflareQuotaMessage(reason);
  if (quotaMessage) return quotaMessage;
  if (step === 'drafting') return 'AI chưa viết được kịch bản. Bạn có thể thử tạo lại video.';
  const raw = (reason ?? '').toLowerCase();
  if (!raw) return 'Video chưa xử lý xong. Bạn thử duyệt lại video.';
  if (raw.includes('multipart') || raw.includes('aierror') || raw.includes('cloudflare') || raw.includes('bad input')) {
    return 'Dịch vụ tạo nội dung AI tạm thời gặp lỗi. Bạn thử duyệt lại video; nếu vẫn lỗi, thử lại sau ít phút.';
  }
  if (raw.includes('timeout') || raw.includes('timed out') || raw.includes('etimedout')) {
    return 'Quá trình dựng video mất quá lâu nên bị dừng. Bạn thử duyệt lại video.';
  }
  if (raw.includes('tts') || raw.includes('voice') || raw.includes('audio')) {
    return 'Không tạo được giọng đọc cho video. Bạn thử duyệt lại; nếu vẫn lỗi, kiểm tra giọng đọc đã chọn.';
  }
  if (raw.includes('storage') || raw.includes(' r2') || raw.includes('upload') || raw.includes('s3')) {
    return 'Không lưu được tệp video. Bạn thử duyệt lại; nếu vẫn lỗi, thử lại sau ít phút.';
  }
  if (raw.includes('ffmpeg') || raw.includes('codec') || raw.includes('render')) {
    return 'Không dựng được video từ nội dung hiện tại. Bạn thử duyệt lại; nếu vẫn lỗi, kiểm tra ảnh hoặc clip của các cảnh.';
  }
  return 'Video gặp lỗi trong quá trình xử lý. Bạn thử duyệt lại video; nếu vẫn lỗi, liên hệ hỗ trợ.';
}

/** Khung cảnh mặc định cho định dạng mới: mở đầu → lợi ích → kêu gọi. */
export const DEFAULT_TEMPLATE_SCENES = [
  { role: 'hook', brief: 'Nêu đúng nỗi đau hoặc mong muốn của người xem', motion: '' },
  { role: 'benefit', brief: 'Điểm mạnh chính, càng cụ thể càng tốt', motion: '' },
  { role: 'cta', brief: 'Mời bấm link ở bio, nhắc ưu đãi nếu có', motion: '' },
] as const;

/** Nhãn tiếng Việt cho luật kiểm tra tự động của worker. */
export const CHECK_RULE_LABEL: Record<string, string> = {
  duration_range: 'Độ dài video',
  affiliate_link: 'Link affiliate',
  ai_label: 'Nhãn nội dung AI',
  no_overclaim: 'Không cam kết quá đà',
  product_image_owner: 'Ảnh đúng sản phẩm',
  mascot_within_scene: 'Mascot trong cảnh',
  ai_clip_limit: 'Giới hạn clip AI',
};

/** Luật thuộc về dữ liệu sản phẩm (link, ảnh): sửa lời thoại không qua được, phải bổ sung ở trang Sản phẩm. */
export const PRODUCT_DATA_RULES: readonly string[] = ['affiliate_link', 'product_image_owner'];

// ───────────── Kịch bản ─────────────

/** Khớp `SCRIPT_NARRATION_MAX` bên @affilio/core. */
export const SCRIPT_NARRATION_MAX = 400;

/** Tóm tắt định dạng: Mở đầu → Vấn đề → Lợi ích → Kêu gọi. */
export function templateOutline(template: Pick<ScriptTemplate, 'content'>): string {
  return template.content.scenes.map((scene) => SCENE_ROLE_LABEL[scene.role] ?? scene.role).join(' → ');
}

/** Kịch bản AI vừa viết, chưa ai sửa hay dùng tạo video → gắn nhãn "Mới" để người dùng biết cần xem. */
export function isNewScript(item: Pick<ScriptListItem, 'origin' | 'status' | 'currentSource' | 'videoCount'>): boolean {
  return item.origin === 'ai' && item.status === 'ready' && item.currentSource === 'ai_draft' && item.videoCount === 0;
}

/** Nhãn lịch sử duyệt. */
export const REVIEW_DECISION_LABEL: Record<string, string> = {
  approve: 'Đã duyệt',
  reject: 'Đã từ chối',
  needs_changes: 'Yêu cầu sửa',
};

/** Ước tính thời lượng cảnh (giây) khi chưa có TTS — khớp 15 ký tự/giây bên @affilio/core. */
export function estimateSceneSeconds(scene: Pick<Scene, 'narration' | 'duration' | 'voice'>): number {
  if (scene.duration != null) return scene.duration;
  const rate = scene.voice?.rate && scene.voice.rate > 0 ? scene.voice.rate : 1;
  return Math.max(1.5, scene.narration.length / 15 / rate);
}

const IMAGE_PROMPT_CONTEXT = ' | Ngữ cảnh lời thoại: ';

/**
 * Ghép prompt ảnh AI từ prompt cũ + lời thoại vừa sửa.
 * Bỏ phần ngữ cảnh của lần trước để prompt không dài dần sau mỗi lần lưu.
 */
export function buildSceneImagePrompt(narration: string, basePrompt?: string | null): string {
  const base =
    basePrompt?.split(IMAGE_PROMPT_CONTEXT)[0]?.trim() || 'Ảnh minh họa cho video bán hàng, phong cách chân thực';
  const context = narration.trim();
  if (!context) return base.slice(0, 1024);
  const suffix = `${IMAGE_PROMPT_CONTEXT}${context}`;
  const room = Math.max(0, 1024 - suffix.length);
  return `${base.slice(0, room)}${suffix}`.slice(0, 1024);
}

/** 76 → "1:16"; 3.4 → "0:03". */
export function formatTimecode(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export interface SceneTimelineItem {
  scene: Scene;
  index: number;
  start: number;
  seconds: number;
}

/** Dựng timeline: mỗi cảnh có mốc bắt đầu và thời lượng ước tính (dùng chung timeline + danh sách cảnh). */
export function buildSceneTimeline(
  scenes: readonly Scene[],
  timings?: readonly SceneTiming[] | null,
): SceneTimelineItem[] {
  const byId = new Map((timings ?? []).map((timing) => [timing.sceneId, timing]));
  let cursor = 0;
  return scenes.map((scene, index) => {
    const timing = byId.get(scene.id);
    const seconds = timing?.duration ?? estimateSceneSeconds(scene);
    const start = timing?.start ?? cursor;
    const item = { scene, index, start, seconds };
    cursor = start + seconds;
    return item;
  });
}

// ───────────── Bộ lọc video theo URL ─────────────

/**
 * Đọc `?status=` của route: trả về '' (tất cả trạng thái) khi thiếu, không phải chuỗi,
 * hoặc giá trị không nằm trong danh sách trạng thái video.
 */
export function parseVideoStatusQuery(value: unknown): VideoStatus | '' {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' && (VIDEO_STATUSES as readonly string[]).includes(text) ? (text as VideoStatus) : '';
}

// ───────────── Màu nhấn ─────────────

/** Bảng màu nhấn ấm, lấy xoay vòng theo tên để sản phẩm/kênh mới luôn có màu ổn định. */
const ACCENT_COLORS = ['#c9382a', '#4f8a58', '#cf7c2e', '#3f6f9e', '#8a5a3c', '#7a6a58'] as const;

/** "Quạt mini Jisulife" → một màu trong ACCENT_COLORS (cùng tên luôn ra cùng màu). */
export function pickAccentColor(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return ACCENT_COLORS[hash % ACCENT_COLORS.length] ?? ACCENT_COLORS[0];
}

// ───────────── Bảng dữ liệu (Nuxt UI UTable) ─────────────

/**
 * Giao diện dùng chung cho các bảng UTable: khớp lưới, khoảng cách và màu với thiết kế kem/đỏ.
 * Truyền qua prop `:ui`; chỗ nào cần khác thì spread rồi ghi đè khoá tương ứng.
 */
export const TABLE_UI = {
  root: 'relative overflow-x-auto',
  base: 'w-full border-collapse',
  thead: 'border-b border-line',
  tbody: 'divide-y divide-line',
  th: 'px-5 py-3 text-[0.78rem] font-semibold tracking-[0.05em] text-muted uppercase',
  td: 'px-5 py-3 align-top whitespace-normal text-fg',
  separator: 'hidden',
  empty: 'px-5 py-12',
} as const;

// ───────────── Trình duyệt ─────────────

/** Sao chép vào clipboard; trả về false nếu trình duyệt không cho phép. */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!navigator.clipboard) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    console.warn('[copyToClipboard] bị trình duyệt chặn', err);
    return false;
  }
}

// ───────────── Lỗi ─────────────

/** Rút ra câu thông báo lỗi hiển thị được cho người dùng (API đã ẩn chi tiết nội bộ). */
export function getErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    if (err.code === 'ECONNABORTED') return 'Máy chủ phản hồi quá lâu, vui lòng thử lại.';
    if (!err.response) return 'Không kết nối được máy chủ. Kiểm tra mạng và thử lại.';
    const data: unknown = err.response.data;
    if (data && typeof data === 'object' && 'message' in data && typeof data.message === 'string' && data.message) {
      return data.message;
    }
    if (err.response.status >= 500) return 'Máy chủ đang gặp sự cố, vui lòng thử lại sau.';
    if (err.response.status === 404) return 'Không tìm thấy dữ liệu yêu cầu.';
    if (err.response.status === 401 || err.response.status === 403) return 'Bạn không có quyền thực hiện thao tác này.';
  }
  return err instanceof Error && err.message ? err.message : 'Lỗi không xác định';
}
/** Link bài đăng luôn là URL tuyệt đối: Graph có thể trả `/reel/<id>/` (thiếu host → thành localhost). */
export function externalUrl(url: string | null | undefined): string | null {
  const raw = (url ?? '').trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/')) return 'https://www.facebook.com' + raw;
  return 'https://www.facebook.com/' + raw;
}
