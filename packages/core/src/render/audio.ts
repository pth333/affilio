import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Db } from '#src/db/index.ts';
import { newId } from '#src/db/id.ts';
import { asset } from '#src/db/schema.ts';
import { callProvider, type ProviderSet } from '#src/providers/index.ts';
import { probeDuration } from '#src/render/index.ts';
import { ttsKey } from '#src/render/index.ts';
import type { Storage } from '#src/storage/index.ts';
import type { VideoSpec } from '#src/spec/schema.ts';

/**
 * Giọng đọc cho từng cảnh: gọi TTS provider rồi lưu `asset(kind=tts)`, dùng lại theo `ttsKey`
 * (narration + voice) nên sửa cảnh nào chỉ tổng hợp lại cảnh đó.
 */

/** Định dạng tệp TTS trả về: Google TTS là MP3, stub là WAV im lặng. */
function detectAudioExt(bytes: Buffer): { ext: string; mime: string } {
  if (bytes.length > 2 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return { ext: 'mp3', mime: 'audio/mpeg' }; // ID3
  if (bytes.length > 1 && bytes[0] === 0xff && (bytes[1] ?? 0) >= 0xe0) return { ext: 'mp3', mime: 'audio/mpeg' }; // MPEG frame
  if (bytes.length > 11 && bytes.toString('ascii', 0, 4) === 'RIFF') return { ext: 'wav', mime: 'audio/wav' };
  return { ext: 'mp3', mime: 'audio/mpeg' };
}

export interface SceneAudio {
  sceneId: string;
  path: string;
  durationSec: number;
}

export interface SceneAudioResult {
  audios: SceneAudio[];
  generated: number;
  reused: number;
}

/**
 * Bảo đảm mọi cảnh có giọng đọc. Lỗi provider không làm sết: activity retry/người dùng thấy lỗi rõ ràng.
 * Trả đường dẫn tuyệt đối (đã `materialize` để ffmpeg đọc được cả khi Storage là R2).
 */
export async function ensureSceneAudio(
  db: Db,
  storage: Storage,
  providers: ProviderSet,
  params: {
    workspaceId: string;
    spec: VideoSpec;
    videoId?: string;
    signal?: AbortSignal;
    ffprobeBin?: string;
  },
): Promise<SceneAudioResult> {
  const { workspaceId, spec } = params;
  if (spec.recordedNarration) return { audios: [], generated: 0, reused: 0 };
  const tts = providers.tts;
  const audios: SceneAudio[] = [];
  let generated = 0;
  let reused = 0;

  for (const scene of spec.scenes) {
    // Cảnh clip đã có tiếng riêng (video AI reference-to-video) → không sinh TTS đè lên.
    if (scene.visual.type === 'video') continue;
    const key = ttsKey(scene.narration, scene.voice, tts.provider);
    const [cached] = await db
      .select()
      .from(asset)
      .where(and(eq(asset.workspaceId, workspaceId), eq(asset.cacheKey, key), eq(asset.kind, 'tts')));
    if (cached) {
      reused += 1;
      const path = await storage.materialize(cached.storageKey);
      const durationSec = await probeDuration(path, { ...(params.ffprobeBin ? { bin: params.ffprobeBin } : {}) });
      audios.push({ sceneId: scene.id, path, durationSec });
      continue;
    }

    const outcome = await callProvider(
      db,
      {
        workspaceId,
        purpose: 'tts',
        provider: tts.provider,
        model: scene.voice.name,
        estUnits: scene.narration.length,
        dailyLimit: providers.dailyLimits[tts.provider],
        ...(params.videoId ? { videoId: params.videoId } : {}),
        prompt: scene.narration,
      },
      () => tts.synthesize(scene.narration, scene.voice, params.signal),
      (bytes) => `${bytes.byteLength} bytes`,
    );
    if (!outcome.ok) throw new Error(`hết hạn mức TTS, thử lại sau ${outcome.retryAt.toISOString()}`);

    const bytes = outcome.value;
    const { ext, mime } = detectAudioExt(bytes);
    const storageKey = `ws/${workspaceId}/tts/${key}.${ext}`;
    await storage.put(storageKey, bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    const [existing] = await db
      .select()
      .from(asset)
      .where(and(eq(asset.workspaceId, workspaceId), eq(asset.sha256, sha256)));
    const saved =
      existing ??
      (
        await db
          .insert(asset)
          .values({
            id: newId('asset'),
            workspaceId,
            kind: 'tts',
            storageKey,
            sha256,
            mime,
            productId: spec.product_id,
            source: 'ai',
            prompt: scene.narration,
            model: scene.voice.name,
            cacheKey: key,
            lastUsedAt: new Date(),
          })
          .onConflictDoNothing()
          .returning()
      )[0];
    if (!saved) throw new Error('không lưu được asset giọng đọc');

    const path = await storage.materialize(saved.storageKey);
    const durationSec = await probeDuration(path, { ...(params.ffprobeBin ? { bin: params.ffprobeBin } : {}) });
    generated += 1;
    audios.push({ sceneId: scene.id, path, durationSec });
  }

  return { audios, generated, reused };
}
