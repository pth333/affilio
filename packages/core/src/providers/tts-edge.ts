import { createRequire } from 'node:module';
import type { Readable } from 'node:stream';
import type { MsEdgeTTS as MsEdgeTtsClient, OUTPUT_FORMAT as EdgeOutputFormat } from 'msedge-tts';
import type { ProviderResult } from '#src/providers/index.ts';
import type { TtsProvider, TtsVoice } from '#src/providers/tts.ts';
import { resolveVoiceForProvider } from '#src/voice/index.ts';

// msedge-tts là CommonJS: dùng require để lấy đúng object ở runtime (Node ESM không luôn suy ra named export).
const require = createRequire(import.meta.url);
type EdgeTtsModule = {
  MsEdgeTTS: new () => MsEdgeTtsClient;
  OUTPUT_FORMAT: { AUDIO_24KHZ_48KBITRATE_MONO_MP3: EdgeOutputFormat };
};
const edgeTts = require('msedge-tts') as unknown as EdgeTtsModule;

/** Giọng Edge có sẵn cho tiếng Việt; `name` khớp đúng giá trị lưu trong template. */
export const EDGE_VI_VOICES = {
  'vi-VN-HoaiMyNeural': 'Nữ — HoaiMy',
  'vi-VN-NamMinhNeural': 'Nam — NamMinh',
} as const;

export type EdgeVoiceName = keyof typeof EDGE_VI_VOICES;
export const DEFAULT_EDGE_VOICE: EdgeVoiceName = 'vi-VN-HoaiMyNeural';

/**
 * Chuẩn hoá tên giọng về `ShortName` của Edge. Chấp nhận short name đầy đủ, hoặc chuỗi ngắn
 * ("namminh", "HoaiMy", "nữ") để spec/template cũ hoặc dữ liệu tay vẫn chạy được.
 * Không nhận dạng được thì rơi về giọng nữ mặc định thay vì lỗi.
 */
export function resolveEdgeVoice(name: string | undefined): string {
  const raw = (name ?? '').trim();
  if (raw in EDGE_VI_VOICES) return raw;
  const lower = raw.toLowerCase();
  if (lower.includes('namminh') || lower.includes('nam')) return 'vi-VN-NamMinhNeural';
  if (lower.includes('hoaimy') || lower.includes('nữ') || lower.includes('nu')) return 'vi-VN-HoaiMyNeural';
  return DEFAULT_EDGE_VOICE;
}

/** `voice.rate` (0.5–2) → phần trăm tương đối của SSML: 1 → +0%, 1.2 → +20%, 0.8 → -20%. */
export function rateToPercent(rate: number): string {
  const clamped = Math.min(2, Math.max(0.5, Number.isFinite(rate) ? rate : 1));
  const percent = Math.round((clamped - 1) * 100);
  return `${percent >= 0 ? '+' : ''}${percent}%`;
}

/** Đọc hết stream audio thành Buffer, huỷ được theo AbortSignal của activity. */
function collectStream(stream: Readable, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const cleanup = (): void => {
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = (): void => {
      cleanup();
      stream.destroy();
      reject(new Error('tổng hợp giọng đọc bị huỷ'));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    stream.on('data', (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    stream.on('end', () => {
      cleanup();
      resolve(Buffer.concat(chunks));
    });
    stream.on('error', (err: Error) => {
      cleanup();
      reject(err);
    });
  });
}

/**
 * TTS đa giọng qua Edge Read Aloud (miễn phí, không cần API key): chọn giọng theo `voice.name`
 * mà template đã lưu và áp `voice.rate`. Mạng lỗi thì `FallbackTts` rơi về Google/stub.
 */
export class EdgeTts implements TtsProvider {
  readonly provider = 'edge';

  async synthesize(text: string, voice: TtsVoice, signal?: AbortSignal): Promise<ProviderResult<Buffer>> {
    // Spec/template lưu tên giọng; nếu là giọng Cloud thì map theo giới tính sang giọng Edge tương ứng.
    const resolved = resolveVoiceForProvider('edge', voice);
    const client = new edgeTts.MsEdgeTTS();
    try {
      await client.setMetadata(resolveEdgeVoice(resolved.name), edgeTts.OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = client.toStream(text, { rate: rateToPercent(voice.rate) });
      const bytes = await collectStream(audioStream, signal);
      if (bytes.byteLength === 0) throw new Error('Edge TTS trả về audio rỗng');
      return { value: bytes, units: text.length };
    } finally {
      client.close();
    }
  }
}
