import { createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { ProviderResult } from '#src/providers/index.ts';
import { splitForTts } from '#src/providers/tts-split.ts';
import type { TtsProvider, TtsVoice } from '#src/providers/tts.ts';
import { resolveVoiceForProvider } from '#src/voice/index.ts';

/**
 * Google Cloud Text-to-Speech (API chính thức, không phải endpoint translate_tts).
 *
 * Xác thực: `GOOGLE_TTS_API_KEY` (đơn giản) hoặc service account JSON
 * (`GOOGLE_TTS_CREDENTIALS` = đường dẫn hoặc chuỗi JSON) → tự ký JWT lấy access token.
 * Giọng: template đang lưu tên Edge (`vi-VN-HoaiMyNeural`/`NamMinhNeural`) nên map sang
 * giọng Cloud cấu hình (`GOOGLE_TTS_VOICE_FEMALE`/`MALE`), hoặc nhận thẳng tên Cloud hợp lệ.
 */

export interface GoogleCloudVoices {
  female?: string;
  male?: string;
}

export interface GoogleCloudTtsOptions {
  apiKey?: string;
  /** Đường dẫn tới file service account JSON, hoặc chính nội dung JSON. */
  credentials?: string;
  language?: string;
  voices?: GoogleCloudVoices;
  timeoutMs?: number;
}

const FALLBACK_FEMALE = 'vi-VN-Neural2-A';
const FALLBACK_MALE = 'vi-VN-Neural2-D';

/** Tên giọng Edge đang lưu trong template → giới tính để chọn giọng Cloud tương ứng. */
const EDGE_VOICE_GENDER: Record<string, 'female' | 'male'> = {
  'vi-VN-HoaiMyNeural': 'female',
  'vi-VN-NamMinhNeural': 'male',
};

/** Tên giọng Cloud hợp lệ, vd. `vi-VN-Wavenet-A`, `vi-VN-Neural2-A`. */
const CLOUD_VOICE_PATTERN = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9-]+$/;

/** Quy đổi `voice.name` của spec/template sang tên giọng Google Cloud. */
export function resolveGoogleVoice(name: string | undefined, voices: GoogleCloudVoices = {}): string {
  const raw = (name ?? '').trim();
  const female = voices.female ?? FALLBACK_FEMALE;
  const male = voices.male ?? FALLBACK_MALE;

  const gender = EDGE_VOICE_GENDER[raw];
  if (gender) return gender === 'male' ? male : female;

  const lower = raw.toLowerCase();
  if (lower.includes('namminh') || lower.includes('nam')) return male;
  if (lower.includes('hoaimy') || lower.includes('nữ') || lower.includes('nu')) return female;

  // Đã là tên Cloud (không phải tên Edge) thì dùng nguyên.
  if (CLOUD_VOICE_PATTERN.test(raw) && !raw.endsWith('Neural')) return raw;
  return female;
}

/** `voice.rate` (0.5–2) → `speakingRate` hợp lệ của Cloud TTS (0.25–4). */
export function clampSpeakingRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 1;
  return Math.min(4, Math.max(0.25, Math.round(rate * 100) / 100));
}

interface ServiceAccount {
  client_email?: string;
  private_key?: string;
}

interface CloudToken {
  value: string;
  expiresAt: number;
}

/**
 * TTS Cloud: 1 request cho mỗi đoạn ≤ 4500 ký tự (giới hạn 5000 bytes/request), ghép MP3 lại.
 * Lỗi mạng/4xx ném ra để activity retry; `FallbackTts` bên ngoài quyết định có rơi về Edge/Google hay không.
 */
export class GoogleCloudTts implements TtsProvider {
  readonly provider = 'google-cloud';
  private readonly apiKey?: string;
  private readonly credentials?: string;
  private readonly language: string;
  private readonly voices: GoogleCloudVoices;
  private readonly timeoutMs: number;
  private token?: CloudToken;

