// Thư viện font/nhạc cho editor (Phase 1). Key khớp spec ở packages/core/src/spec/schema.ts.
import { MUSIC_TRACK_IDS, TEXT_FONTS, type MusicTrackId, type OutputSize, type TextFont, type VideoEdit } from '~/types';

export type FontGroup = 'Sans' | 'Serif' | 'Script';

export interface FontOption {
  key: TextFont;
  label: string;
  /** CSS font-family dùng cho preview; render sẽ ánh xạ sang file font. */
  stack: string;
  group: FontGroup;
}

export const FONT_OPTIONS: readonly FontOption[] = [
  { key: 'be-vietnam', label: 'Be Vietnam Pro', stack: "'Be Vietnam Pro', Inter, sans-serif", group: 'Sans' },
  { key: 'montserrat', label: 'Montserrat', stack: 'Montserrat, Inter, sans-serif', group: 'Sans' },
  { key: 'nunito', label: 'Nunito', stack: 'Nunito, Inter, sans-serif', group: 'Sans' },
  { key: 'oswald', label: 'Oswald', stack: "Oswald, 'Be Vietnam Pro', sans-serif", group: 'Sans' },
  { key: 'playfair', label: 'Playfair Display', stack: "'Playfair Display', Georgia, serif", group: 'Serif' },
  { key: 'lora', label: 'Lora', stack: 'Lora, Georgia, serif', group: 'Serif' },
  { key: 'dancing', label: 'Dancing Script', stack: "'Dancing Script', cursive", group: 'Script' },
];

export const FONT_GROUPS: readonly FontGroup[] = ['Sans', 'Serif', 'Script'];

export const FONT_GROUP_LABEL: Record<FontGroup, string> = {
  Sans: 'Không chân',
  Serif: 'Có chân',
  Script: 'Viết tay',
};

export const FONT_STACK = Object.fromEntries(FONT_OPTIONS.map((font) => [font.key, font.stack])) as Record<TextFont, string>;

export const TEXT_SIZE_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 28, label: 'Nhỏ' },
  { value: 36, label: 'Vừa' },
  { value: 48, label: 'Lớn' },
  { value: 64, label: 'Rất lớn' },
];

export const TEXT_COLOR_PRESETS = ['#ffffff', '#ffe08a', '#ff6b5e', '#c9382a', '#4f8a58', '#111111'] as const;

export const TEXT_POSITION_LABEL = { top: 'Trên', center: 'Giữa', bottom: 'Dưới' } as const;

export const OUTPUT_SIZE_LABEL: Record<OutputSize, string> = {
  '9:16': 'Dọc 9:16 · 1080×1920',
  '16:9': 'Ngang 16:9 · 1920×1080',
  '1:1': 'Vuông 1:1 · 1080×1080',
  '4:5': 'Dọc 4:5 · 1080×1350',
};

export const OUTPUT_SIZE_ASPECT: Record<OutputSize, string> = {
  '9:16': '9 / 16',
  '16:9': '16 / 9',
  '1:1': '1 / 1',
  '4:5': '4 / 5',
};

/** Tỉ lệ rộng/cao dạng số để tính khung nội dung vừa khung preview cố định. */
export const OUTPUT_SIZE_RATIO: Record<OutputSize, number> = {
  '9:16': 9 / 16,
  '16:9': 16 / 9,
  '1:1': 1,
  '4:5': 4 / 5,
};

/** Gợi ý nền tảng phù hợp với từng tỉ lệ khung. */
export const OUTPUT_SIZE_PLATFORM_HINT: Record<OutputSize, string> = {
  '9:16': 'TikTok Reel · Facebook Reel · Instagram Reels · YouTube Shorts',
  '16:9': 'YouTube · Facebook Video · Website',
  '1:1': 'Instagram Feed · Facebook Feed',
  '4:5': 'Instagram Feed dọc · Facebook Feed dọc',
};

/**
 * Kích thước nội dung lớn nhất vừa khung cha mà vẫn giữ đúng tỉ lệ.
 * Dùng cho preview: khung ngoài cố định, chỉ khung nội dung đổi theo tỉ lệ xuất.
 */
export function fitAspect(
  containerWidth: number,
  containerHeight: number,
  ratio: number,
): { width: number; height: number } {
  if (containerWidth <= 0 || containerHeight <= 0 || ratio <= 0) return { width: 0, height: 0 };
  if (containerWidth / containerHeight > ratio) {
    return { width: containerHeight * ratio, height: containerHeight };
  }
  return { width: containerWidth, height: containerWidth / ratio };
}

/**
 * Bề rộng khung xem trước: giới hạn theo bề rộng và theo chiều cao viewport còn lại,
 * để toàn bộ video vừa màn hình, không phải cuộn lên xuống.
 */
export const OUTPUT_SIZE_MAX_WIDTH: Record<OutputSize, string> = {
  '9:16': 'min(100%, 360px, max(160px, calc((100vh - 500px) * 0.5625)))',
  '16:9': 'min(100%, 600px)',
  '1:1': 'min(100%, 460px, max(200px, calc(100vh - 500px)))',
  '4:5': 'min(100%, 400px, max(200px, calc((100vh - 500px) * 0.8)))',
};

export type MusicGenre = 'lofi' | 'edm' | 'cinematic' | 'acoustic';

export const MUSIC_GENRE_LABEL: Record<MusicGenre, string> = {
  lofi: 'Lo-fi',
  edm: 'EDM',
  cinematic: 'Cinematic',
  acoustic: 'Acoustic',
};

export const MUSIC_GENRES = Object.keys(MUSIC_GENRE_LABEL) as MusicGenre[];

export interface MusicTrackOption {
  id: MusicTrackId;
  name: string;
  genre: MusicGenre;
  duration: number;
}

export const MUSIC_TRACKS: readonly MusicTrackOption[] = [
  { id: 'lofi-sunset', name: 'Sunset Study', genre: 'lofi', duration: 92 },
  { id: 'lofi-rain', name: 'Rainy Window', genre: 'lofi', duration: 108 },
  { id: 'edm-pulse', name: 'Pulse', genre: 'edm', duration: 84 },
  { id: 'edm-night', name: 'Night Drive', genre: 'edm', duration: 96 },
  { id: 'cinematic-rise', name: 'Rise', genre: 'cinematic', duration: 110 },
  { id: 'cinematic-soft', name: 'Soft Light', genre: 'cinematic', duration: 120 },
  { id: 'acoustic-morning', name: 'Morning Coffee', genre: 'acoustic', duration: 88 },
  { id: 'acoustic-drive', name: 'Open Road', genre: 'acoustic', duration: 102 },
];

/** Soundtrack options theo thể loại đang chọn. */
export function tracksForGenre(genre: MusicGenre): MusicTrackOption[] {
  return MUSIC_TRACKS.filter((track) => track.genre === genre);
}

export function findMusicTrack(id: MusicTrackId | ''): MusicTrackOption | undefined {
  return MUSIC_TRACKS.find((track) => track.id === id);
}

/** Dùng làm giá trị mặc định ổn định (tránh tạo object mới mỗi render → watch reset). */
export const EMPTY_EDIT: VideoEdit = { textLayers: [], audioTracks: [], outputSize: '9:16' };

/** Kiểm tra key font có trong thư viện không (dữ liệu cũ có thể thiếu). */
export function isTextFont(value: string): value is TextFont {
  return (TEXT_FONTS as readonly string[]).includes(value);
}

/** Kiểm tra track có trong thư viện không. */
export function isMusicTrackId(value: string): value is MusicTrackId {
  return (MUSIC_TRACK_IDS as readonly string[]).includes(value);
}
