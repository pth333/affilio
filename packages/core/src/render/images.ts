import { createHash } from 'node:crypto';
import { and, eq, type SQL } from 'drizzle-orm';
import type { Db } from '#src/db/index.ts';
import { newId } from '#src/db/id.ts';
import { asset } from '#src/db/schema.ts';
import { callProvider, type ProviderSet } from '#src/providers/index.ts';
import { imageKey } from '#src/render/index.ts';
import type { Storage } from '#src/storage/index.ts';
import type { VideoSpec } from '#src/spec/schema.ts';

/**
 * Ảnh AI cho các cảnh `ai_image`: sinh bằng provider ảnh (Cloudflare FLUX) rồi lưu Storage + `asset`.
 * Một kích thước dùng chung cho mọi preset (render tự scale) nên mỗi cảnh chỉ tốn một ảnh.
 */
export const AI_IMAGE_SIZE = { width: 768, height: 1344, steps: 4 } as const;

/** Ảnh sẵn sàng cho một cảnh; `path` là đường dẫn tuyệt đối để ffmpeg đọc. */
export interface SceneImageAsset {
  sceneId: string;
  /** null = cảnh không dùng ảnh (vd. ai_clip chưa có provider sinh clip). */
  assetId: string | null;
  path: string | null;
}

export interface SceneImagesResult {
  images: SceneImageAsset[];
  /** Số ảnh phải gọi provider và số ảnh dùng lại từ cache. */
  generated: number;
  reused: number;
}

type AssetRow = typeof asset.$inferSelect;

/** Nhận dạng ảnh theo magic bytes: flux-1 trả PNG, dòng flux-2 trả JPEG. */
function detectImageFormat(bytes: Buffer): { ext: string; mime: string } {
  if (bytes.length > 3 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { ext: "png", mime: "image/png" };
  }
  if (bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (bytes.length > 11 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    return { ext: "webp", mime: "image/webp" };
  }
  return { ext: "png", mime: "image/png" };
}

async function findAssetBy(db: Db, where: SQL | undefined): Promise<AssetRow | undefined> {
  const [row] = await db.select().from(asset).where(where);
  return row;
}

/**
 * Bảo đảm mọi cảnh `ai_image` có ảnh: tra cache theo `imageKey` trước, thiếu thì gọi provider.
 * Ghi `asset` kind=`ai_image` + file trong Storage; gọi lại thì dùng lại, không tốn thêm lượt AI.
 */
export async function ensureSceneImages(
  db: Db,
  storage: Storage,
  providers: ProviderSet,
  params: { workspaceId: string; spec: VideoSpec; videoId?: string; signal?: AbortSignal },
): Promise<SceneImagesResult> {
  const { workspaceId, spec } = params;
  const provider = providers.image;
  const images: SceneImageAsset[] = [];
  let generated = 0;
  let reused = 0;

  for (const scene of spec.scenes) {
    // Cảnh dùng ảnh sản phẩm thật: chỉ cần tra đường dẫn của asset có sẵn.
    if (scene.visual.type === 'image') {
      const assetId = scene.visual.asset_id;
      const row = assetId
        ? await findAssetBy(db, and(eq(asset.id, assetId), eq(asset.workspaceId, workspaceId)))
        : undefined;
      images.push({
        sceneId: scene.id,
        assetId: row?.id ?? null,
        path: row ? await storage.materialize(row.storageKey) : null,
      });
      continue;
    }

    if (scene.visual.type !== 'ai_image' || !scene.visual.prompt) {
      images.push({ sceneId: scene.id, assetId: null, path: null });
      continue;
    }

    const prompt = scene.visual.prompt;
    const cacheKey = imageKey({ model: provider.model, prompt, ...AI_IMAGE_SIZE });
    const cached = await findAssetBy(db, and(eq(asset.workspaceId, workspaceId), eq(asset.cacheKey, cacheKey)));
    if (cached) {
      reused += 1;
      images.push({ sceneId: scene.id, assetId: cached.id, path: await storage.materialize(cached.storageKey) });
      continue;
    }

    const request = { prompt, ...AI_IMAGE_SIZE };
    const outcome = await callProvider(
      db,
      {
        workspaceId,
        purpose: 'image',
        provider: provider.provider,
        model: provider.model,
        estUnits: provider.estimateUnits(request),
        dailyLimit: providers.dailyLimits[provider.provider],
        ...(params.videoId ? { videoId: params.videoId } : {}),
        prompt,
      },
      () => provider.generate(request, params.signal),
      (bytes) => `${bytes.byteLength} bytes`,
    );
    if (!outcome.ok) {
      // Hết hạn mức ảnh trong ngày: ném lỗi để activity retry/đánh dấu failed như các bước khác.
      throw new Error(`hết hạn mức ảnh AI, thử lại sau ${outcome.retryAt.toISOString()}`);
    }

    const bytes = outcome.value;
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const format = detectImageFormat(bytes);
    const storageKey = `ws/${workspaceId}/ai-images/${cacheKey}.${format.ext}`;
    await storage.put(storageKey, bytes);

    const [inserted] = await db
      .insert(asset)
      .values({
        id: newId('asset'),
        workspaceId,
        kind: 'ai_image',
        storageKey,
        sha256,
        mime: format.mime,
        productId: spec.product_id,
        source: 'ai',
        prompt,
        model: provider.model,
        cacheKey,
        meta: { w: AI_IMAGE_SIZE.width, h: AI_IMAGE_SIZE.height },
        lastUsedAt: new Date(),
      })
      .onConflictDoNothing()
      .returning();

    // Trùng nội dung với asset cũ (unique workspace+sha256) thì dùng lại bản đã có.
    const saved =
      inserted ??
      (await findAssetBy(db, and(eq(asset.workspaceId, workspaceId), eq(asset.cacheKey, cacheKey)))) ??
      (await findAssetBy(db, and(eq(asset.workspaceId, workspaceId), eq(asset.sha256, sha256))));
    if (!saved) throw new Error('không lưu được asset ảnh AI');

    // Chỉ tính là "sinh mới" khi thật sự tạo được dòng asset; trùng sha thì là dùng lại.
    if (inserted) generated += 1;
    else reused += 1;
    images.push({ sceneId: scene.id, assetId: saved.id, path: await storage.materialize(saved.storageKey) });
  }

  return { images, generated, reused };
}