  constructor(options: GoogleCloudTtsOptions = {}) {
    if (options.apiKey) this.apiKey = options.apiKey;
    if (options.credentials) this.credentials = options.credentials;
    this.language = options.language ?? 'vi-VN';
    this.voices = options.voices ?? {};
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  /** Có đủ cấu hình để gọi Cloud chưa (dùng cho chế độ `auto`). */
  get configured(): boolean {
    return Boolean(this.apiKey || this.credentials);
  }

  async synthesize(text: string, voice: TtsVoice, signal?: AbortSignal): Promise<ProviderResult<Buffer>> {
    if (!this.apiKey && !this.credentials) {
      throw new Error('chưa cấu hình Google Cloud TTS (GOOGLE_TTS_API_KEY hoặc GOOGLE_TTS_CREDENTIALS)');
    }
    // Ngôn ngữ/giọng lấy từ spec/template (BCP-47), env chỉ là fallback khi chưa có lựa chọn.
    const resolved = resolveVoiceForProvider('google-cloud', voice);
    const voiceName = resolveGoogleVoice(resolved.name, this.voices);
    const language = voice.language ?? resolved.language ?? this.language;
    const speakingRate = clampSpeakingRate(voice.rate);
    const parts: Buffer[] = [];
    for (const chunk of splitForTts(text, 4500)) {
      const res = await this.request(
        {
          input: { text: chunk },
          voice: { languageCode: language, name: voiceName },
          audioConfig: { audioEncoding: 'MP3', speakingRate, sampleRateHertz: 24_000 },
        },
        signal,
      );
      if (!res.ok) throw new Error(`Google Cloud TTS lỗi ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const json = (await res.json()) as { audioContent?: string };
      const bytes = json.audioContent ? Buffer.from(json.audioContent, 'base64') : Buffer.alloc(0);
      if (bytes.byteLength === 0) throw new Error('Google Cloud TTS trả về audio rỗng');
      parts.push(bytes);
    }
    if (parts.length === 0) throw new Error('Google Cloud TTS không có nội dung để đọc');
    return { value: Buffer.concat(parts), units: text.length };
  }

  private async request(body: unknown, signal?: AbortSignal): Promise<Response> {
    const url = new URL('https://texttospeech.googleapis.com/v1/text:synthesize');
    if (this.apiKey) url.searchParams.set('key', this.apiKey);
    const token = this.apiKey ? null : await this.accessToken(signal);
    const timeout = AbortSignal.timeout(this.timeoutMs);
    return fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  }

  /** JWT service account → access token, cache tới gần hết hạn. */
  private async accessToken(signal?: AbortSignal): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return this.token.value;
    const raw = this.credentials ?? '';
    const json = raw.trim().startsWith('{') ? raw : await readFile(raw, 'utf8');
    let creds: ServiceAccount;
    try {
      creds = JSON.parse(json) as ServiceAccount;
    } catch {
      throw new Error('GOOGLE_TTS_CREDENTIALS không phải JSON service account hợp lệ');
    }
    if (!creds.client_email || !creds.private_key) {
      throw new Error('GOOGLE_TTS_CREDENTIALS thiếu client_email/private_key');
    }

    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(
      JSON.stringify({
        iss: creds.client_email,
        scope: 'https://www.googleapis.com/auth/cloud-platform',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    ).toString('base64url');
    const signer = createSign('RSA-SHA256');
    signer.update(`${header}.${claim}`);
    const signature = signer.sign(creds.private_key).toString('base64url');

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(`${header}.${claim}.${signature}`)}`,
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) throw new Error(`Google OAuth lỗi ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) throw new Error('Google OAuth không trả access_token');
    const ttl = Math.max(60, (data.expires_in ?? 3600) - 60);
    this.token = { value: data.access_token, expiresAt: Date.now() + ttl * 1000 };
    return this.token.value;
  }
}
