import type { ProviderResult } from '#src/providers/index.ts';
import { EdgeTts } from '#src/providers/tts-edge.ts';
import { GoogleCloudTts, type GoogleCloudTtsOptions } from '#src/providers/tts-google-cloud.ts';

/**
 * TTS (chuyển lời thoại thành giọng đọc).
 * - `EdgeTts`: Edge Read Aloud — nhiều giọng tiếng Việt (nữ/nam), miễn phí, không cần key; đọc `voice.name`.
 * - `GoogleTts`: endpoint công khai của Google Translate (miễn phí, không cần key) — chỉ một giọng/ngôn ngữ.
 * - `StubTts`: tạo WAV im lặng đúng độ dài ước tính — luôn chạy được khi offline.
 */

export interface TtsVoice {
  name: string;
  rate: number;
  /** Ngôn ngữ BCP-47 lấy từ spec/template; provider dùng làm nguồn chính, env chỉ fallback. */
  language?: string;
}

export interface TtsProvider {
  readonly provider: string;
  synthesize(text: string, voice: TtsVoice, signal?: AbortSignal): Promise<ProviderResult<Buffer>>;
}

/** Số ký tự mỗi giây khi ước lượng độ dài (tiếng Việt đọc chậm hơn tiếng Anh). */
const CHARS_PER_SECOND = 14;

export function estimateSpeechSeconds(text: string): number {
  return Math.min(60, Math.max(1, Math.round((text.trim().length / CHARS_PER_SECOND) * 10) / 10));
}

/** WAV 16-bit mono 16 kHz chứa toàn số 0 — dùng làm giọng đọc giả khi offline. */
function silentWav(seconds: number): Buffer {
  const sampleRate = 16_000;
  const samples = Math.max(1, Math.round(seconds * sampleRate));
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

export class StubTts implements TtsProvider {
  readonly provider = 'stub';

  async synthesize(text: string): Promise<ProviderResult<Buffer>> {
    return { value: silentWav(estimateSpeechSeconds(text)), units: 0 };
  }
}

/** Endpoint TTS công khai giới hạn ~200 ký tự/lần → cắt theo câu rồi ghép các đoạn MP3. */
import { splitForTts } from '#src/providers/tts-split.ts';

export { splitForTts };

export interface GoogleTtsOptions {
  /** Mã ngôn ngữ của Google Translate (mặc định tiếng Việt). */
  language?: string;
  timeoutMs?: number;
}

export class GoogleTts implements TtsProvider {
  readonly provider = 'google';
  private readonly language: string;
  private readonly timeoutMs: number;

  constructor(options: GoogleTtsOptions = {}) {
    this.language = options.language ?? 'vi';
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  async synthesize(text: string, voice: TtsVoice, signal?: AbortSignal): Promise<ProviderResult<Buffer>> {
    // Ngôn ngữ lấy từ spec/template (`vi-VN` → `vi` cho endpoint translate), env chỉ là fallback.
    const language = (voice.language ?? this.language).split('-')[0] ?? this.language;
    const chunks = splitForTts(text);
    const parts: Buffer[] = [];
    for (const chunk of chunks) {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(language)}&q=${encodeURIComponent(chunk)}`;
      const timeout = AbortSignal.timeout(this.timeoutMs);
      const res = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0', accept: 'audio/mpeg' },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!res.ok) throw new Error(`Google TTS lỗi HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.byteLength === 0) throw new Error('Google TTS trả về audio rỗng');
      parts.push(bytes);
    }
    return { value: Buffer.concat(parts), units: text.length };
  }
}

/** `auto` = Cloud (nếu cấu hình) → Edge → Google → im lặng; `google-cloud` bắt buộc dùng Cloud. */
export interface CreateTtsOptions {
  mode?: 'auto' | 'edge' | 'google' | 'google-cloud' | 'stub';
  language?: string;
  /** Cấu hình Google Cloud TTS; có key/credentials thì `auto` sẽ ưu tiên Cloud. */
  googleCloud?: GoogleCloudTtsOptions;
}

export function createTts(options: CreateTtsOptions = {}): TtsProvider {
  const mode = options.mode ?? 'auto';
  if (mode === 'stub') return new StubTts();

  const google = new FallbackTts(new GoogleTts({ ...(options.language ? { language: options.language } : {}) }), new StubTts());
  const cloud = options.googleCloud && (options.googleCloud.apiKey || options.googleCloud.credentials)
    ? new GoogleCloudTts(options.googleCloud)
    : null;

  if (mode === 'google-cloud') {
    if (!cloud) {
      throw new Error('TTS_PROVIDER=google-cloud nhưng thiếu GOOGLE_TTS_API_KEY hoặc GOOGLE_TTS_CREDENTIALS');
    }
    // Chọn Cloud là chọn giọng cụ thể: lỗi thì fail rõ (activity retry), không tự đổi sang giọng Edge/Google.
    return cloud;
  }
  if (mode === 'google') return google;

  const edge = new FallbackTts(new EdgeTts(), google);
  if (mode === 'edge') return edge;
  // auto: có cấu hình Cloud thì dùng Cloud trước; lỗi mạng vẫn còn Edge/Google để render không chết.
  return cloud ? new FallbackTts(cloud, edge) : edge;
}

/** Dùng provider chính; lỗi mạng/HTTP thì dùng provider dự phòng. */
export class FallbackTts implements TtsProvider {
  constructor(
    private readonly primary: TtsProvider,
    private readonly fallback: TtsProvider,
  ) {}

  get provider(): string {
    return this.primary.provider;
  }

  async synthesize(text: string, voice: TtsVoice, signal?: AbortSignal): Promise<ProviderResult<Buffer>> {
    try {
      return await this.primary.synthesize(text, voice, signal);
    } catch {
      return this.fallback.synthesize(text, voice, signal);
    }
  }
}
