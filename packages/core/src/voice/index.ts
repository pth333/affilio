import { sha256, stableStringify } from '#src/spec/hash.ts';

/**
 * Danh mục giọng đọc dùng chung cho template/spec và UI. Đây là *nguồn dữ liệu* về giọng:
 * spec cảnh lưu `voice.name` + `voice.language`, provider TTS chỉ đọc các giá trị này,
 * biến môi trường chỉ còn là fallback cho trường hợp người dùng chưa chọn gì.
 */

/** Chữ ký chuẩn hoá của một lựa chọn giọng — dùng để so sánh "đổi giọng có thật sự khác không". */
export function voiceSignature(voice: {
  provider: string;
  name: string;
  language?: string | undefined;
  rate?: number | undefined;
}): string {
  return sha256(
    stableStringify({
      provider: voice.provider,
      name: voice.name,
      language: voice.language ?? null,
      rate: voice.rate ?? 1,
    }),
  );
}

export type VoiceGender = 'female' | 'male';

export interface VoiceOption {
  /** Provider sở hữu giọng: `google-cloud` hoặc `edge`. */
  provider: string;
  /** Tên giọng đúng như provider yêu cầu. */
  name: string;
  /** Mã ngôn ngữ BCP-47, vd. `vi-VN`. */
  language: string;
  gender: VoiceGender;
  label: string;
}

export const VOICE_CATALOG: readonly VoiceOption[] = [
  { provider: 'google-cloud', name: 'vi-VN-Neural2-A', language: 'vi-VN', gender: 'female', label: 'Nữ - Neural2 A (Cloud)' },
  { provider: 'google-cloud', name: 'vi-VN-Neural2-D', language: 'vi-VN', gender: 'male', label: 'Nam - Neural2 D (Cloud)' },
  { provider: 'google-cloud', name: 'vi-VN-Wavenet-A', language: 'vi-VN', gender: 'female', label: 'Nữ - WaveNet A (Cloud)' },
  { provider: 'google-cloud', name: 'vi-VN-Wavenet-D', language: 'vi-VN', gender: 'male', label: 'Nam - WaveNet D (Cloud)' },
  { provider: 'google-cloud', name: 'vi-VN-Standard-A', language: 'vi-VN', gender: 'female', label: 'Nữ - Standard A (Cloud)' },
  { provider: 'google-cloud', name: 'vi-VN-Standard-B', language: 'vi-VN', gender: 'male', label: 'Nam - Standard B (Cloud)' },
  { provider: 'edge', name: 'vi-VN-HoaiMyNeural', language: 'vi-VN', gender: 'female', label: 'Nữ - HoaiMy (Edge)' },
  { provider: 'edge', name: 'vi-VN-NamMinhNeural', language: 'vi-VN', gender: 'male', label: 'Nam - NamMinh (Edge)' },
];

/** Giọng Edge đang được template cũ lưu. */
const EDGE_GENDER: Record<string, VoiceGender> = {
  'vi-VN-HoaiMyNeural': 'female',
  'vi-VN-NamMinhNeural': 'male',
};

export function voiceOption(name: string | undefined): VoiceOption | undefined {
  const raw = (name ?? '').trim();
  return raw ? VOICE_CATALOG.find((voice) => voice.name === raw) : undefined;
}

/** Suy giới tính từ tên giọng (catalog trước, rồi tên Edge cũ, rồi chuỗi `nam`). */
export function voiceGenderOf(name: string | undefined): VoiceGender | undefined {
  const option = voiceOption(name);
  if (option) return option.gender;
  const raw = (name ?? '').trim();
  if (EDGE_GENDER[raw]) return EDGE_GENDER[raw];
  const lower = raw.toLowerCase();
  if (lower.includes('namminh') || lower.includes('nam')) return 'male';
  if (lower.includes('hoaimy') || lower.includes('nữ') || lower.includes('nu')) return 'female';
  return undefined;
}

/** Các giọng thuộc một provider (dùng cho dropdown khi biết provider đang bật). */
export function voicesForProvider(provider: string): readonly VoiceOption[] {
  const list = VOICE_CATALOG.filter((voice) => voice.provider === provider);
  return list.length > 0 ? list : VOICE_CATALOG;
}

export interface ResolvedVoice {
  name: string;
  language: string;
}

/**
 * Chọn giọng thực tế cho provider đang bật từ lựa chọn trong spec/template:
 * - giọng cùng provider → dùng nguyên;
 * - giọng provider khác → map theo giới tính sang giọng tương ứng của provider (đổi hạ tầng vẫn giữ nam/nữ);
 * - không nhận ra → giữ tên gốc (provider tự xử lý/fallback).
 */
export function resolveVoiceForProvider(
  provider: string,
  requested: { name: string; language?: string | undefined },
): ResolvedVoice {
  const option = voiceOption(requested.name);
  const language = requested.language ?? option?.language ?? 'vi-VN';
  if (!option || option.provider === provider || provider === 'google' || provider === 'stub') {
    return { name: requested.name, language };
  }
  const sameGender = voicesForProvider(provider).find((voice) => voice.gender === option.gender);
  return { name: sameGender?.name ?? requested.name, language: sameGender?.language ?? language };
}
