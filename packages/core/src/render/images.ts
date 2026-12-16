import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { and, asc, eq, type SQL } from 'drizzle-orm';
import type { Db } from '#src/db/index.ts';
import { newId } from '#src/db/id.ts';
import { asset, product, productImage } from '#src/db/schema.ts';
import { callProvider, type ProviderSet } from '#src/providers/index.ts';
import { imageKey } from '#src/render/index.ts';
import { prepareFluxReference, validateAiImage } from '#src/render/image-quality.ts';
import type { Storage } from '#src/storage/index.ts';
import { isStorageObjectMissing } from '#src/storage/index.ts';
import { aiImageKey } from '#src/storage/keys.ts';
import type { OutputSize, VideoSpec } from '#src/spec/schema.ts';

/**
 * Ảnh tham chiếu cho ảnh AI: ảnh **chính** của sản phẩm (is_primary, không có thì theo position).
 * Trả cả storage key để lấy bytes khi gọi model image-to-image.
 */
export interface ProductReferenceImage {
  assetId: string;
  storageKey: string;
  mime: string;
}

export async function primaryProductImage(db: Db, productId: string): Promise<ProductReferenceImage | null> {
  const [row] = await db
    .select({ assetId: asset.id, storageKey: asset.storageKey, mime: asset.mime })
    .from(productImage)
    .innerJoin(asset, eq(asset.id, productImage.assetId))
    .where(eq(productImage.productId, productId))
    .orderBy(asc(productImage.position))
    .limit(1);
  return row ?? null;
}

/**
 * Ảnh AI cho các cảnh `ai_image`: sinh bằng provider ảnh (Cloudflare FLUX) rồi lưu Storage + `asset`.
 * Kích thước yêu cầu bám theo tỉ lệ xuất; ảnh trả về phải qua policy trước khi dùng.
 */
export const AI_IMAGE_SIZE = { width: 768, height: 1344, steps: 4 } as const;

/** Kích thước ảnh AI yêu cầu theo tỉ lệ xuất (cạnh dài ~1344, đều là bội số của 8 cho model ảnh). */
export const AI_IMAGE_DIMENSIONS: Record<OutputSize, { width: number; height: number }> = {
  '9:16': { width: 768, height: 1344 },
  '16:9': { width: 1344, height: 768 },
  '1:1': { width: 1024, height: 1024 },
  '4:5': { width: 1024, height: 1280 },
};

/** Kích thước + steps cho một lần sinh ảnh theo tỉ lệ xuất; mặc định 9:16. */
export function aiImageSize(outputSize: OutputSize = '9:16'): { width: number; height: number; steps: number } {
  return { ...AI_IMAGE_DIMENSIONS[outputSize], steps: AI_IMAGE_SIZE.steps };
}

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

async function findAssetBy(db: Db, where: SQL | undefined): Promise<AssetRow | undefined> {
  const [row] = await db.select().from(asset).where(where);
  return row;
}

/** Trả đường dẫn tệp nếu còn; null khi tệp đã mất (lỗi storage khác thì ném ra để retry). */
async function materializeIfPresent(storage: Storage, key: string): Promise<string | null> {
  try {
    return await storage.materialize(key);
  } catch (err) {
    if (isStorageObjectMissing(err)) return null;
    throw err;
  }
}

/** Gọi provider sinh một ảnh; hết hạn mức ngày thì ném lỗi để activity retry/đánh dấu failed. */
async function generateImageBytes(
  db: Db,
  providers: ProviderSet,
  params: {
    workspaceId: string;
    prompt: string;
    size: { width: number; height: number; steps: number };
    /** Ảnh tham chiếu (sản phẩm) cho model image-to-image. */
    reference?: { bytes: Buffer; mime: string } | undefined;
    /** Tên sản phẩm để nhắc model giữ đúng nhận diện. */
    productName?: string | undefined;
    videoId?: string | undefined;
    signal?: AbortSignal | undefined;
  },
): Promise<Buffer> {
  const provider = providers.image;
  // Ảnh tham chiếu: nhắc model giữ đúng sản phẩm; prompt gốc vẫn giữ nguyên để cache không đổi.
  const referenceNote = params.productName
    ? `Use the exact product from the reference image (${params.productName}): same shape, color, logo and details. Keep it as the main subject; do not replace it with another product.`
    : 'Use the exact product from the reference image: same shape, color, logo and details; keep it as the main subject.';
  const frameNote = `Compose the image for a ${params.size.width} by ${params.size.height} frame.`;
  const prompt = [frameNote, params.reference ? referenceNote : '', params.prompt].filter(Boolean).join(' ');
  const request = { prompt, ...params.size, ...(params.reference ? { reference: params.reference } : {}) };
  const outcome = await callProvider(
    db,
    {
      workspaceId: params.workspaceId,
      purpose: 'image',
      provider: provider.provider,
      model: provider.modelFor(Boolean(params.reference)),
      estUnits: provider.estimateUnits(request),
      dailyLimit: providers.dailyLimits[provider.provider],
      ...(params.videoId ? { videoId: params.videoId } : {}),
      prompt: params.prompt,
    },
    () => provider.generate(request, params.signal),
    (bytes) => `${bytes.byteLength} bytes`,
  );
  if (!outcome.ok) throw new Error(`hết hạn mức ảnh AI, thử lại sau ${outcome.retryAt.toISOString()}`);
  return outcome.value;
}

