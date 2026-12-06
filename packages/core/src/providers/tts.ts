import type { ProviderResult } from '#src/providers/index.ts';
import { EdgeTts } from '#src/providers/tts-edge.ts';

/**
 * TTS (chuyển lời thoại thành giọng đọc).
 * - `EdgeTts`: Edge Read Aloud — nhiều giọng tiếng Việt (nữ/nam), miễn phí, không cần key; đọc `voice.name`.
 * - `GoogleTts`: endpoint công khai của Google Translate (miễn phí, không cần key) — chỉ một giọng/ngôn ngữ.
 * - `StubTts`: tạo WAV im lặng đúng độ dài ước tính — luôn chạy được khi offline.
 */

export interface TtsProvider {
  readonly provider: string;
  synthesize(text: string, voice: { name: string; rate: number }, signal?: AbortSignal): Promise<ProviderResult<Buffer>>;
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
const GOOGLE_TTS_CHUNK = 180;

export function splitForTts(text: string, limit: number = GOOGLE_TTS_CHUNK): string[] {
  const source = text.trim();
  if (source.length <= limit) return source ? [source] : [];

  const chunks: string[] = [];
  let rest = source;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! '), window.lastIndexOf(', '), window.lastIndexOf(' '));
    const end = cut > limit * 0.4 ? cut + 1 : limit;
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter((chunk) => chunk.length > 0);
}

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

  async synthesize(text: string, _voice: { name: string; rate: number }, signal?: AbortSignal): Promise<ProviderResult<Buffer>> {
    const chunks = splitForTts(text);
    const parts: Buffer[] = [];
    for (const chunk of chunks) {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(this.language)}&q=${encodeURIComponent(chunk)}`;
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

/** `auto` = Edge (nhiều giọng) → Google → im lặng; `edge`/`google` ép dùng đúng provider đó trước. */
export interface CreateTtsOptions {
  mode?: 'auto' | 'edge' | 'google' | 'stub';
  language?: string;
}

export function createTts(options: CreateTtsOptions = {}): TtsProvider {
  const mode = options.mode ?? 'auto';
  if (mode === 'stub') return new StubTts();
  const google = new GoogleTts({ ...(options.language ? { language: options.language } : {}) });
  if (mode === 'google') return new FallbackTts(google, new StubTts());
  // Edge là provider chính vì mới chọn được giọng theo template; lỗi mạng thì vẫn có tiếng (Google) rồi mới tới im lặng.
  return new FallbackTts(new EdgeTts(), new FallbackTts(google, new StubTts()));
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

  async synthesize(text: string, voice: { name: string; rate: number }, signal?: AbortSignal): Promise<ProviderResult<Buffer>> {
    try {
      return await this.primary.synthesize(text, voice, signal);
    } catch {
      return this.fallback.synthesize(text, voice, signal);
    }
  }
}