/**
 * Dòng `asset` còn nhưng tệp đã mất (đổi driver local↔R2, đổi bucket, xoá tay…): ghi ảnh mới vào
 * đúng `storage_key` cũ để `cacheKey`, spec và URL media giữ nguyên, rồi cập nhật mime/sha.
 * Nội dung trùng một asset khác thì giữ sha cũ, tránh vi phạm unique `(workspace_id, sha256)`.
 */
async function rewriteMissingAsset(
  db: Db, storage: Storage, row: AssetRow, bytes: Buffer, image: { mime: string; width: number; height: number },
): Promise<AssetRow> {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await storage.put(row.storageKey, bytes);
  const shaOwner = await findAssetBy(db, and(eq(asset.workspaceId, row.workspaceId), eq(asset.sha256, sha256)));
  const keepOldSha = Boolean(shaOwner && shaOwner.id !== row.id);
  const [updated] = await db
    .update(asset)
    .set({
      mime: image.mime,
      meta: { ...row.meta, w: image.width, h: image.height },
      lastUsedAt: new Date(),
      ...(keepOldSha ? {} : { sha256 }),
    })
    .where(eq(asset.id, row.id))
    .returning();
  return updated ?? row;
}

/**
 * Bảo đảm mọi cảnh `ai_image` có ảnh: tra cache theo `imageKey` trước, thiếu thì gọi provider.
 * Ghi `asset` kind=`ai_image` + file trong Storage; gọi lại thì dùng lại, không tốn thêm lượt AI.
 */
export async function ensureSceneImages(
  db: Db,
  storage: Storage,
  providers: ProviderSet,
  params: { workspaceId: string; spec: VideoSpec; videoId?: string; sceneId?: string; ffmpegBin?: string; signal?: AbortSignal },
): Promise<SceneImagesResult> {
  const { workspaceId, spec } = params;
  const provider = providers.image;
  // Kích thước ảnh yêu cầu bám theo tỉ lệ xuất của video (9:16 mặc định).
  const outputSize = spec.edit?.outputSize ?? '9:16';
  const size = aiImageSize(outputSize);
  // Ảnh sản phẩm làm tham chiếu cho MỌI cảnh ảnh AI → model giữ đúng mẫu mã thay vì chỉ đọc mô tả.
  const reference = await primaryProductImage(db, spec.product_id);
  let referenceInput: Promise<{ bytes: Buffer; mime: string } | undefined> | undefined;
  function loadReference() {
    referenceInput ??= (async () => {
      if (!reference || !provider.supportsReference()) return undefined;
      const bytes = await storage.get(reference.storageKey).catch(() => null);
      if (!bytes) return undefined;
      return prepareFluxReference({ bytes, mime: reference.mime }, params);
    })();
    return referenceInput;
  }
  const [productRow] = await db.select({ name: product.name }).from(product).where(eq(product.id, spec.product_id));
  const images: SceneImageAsset[] = [];
  let generated = 0;
  let reused = 0;

  for (const [index, scene] of spec.scenes.entries()) {
    if (params.sceneId && scene.id !== params.sceneId) continue;
    // Cảnh ảnh/clip đã có asset: chỉ cần tra đường dẫn. `ai_clip` chưa có provider sinh clip thì để trống.
    if (scene.visual.type === 'image' || scene.visual.type === 'video' || scene.visual.type === 'ai_clip') {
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
    const qualityOptions = {
      scene: index + 1, outputSize, stub: provider.provider === 'stub', ffmpegBin: params.ffmpegBin, signal: params.signal,
    };
    // Ưu tiên image-to-image khi có ảnh sản phẩm; model không hỗ trợ thì tự fallback text-to-image.
    const requestModel = provider.modelFor(Boolean(reference));
    const cacheKey = imageKey({
      model: requestModel,
      prompt,
      variant: scene.visual.variant,
      ...(reference ? { reference: reference.assetId } : {}),
      ...size,
    });
    const cached = await findAssetBy(db, and(eq(asset.workspaceId, workspaceId), eq(asset.cacheKey, cacheKey)));
    if (cached) {
      const ready = await materializeIfPresent(storage, cached.storageKey);
      if (ready) {
        await validateAiImage(await readFile(ready), qualityOptions);
        reused += 1;
        images.push({ sceneId: scene.id, assetId: cached.id, path: ready });
        continue;
      }
      // Dòng asset còn nhưng tệp đã mất: sinh lại và ghi vào đúng khóa cũ, để lần render này không chết.
      const bytes = await generateImageBytes(db, providers, {
        workspaceId,
        prompt,
        size,
        reference: await loadReference(),
        productName: productRow?.name,
        videoId: params.videoId,
        signal: params.signal,
      });
      const image = await validateAiImage(bytes, qualityOptions);
      const repaired = await rewriteMissingAsset(db, storage, cached, bytes, image);
      generated += 1;
      images.push({ sceneId: scene.id, assetId: repaired.id, path: await storage.materialize(repaired.storageKey) });
      continue;
    }

    const bytes = await generateImageBytes(db, providers, {
      workspaceId,
      prompt,
      size,
      reference: await loadReference(),
      productName: productRow?.name,
      videoId: params.videoId,
      signal: params.signal,
    });
    const image = await validateAiImage(bytes, qualityOptions);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const storageKey = aiImageKey(workspaceId, `${cacheKey}.${image.ext}`);
    await storage.put(storageKey, bytes);

    const [inserted] = await db
      .insert(asset)
      .values({
        id: newId('asset'),
        workspaceId,
        kind: 'ai_image',
        storageKey,
        sha256,
        mime: image.mime,
        productId: spec.product_id,
        source: 'ai',
        prompt,
        model: requestModel,
        cacheKey,
        meta: { w: image.width, h: image.height },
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
