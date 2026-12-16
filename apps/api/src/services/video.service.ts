import { createHash, randomUUID } from 'node:crypto';
import {
  aiImageSize,
  AiImageQualityError,
  attachCachedRender,
  editScene,
  ensureSceneImages,
  markVideoImageQualityFailed,
  estimateSceneDuration,
  findTemplate,
  imageKey,
  newId,
  primaryProductImage,
  probeDuration,
  requestDraft,
  requestSceneRevision,
  reviewVideo,
  restoreVideoVersion as restoreVersion,
  PREVIEW_STATUSES,
  SCENE_IMAGE_STATUSES,
  sceneImageKey,
  sceneVideoKey,
  setSceneImage as applySceneImage,
  setSceneImagePrompt,
  setSceneVideo as applySceneVideo,
  setVideoVoice as applyVideoVoice,
  startRenderFinalWorkflow,
  startPreviewWorkflow,
  templateContentFor,
  templateSceneMotion,
  ttsKey,
  updateVideoEdit as applyVideoEdit,
  updateVideoOutputSize as applyOutputSize,
  type Db,
  type Motion,
  type OutputSize,
  type ProviderSet,
  type ReviewDecision,
  type SceneTiming,
  type SceneWriteFailure,
  type Storage,
  type TemporalClient,
  type VideoEdit,
  type VideoSpec,
} from '@affilio/core';
import { findAssetBySha, insertAsset, listAssetMedia, listAssetMediaByCacheKeys, listTtsAssetsByKeys, updateAssetMeta } from '#src/repositories/asset.repository.ts';
import {
  assertUploadKey,
  digestUploadedFile,
  extForUploadMime,
  IMAGE_EXTS,
  IMAGE_MAX_BYTES,
  mimeForUploadKey,
  presignUpload,
  readUploadedBytes,
  toDataUrl,
  uploadedSize,
  VIDEO_EXTS,
  VIDEO_MAX_BYTES,
  type PresignResponse,
} from '#src/services/upload.service.ts';
import { findLatestDoneRender, listVersionRenders } from '#src/repositories/render.repository.ts';
import {
  findOwnedVersion,
  findVersionBundle,
  findVideoVersion,
  findVideoWithProduct,
  insertReviewNote,
  listVideoVersions,
  countVideos,
  listVideos,
  type ReviewNote,
  type VersionBundle,
  type Video,
  type VideoCheck,
  type VideoListItem,
  type VideoVersion,
  type VideoVersionSummary,
  type VideoWithProduct,
} from '#src/repositories/video.repository.ts';
import type { AddReviewNoteInput, VideoListQuery } from '#src/schemas.ts';
import { mediaUrl, primaryImageUrlMap } from '#src/services/product-image.service.ts';
import { requireActiveChannel } from '#src/services/publish.service.ts';
import { AppError, badRequest, conflict, notFound, readListPage, tooManyRequests, type Page } from '#src/shared.ts';

/**
 * Tầng nghiệp vụ của video. Nhận tham số đã validate từ controller, phối hợp repository với
 * các quy tắc nghiệp vụ trong @affilio/core (máy trạng thái, duyệt, workflow Temporal), ném AppError khi
 * vi phạm quy tắc. Không biết gì về HTTP.
 */

export interface VideoRenderOutput {
  status: string;
  /** URL media của mp4; null khi chưa render xong. Có `?v=<asset>` để cache-bust khi render lại. */
  url: string | null;
  finishedAt: string | null;
  /** Phiên bản preset FFmpeg đã dùng; khác bản hiện tại nghĩa là cần render lại. */
  presetVersion?: number;
  /** Lỗi của lần render gần nhất (nếu có) để UI hiện thay vì im lặng. */
  error?: string;
  /** Mốc cảnh thực tế trong mp4 để timeline/seek khớp với video. */
  sceneTimings?: SceneTiming[];
}

export type VideoDetail = VideoWithProduct & VersionBundle & {
  /** Sản phẩm kèm URL ảnh chính để UI hiện thumbnail. */
  product: VideoWithProduct['product'] & { imageUrl: string | null };
  /** sceneId → URL media của ảnh cảnh đó (spec chỉ lưu asset_id/prompt, không lưu URL). */
  sceneImages: Record<string, string>;
  /** sceneId → URL clip nguồn của cảnh `video` (nếu có) để UI phát trước khi render. */
  sceneVideos: Record<string, string>;
  /** sceneId → hiệu ứng mặc định của template để UI hiện "Theo mẫu" và quay về được. */
  sceneMotionDefaults: Record<string, Motion>;
  /** Bản render của version đang xem để UI phát lại. */
  renders: { preview: VideoRenderOutput | null; final: VideoRenderOutput | null };
  /** Bản dựng gần nhất của version cũ khi bản hiện tại lỗi/chưa có — để vẫn xem được. */
  lastPreview?: (VideoRenderOutput & { versionNo: number }) | null;
};

/**
 * Tái tạo mốc cảnh cho các bản render cũ chưa lưu sceneTimings.
 * Dùng đúng công thức worker: max(thời lượng ước tính, độ dài TTS thật + 0.15s).
 */
async function resolveSceneTimings(
  db: Db,
  storage: Storage,
  params: { workspaceId: string; spec: VideoSpec; ffprobeBin?: string; ttsProvider?: string },
): Promise<SceneTiming[]> {
  const keys = params.spec.scenes.map((scene) => ttsKey(scene.narration, scene.voice, params.ttsProvider));
  const rows = await listTtsAssetsByKeys(db, { workspaceId: params.workspaceId, cacheKeys: keys });
  const byKey = new Map(rows.map((row) => [row.cacheKey, row]));

  let cursor = 0;
  const timings: SceneTiming[] = [];
  for (const scene of params.spec.scenes) {
    const row = byKey.get(ttsKey(scene.narration, scene.voice, params.ttsProvider));
    let audioSeconds = typeof row?.meta?.duration === 'number' ? row.meta.duration : null;
    if (row && audioSeconds === null) {
      try {
        const path = await storage.materialize(row.storageKey);
        audioSeconds = await probeDuration(path, { ...(params.ffprobeBin ? { bin: params.ffprobeBin } : {}) });
        await updateAssetMeta(db, row.id, { ...row.meta, duration: audioSeconds });
      } catch {
        // Không đọc được TTS thì fallback về ước tính, không chặn màn review.
      }
    }
    const duration = Math.max(estimateSceneDuration(scene), audioSeconds === null ? 0 : audioSeconds + 0.15);
    timings.push({ sceneId: scene.id, start: cursor, duration });
    cursor += duration;
  }
  return timings;
}

/** Bản render (preview/final) của version hiện tại, kèm URL media để phát. */
async function versionRenders(
  db: Db,
  { videoId, versionId }: { videoId: string; versionId: string },
  fallback?: { workspaceId: string; storage: Storage; spec: VideoSpec; ffprobeBin?: string; ttsProvider?: string },
): Promise<VideoDetail['renders']> {
  const rows = await listVersionRenders(db, { videoId, versionId });
  const needsFallback = Boolean(fallback) && rows.some((row) => !row.meta?.sceneTimings?.length);
  const fallbackTimings =
    needsFallback && fallback ? await resolveSceneTimings(db, fallback.storage, fallback) : null;
  const toOutput = (row: (typeof rows)[number]): VideoRenderOutput => ({
    status: row.status,
    // Query `v` đổi theo asset: render lại cùng key vẫn buộc browser tải bản mới (không dính cache immutable).
    url: row.storageKey ? `${mediaUrl(row.storageKey)}?v=${row.assetId ?? row.presetVersion}` : null,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    presetVersion: row.presetVersion,
    ...(row.error ? { error: row.error } : {}),
    ...(row.meta?.sceneTimings?.length
      ? { sceneTimings: row.meta.sceneTimings }
      : fallbackTimings?.length
        ? { sceneTimings: fallbackTimings }
        : {}),
  });
  const preview = rows.find((row) => row.kind === 'preview');
  const final = rows.find((row) => row.kind === 'final');
  return { preview: preview ? toOutput(preview) : null, final: final ? toOutput(final) : null };
}

export interface ListVideosParams extends VideoListQuery {
  workspaceId: string;
}

/** Video trong danh sách kèm URL ảnh sản phẩm để bảng có thumbnail. */
export type VideoListItemView = VideoListItem & { productImageUrl: string | null };

export async function listVideoPage(db: Db, params: ListVideosParams): Promise<Page<VideoListItemView>> {
  const page = await readListPage(params, () => countVideos(db, params),
    (offset) => listVideos(db, params, offset));
  const imageUrls = await primaryImageUrlMap(
    db,
    page.items.map((item) => item.productId),
  );
  const items = page.items.map((item) => ({ ...item, productImageUrl: imageUrls.get(item.productId) ?? null }));
  return { ...page, items };
}

/**
 * URL ảnh cho từng cảnh:
 * - cảnh `image` (ảnh thật): tra theo `visual.asset_id`
 * - cảnh `ai_image`: spec chỉ có `prompt` (không ghi asset vào version vì append-only) nên tra
 *   `asset.cacheKey` = `imageKey(prompt, model, kích thước, ảnh tham chiếu)` — đúng khoá worker dùng.
 */
async function sceneImageUrls(
  db: Db,
  workspaceId: string,
  spec: VideoSpec | undefined,
  imageProvider: ProviderSet['image'],
): Promise<Record<string, string>> {
  const scenes = spec?.scenes ?? [];
  if (scenes.length === 0) return {};
  // Ảnh AI sinh theo tỉ lệ xuất của phiên bản — phải dùng đúng kích thước này để khớp cache key.
  const imageSize = aiImageSize(spec?.edit?.outputSize ?? '9:16');
  // Ảnh AI dùng ảnh chính của sản phẩm làm tham chiếu → khoá cache phải gồm đúng asset đó.
  const reference = spec ? await primaryProductImage(db, spec.product_id) : null;
  const referenceKey = reference ? { reference: reference.assetId } : {};
  const imageModel = imageProvider.modelFor(Boolean(reference));

  const assetIds = [
    ...new Set(
      scenes
        .filter((scene) => scene.visual.type === 'image' && scene.visual.asset_id)
        .map((scene) => scene.visual.asset_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const cacheKeys = [
    ...new Set(
      scenes
        .filter((scene) => scene.visual.type === 'ai_image' && scene.visual.prompt)
        .map((scene) =>
          imageKey({
            model: imageModel,
            prompt: scene.visual.prompt ?? '',
            variant: scene.visual.variant,
            ...referenceKey,
            ...imageSize,
          }),
        ),
    ),
  ];

  const [byId, byCacheKey] = await Promise.all([
    listAssetMedia(db, { workspaceId, assetIds }),
    listAssetMediaByCacheKeys(db, { workspaceId, cacheKeys }),
  ]);
  const idUrls = new Map(byId.map((item) => [item.id, `/api/media/${item.storageKey}`]));
  const keyUrls = new Map(byCacheKey.map((item) => [item.cacheKey, `/api/media/${item.storageKey}`]));

  const result: Record<string, string> = {};
  for (const scene of scenes) {
    const url =
      scene.visual.type === 'image' && scene.visual.asset_id
        ? idUrls.get(scene.visual.asset_id)
        : scene.visual.type === 'ai_image' && scene.visual.prompt
        ? keyUrls.get(
            imageKey({
              model: imageModel,
              prompt: scene.visual.prompt,
              variant: scene.visual.variant,
              ...referenceKey,
              ...imageSize,
            }),
          )
        : undefined;
    if (url) result[scene.id] = url;
  }
  return result;
}

/**
 * URL clip cho các cảnh `video` (spec chỉ lưu `asset_id`, không lưu URL).
 * UI dùng để phát clip nguồn trước khi có bản render.
 */
async function sceneVideoUrls(db: Db, workspaceId: string, spec: VideoSpec | undefined): Promise<Record<string, string>> {
  const scenes = (spec?.scenes ?? []).filter(
    (scene) => scene.visual.type === 'video' && Boolean(scene.visual.asset_id),
  );
  if (scenes.length === 0) return {};
  const assetIds = [
    ...new Set(scenes.map((scene) => scene.visual.asset_id).filter((id): id is string => Boolean(id))),
  ];
  const rows = await listAssetMedia(db, { workspaceId, assetIds });
  const byId = new Map(rows.map((row) => [row.id, `/api/media/${row.storageKey}`]));
  const result: Record<string, string> = {};
  for (const scene of scenes) {
    const url = scene.visual.asset_id ? byId.get(scene.visual.asset_id) : undefined;
    if (url) result[scene.id] = url;
  }
  return result;
}

/**
 * Hiệu ứng mặc định theo template cho từng cảnh. UI dùng để hiện nhãn "Theo mẫu" và biết
 * quay về hiệu ứng nào khi người dùng bỏ chọn hiệu ứng riêng.
 */
async function sceneDefaultMotions(
  db: Db,
  workspaceId: string,
  spec: VideoSpec | undefined,
): Promise<Record<string, Motion>> {
  if (!spec) return {};
  const content = await templateContentFor(db, workspaceId, spec.template.id);
  return Object.fromEntries(spec.scenes.map((scene, index) => [scene.id, templateSceneMotion(content, index)]));
}

/** Bản dựng preview done gần nhất của version khác (khi version hiện tại lỗi/chưa có bản dựng). */
async function lastDonePreview(
  db: Db,
  videoId: string,
  currentVersionId: string,
): Promise<(VideoRenderOutput & { versionNo: number }) | null> {
  const row = await findLatestDoneRender(db, { videoId, kind: 'preview' });
  if (!row || row.versionId === currentVersionId) return null;
  return {
    status: 'done',
    url: `${mediaUrl(row.storageKey)}?v=${row.assetId}`,
    finishedAt: row.createdAt.toISOString(),
    ...(row.meta?.sceneTimings?.length ? { sceneTimings: row.meta.sceneTimings } : {}),
    versionNo: row.versionNo,
  };
}

export interface GetVideoDetailParams {
  workspaceId: string;
  videoId: string;
  imageProvider: ProviderSet['image'];
  /** Có storage thì có thể tái tạo sceneTimings cho bản render cũ. */
  storage?: Storage;
  ffprobeBin?: string;
  /** Provider TTS đang bật, để tra đúng cache giọng đọc (đổi provider là đổi key). */
  ttsProvider?: string;
}

/** Tham số dựng lại sceneTimings cho render cũ; thiếu storage/spec thì bỏ qua. */
function renderTimingFallback(params: GetVideoDetailParams, spec: VideoSpec | undefined) {
  if (!params.storage || !spec) return undefined;
  return {
    workspaceId: params.workspaceId,
    storage: params.storage,
    spec,
    ...(params.ffprobeBin ? { ffprobeBin: params.ffprobeBin } : {}),
    ...(params.ttsProvider ? { ttsProvider: params.ttsProvider } : {}),
  };
}

export async function getVideoDetail(db: Db, params: GetVideoDetailParams): Promise<VideoDetail> {
  const found = await findVideoWithProduct(db, params);
  if (!found) throw notFound('Không tìm thấy video');

  const bundle: VersionBundle = found.video.currentVersionId
    ? await findVersionBundle(db, found.video.currentVersionId)
    : { version: null, check: null, notes: [], reviews: [] };

  const spec = bundle.version?.spec;
  const fallback = renderTimingFallback(params, spec);
  const [imageUrls, sceneImages, sceneVideos, sceneMotionDefaults, renders, lastPreview] = await Promise.all([
    primaryImageUrlMap(db, [found.product.id]),
    sceneImageUrls(db, params.workspaceId, spec, params.imageProvider),
    sceneVideoUrls(db, params.workspaceId, spec),
    sceneDefaultMotions(db, params.workspaceId, spec),
    bundle.version
      ? versionRenders(db, { videoId: params.videoId, versionId: bundle.version.id }, fallback)
      : Promise.resolve<VideoDetail['renders']>({ preview: null, final: null }),
    bundle.version ? lastDonePreview(db, params.videoId, bundle.version.id) : Promise.resolve(null),
  ]);

  return {
    ...found,
    product: { ...found.product, imageUrl: imageUrls.get(found.product.id) ?? null },
    ...bundle,
    sceneImages,
    sceneVideos,
    sceneMotionDefaults,
    renders,
    lastPreview,
  };
}

export interface DraftCreated {
  video: Video;
  workflowId: string;
}

export interface CreateDraftVideoParams {
  workspaceId: string;
  userId: string;
  productId: string;
  channelId?: string | undefined;
  /** Định dạng kịch bản; bỏ trống thì dùng template mặc định. */
  templateId?: string | undefined;
}

/** Tạo video mới cho sản phẩm rồi start workflow: AI viết kịch bản và dựng nháp luôn, không dừng chờ duyệt kịch bản. */
export async function createDraftVideo(db: Db, temporal: TemporalClient, params: CreateDraftVideoParams): Promise<DraftCreated> {
  await requireActiveChannel(db, params.workspaceId, params.channelId);
  const template = await resolveTemplate(db, params.workspaceId, params.templateId);

  const result = await requestDraft(db, temporal, {
    workspaceId: params.workspaceId,
    userId: params.userId,
    productId: params.productId,
    channelId: params.channelId,
    ...(template ? { template } : {}),
  });
  if (!result.ok) throw notFound(result.message);
  return { video: result.video, workflowId: result.workflowId };
}

/** Template ghi vào video/kịch bản; không chọn thì trả undefined để dùng định dạng mặc định. */
export async function resolveTemplate(
  db: Db,
  workspaceId: string,
  templateId: string | undefined,
): Promise<{ id: string; version: number } | undefined> {
  if (!templateId) return undefined;

  const row = await findTemplate(db, { templateId, workspaceId });
  if (!row) throw notFound('Không tìm thấy template');
  return { id: row.id, version: row.version };
}

/** Đổi lỗi ghi cảnh của core thành HTTP: không thấy → 404, dữ liệu sai → 400, còn lại 409. */
function sceneWriteError(reason: SceneWriteFailure, message: string) {
  if (reason === 'not_found' || reason === 'scene_not_found') return notFound(message);
  if (reason === 'invalid') return badRequest(message);
  return conflict(message);
}

export interface EditVideoSceneParams {
  workspaceId: string;
  userId: string;
  videoId: string;
  sceneId: string;
  versionId: string;
  narration: string;
  motion?: Motion;
}

/** Người duyệt sửa tay lời thoại một cảnh; video vẫn nằm trong hộp duyệt. */
export async function editVideoScene(db: Db, params: EditVideoSceneParams): Promise<{ versionId: string; versionNo: number }> {
  const result = await editScene(db, params);
  if (!result.ok) throw sceneWriteError(result.reason, result.message);
  return { versionId: result.versionId, versionNo: result.versionNo };
}

export interface UpdateVideoVoiceParams {
  workspaceId: string;
  userId: string;
  videoId: string;
  versionId: string;
  name: string;
  language?: string | undefined;
  rate?: number | undefined;
}

/** Đổi giọng đọc cho cả video (lưu vào spec) — màn preview dùng thay vì sửa env. */
export async function updateVideoVoice(
  db: Db,
  params: UpdateVideoVoiceParams,
): Promise<{ versionId: string; versionNo: number; changed: boolean }> {
  const result = await applyVideoVoice(db, {
    workspaceId: params.workspaceId,
    userId: params.userId,
    videoId: params.videoId,
    versionId: params.versionId,
    voice: {
      name: params.name,
      ...(params.language !== undefined ? { language: params.language } : {}),
      ...(params.rate !== undefined ? { rate: params.rate } : {}),
    },
  });
  if (!result.ok) throw sceneWriteError(result.reason, result.message);
  return { versionId: result.versionId, versionNo: result.versionNo, changed: result.changed ?? true };
}

export interface UpdateVideoEditParams {
  workspaceId: string;
  userId: string;
  videoId: string;
  versionId: string;
  edit: VideoEdit;
}

/** Đổi lớp chữ/nhạc tuỳ chọn; tạo phiên bản mới và giữ video trong hộp duyệt. */
export async function updateVideoEdit(db: Db, params: UpdateVideoEditParams): Promise<{ versionId: string; versionNo: number }> {
  const result = await applyVideoEdit(db, params);
  if (!result.ok) throw sceneWriteError(result.reason, result.message);
  return { versionId: result.versionId, versionNo: result.versionNo };
}

export interface UpdateOutputSizeParams {
  workspaceId: string;
  userId: string;
  videoId: string;
  versionId: string;
  size: OutputSize;
}

/** Đổi kích thước xuất; video ready/failed quay về chờ duyệt. */
export async function updateOutputSize(
  db: Db,
  storage: Storage,
  params: UpdateOutputSizeParams,
): Promise<{ versionId: string; versionNo: number }> {
  const result = await applyOutputSize(db, params);
  if (!result.ok) throw sceneWriteError(result.reason, result.message);
  // Tỉ lệ này đã từng render (đổi qua rồi quay lại) → gắn luôn mp4 cũ để UI không phải chờ dựng lại.
  try {
    await attachCachedRender(db, storage, { workspaceId: params.workspaceId, versionId: result.versionId });
  } catch {
    // Chỉ là tối ưu: lỗi ở đây không được làm hỏng thao tác đổi kích thước.
  }
  return { versionId: result.versionId, versionNo: result.versionNo };
}

const SCENE_IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
const SCENE_IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
const SCENE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export interface UploadSceneImageParams {
  workspaceId: string;
  userId: string;
  videoId: string;
  sceneId: string;
  versionId: string;
  dataUrl: string;
}

export interface UploadedSceneImage {
  assetId: string;
  url: string;
  versionId: string;
  versionNo: number;
}

/** Upload ảnh thật cho một cảnh; gắn asset vào spec bằng version mới. */
export async function uploadSceneImage(
  db: Db,
  storage: Storage,
  params: UploadSceneImageParams,
): Promise<UploadedSceneImage> {
  const found = await findVideoWithProduct(db, { workspaceId: params.workspaceId, videoId: params.videoId });
  if (!found) throw notFound('Không tìm thấy video');
  if (!SCENE_IMAGE_STATUSES.includes(found.video.status)) {
    throw conflict('Chỉ đổi ảnh được khi video chờ duyệt, cần sửa, sẵn sàng hoặc lỗi');
  }

  const version = await findOwnedVersion(db, {
    workspaceId: params.workspaceId,
    videoId: params.videoId,
    versionId: params.versionId,
  });
  if (!version) throw notFound('Không tìm thấy phiên bản video');
  if (!version.spec.scenes.some((scene) => scene.id === params.sceneId)) throw badRequest(`Không có cảnh ${params.sceneId}`);

  const match = SCENE_IMAGE_DATA_URL.exec(params.dataUrl);
  const mime = match?.[1];
  const base64 = match?.[2];
  if (!mime || !base64) throw badRequest('Ảnh phải là data URL base64 (png, jpeg hoặc webp)');
  const ext = SCENE_IMAGE_EXT[mime];
  if (!ext) throw badRequest(`Định dạng ảnh chưa hỗ trợ: ${mime}`);
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.byteLength === 0) throw badRequest('Ảnh rỗng');
  if (bytes.byteLength > SCENE_IMAGE_MAX_BYTES) throw badRequest('Ảnh tối đa 5 MB');

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  let asset = await findAssetBySha(db, { workspaceId: params.workspaceId, sha256 });
  if (!asset) {
    const assetId = newId('asset');
    const storageKey = sceneImageKey(params.workspaceId, params.videoId, `${randomUUID()}.${ext}`);
    const stored = await storage.put(storageKey, bytes);
    try {
      asset = await insertAsset(db, {
        id: assetId,
        workspaceId: params.workspaceId,
        kind: 'scene_image',
        storageKey: stored.key,
        sha256,
        mime,
        productId: found.product.id,
        source: 'self',
      });
    } catch (err) {
      // Upload đồng thời cùng nội dung: unique (workspace_id, sha256) chặn, dùng bản đã có.
      const raced = await findAssetBySha(db, { workspaceId: params.workspaceId, sha256 });
      if (!raced) throw err;
      asset = raced;
    }
  }

  if (!asset) throw new Error('không tạo được asset ảnh cảnh');
  const result = await applySceneImage(db, {
    workspaceId: params.workspaceId,
    userId: params.userId,
    videoId: params.videoId,
    sceneId: params.sceneId,
    versionId: params.versionId,
    assetId: asset.id,
  });
  if (!result.ok) throw sceneWriteError(result.reason, result.message);
  return {
    assetId: asset.id,
    url: mediaUrl(asset.storageKey),
    versionId: result.versionId,
    versionNo: result.versionNo,
  };
}

/** Kiểm tra video/version/cảnh được phép đổi media — dùng chung cho các bước presign. */
async function sceneUploadGate(
  db: Db,
  params: { workspaceId: string; videoId: string; sceneId: string; versionId: string },
): Promise<{ found: NonNullable<Awaited<ReturnType<typeof findVideoWithProduct>>> }> {
  const found = await findVideoWithProduct(db, { workspaceId: params.workspaceId, videoId: params.videoId });
  if (!found) throw notFound('Không tìm thấy video');
  if (!SCENE_IMAGE_STATUSES.includes(found.video.status)) {
    throw conflict('Chỉ đổi media cảnh được khi video chờ duyệt, cần sửa, sẵn sàng hoặc lỗi');
  }
  const version = await findOwnedVersion(db, {
    workspaceId: params.workspaceId,
    videoId: params.videoId,
    versionId: params.versionId,
  });
  if (!version) throw notFound('Không tìm thấy phiên bản video');
  if (!version.spec.scenes.some((scene) => scene.id === params.sceneId)) {
    throw badRequest(`Không có cảnh ${params.sceneId}`);
  }
  return { found };
}

/** Cấp URL PUT để browser tải ảnh cảnh trực tiếp lên R2. */
export async function presignSceneImageUpload(
  db: Db,
  storage: Storage,
  params: { workspaceId: string; videoId: string; sceneId: string; versionId: string; contentType: string; sizeBytes: number },
): Promise<PresignResponse> {
  await sceneUploadGate(db, params);
  const ext = extForUploadMime(params.contentType);
  if (!ext || !(IMAGE_EXTS as readonly string[]).includes(ext)) {
    throw badRequest(`Định dạng ảnh chưa hỗ trợ: ${params.contentType}`);
  }
  if (params.sizeBytes > IMAGE_MAX_BYTES) throw badRequest('Ảnh tối đa 5 MB');
  const key = sceneImageKey(params.workspaceId, params.videoId, `${randomUUID()}.${ext}`);
  return presignUpload(storage, key, params.contentType);
}

/** Xác nhận ảnh cảnh đã PUT: đọc bytes rồi dùng lại luồng upload ảnh cảnh. */
export async function confirmSceneImageUpload(
  db: Db,
  storage: Storage,
  params: { workspaceId: string; userId: string; videoId: string; sceneId: string; versionId: string; key: string },
): Promise<UploadedSceneImage> {
  await sceneUploadGate(db, params);
  const key = assertUploadKey(params.key, `images/${params.workspaceId}/scenes/${params.videoId}/`, IMAGE_EXTS);
  const bytes = await readUploadedBytes(storage, key);
  const mime = mimeForUploadKey(key);
  if (!mime) throw badRequest('Định dạng ảnh chưa hỗ trợ');
  return uploadSceneImage(db, storage, {
    workspaceId: params.workspaceId,
    userId: params.userId,
    videoId: params.videoId,
    sceneId: params.sceneId,
    versionId: params.versionId,
    dataUrl: toDataUrl(bytes, mime),
  });
}

/** Cấp URL PUT để browser tải clip cảnh trực tiếp lên R2. */
export async function presignSceneVideoUpload(
  db: Db,
  storage: Storage,
  params: { workspaceId: string; videoId: string; sceneId: string; versionId: string; contentType: string; sizeBytes: number },
): Promise<PresignResponse> {
  await sceneUploadGate(db, params);
  const ext = extForUploadMime(params.contentType);
  if (!ext || !(VIDEO_EXTS as readonly string[]).includes(ext)) {
    throw badRequest(`Định dạng clip chưa hỗ trợ: ${params.contentType}`);
  }
  if (params.sizeBytes > VIDEO_MAX_BYTES) throw badRequest('Clip tối đa 25 MB');
  const key = sceneVideoKey(params.workspaceId, params.videoId, `${randomUUID()}.${ext}`);
  return presignUpload(storage, key, params.contentType);
}

/** Xác nhận clip đã PUT: kiểm kích thước, probe độ dài, lưu asset `scene_clip` rồi gắn vào cảnh. */
export async function confirmSceneVideoUpload(
  db: Db,
  storage: Storage,
  params: { workspaceId: string; userId: string; videoId: string; sceneId: string; versionId: string; key: string },
): Promise<UploadedSceneVideo> {
  const { found } = await sceneUploadGate(db, params);
  const key = assertUploadKey(params.key, `videos/${params.workspaceId}/scenes/${params.videoId}/`, VIDEO_EXTS);
  await uploadedSize(storage, key, VIDEO_MAX_BYTES);
  const mime = mimeForUploadKey(key);
  if (!mime) throw badRequest('Định dạng clip chưa hỗ trợ');
  const { path, sha256 } = await digestUploadedFile(storage, key);
  let durationSec: number;
  try {
    durationSec = await probeDuration(path);
  } catch {
    throw badRequest('Không đọc được clip - kiểm tra ffprobe trong môi trường API');
  }
  if (!Number.isFinite(durationSec) || durationSec < 0.5) throw badRequest('Clip quá ngắn (tối thiểu 0.5 giây)');
  if (durationSec > SCENE_VIDEO_MAX_SECONDS) throw badRequest(`Clip tối đa ${SCENE_VIDEO_MAX_SECONDS} giây`);

  let asset = await findAssetBySha(db, { workspaceId: params.workspaceId, sha256 });
  if (!asset) {
    try {
      asset = await insertAsset(db, {
        id: newId('asset'),
        workspaceId: params.workspaceId,
        kind: 'scene_clip',
        storageKey: key,
        sha256,
        mime,
        productId: found.product.id,
        source: 'self',
      });
    } catch (err) {
      const raced = await findAssetBySha(db, { workspaceId: params.workspaceId, sha256 });
      if (!raced) throw err;
      asset = raced;
    }
  }
  if (!asset) throw new Error('không tạo được asset clip cảnh');

  const result = await applySceneVideo(db, {
    workspaceId: params.workspaceId,
    userId: params.userId,
    videoId: params.videoId,
    sceneId: params.sceneId,
    versionId: params.versionId,
    assetId: asset.id,
  });
  if (!result.ok) throw sceneWriteError(result.reason, result.message);
  return {
    assetId: asset.id,
    url: mediaUrl(asset.storageKey),
    versionId: result.versionId,
    versionNo: result.versionNo,
    durationSec: Math.round(durationSec * 100) / 100,
  };
}

export interface UploadSceneVideoParams {
  workspaceId: string;
  userId: string;
  videoId: string;
  sceneId: string;
  versionId: string;
  dataUrl: string;
}

export interface UploadedSceneVideo {
  assetId: string;
  url: string;
  versionId: string;
  versionNo: number;
  durationSec: number;
}

const SCENE_VIDEO_DATA_URL = /^data:(video\/(?:mp4|webm|quicktime));base64,([A-Za-z0-9+/=]+)$/;
const SCENE_VIDEO_EXT: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
const SCENE_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
const SCENE_VIDEO_MAX_SECONDS = 60;

/**
 * Upload clip thật cho một cảnh (đường "ghép từ video"): lưu `asset(kind=scene_clip)` rồi gắn vào
 * spec bằng version mới. Clip giữ nguyên tiếng của nó — worker không sinh TTS đè lên cảnh `video`.
 */
export async function uploadSceneVideo(
  db: Db,
  storage: Storage,
  params: UploadSceneVideoParams,
): Promise<UploadedSceneVideo> {
  const found = await findVideoWithProduct(db, { workspaceId: params.workspaceId, videoId: params.videoId });
  if (!found) throw notFound('Không tìm thấy video');
  if (!SCENE_IMAGE_STATUSES.includes(found.video.status)) {
    throw conflict('Chỉ đổi clip được khi video chờ duyệt, cần sửa, sẵn sàng hoặc lỗi');
  }
  const version = await findOwnedVersion(db, {
    workspaceId: params.workspaceId,
    videoId: params.videoId,
    versionId: params.versionId,
  });
  if (!version) throw notFound('Không tìm thấy phiên bản video');
  if (!version.spec.scenes.some((scene) => scene.id === params.sceneId)) throw badRequest(`Không có cảnh ${params.sceneId}`);

  const match = SCENE_VIDEO_DATA_URL.exec(params.dataUrl);
  const mime = match?.[1];
  const base64 = match?.[2];
  if (!mime || !base64) throw badRequest('Clip phải là data URL base64 (mp4, webm hoặc mov)');
  const ext = SCENE_VIDEO_EXT[mime];
  if (!ext) throw badRequest(`Định dạng clip chưa hỗ trợ: ${mime}`);
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.byteLength === 0) throw badRequest('Clip rỗng');
  if (bytes.byteLength > SCENE_VIDEO_MAX_BYTES) throw badRequest('Clip tối đa 25 MB');

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  let asset = await findAssetBySha(db, { workspaceId: params.workspaceId, sha256 });
  let durationSec: number;
  if (asset) {
    durationSec = await probeDuration(await storage.materialize(asset.storageKey));
  } else {
    const storageKey = sceneVideoKey(params.workspaceId, params.videoId, `${randomUUID()}.${ext}`);
    const stored = await storage.put(storageKey, bytes);
    try {
      durationSec = await probeDuration(storage.path(stored.key));
    } catch {
      throw badRequest('Không đọc được clip - kiểm tra ffprobe trong môi trường API');
    }
    if (!Number.isFinite(durationSec) || durationSec < 0.5) throw badRequest('Clip quá ngắn (tối thiểu 0.5 giây)');
    if (durationSec > SCENE_VIDEO_MAX_SECONDS) throw badRequest(`Clip tối đa ${SCENE_VIDEO_MAX_SECONDS} giây`);
    try {
      asset = await insertAsset(db, {
        id: newId('asset'),
        workspaceId: params.workspaceId,
        kind: 'scene_clip',
        storageKey: stored.key,
        sha256,
        mime,
        productId: found.product.id,
        source: 'self',
      });
    } catch (err) {
      const raced = await findAssetBySha(db, { workspaceId: params.workspaceId, sha256 });
      if (!raced) throw err;
      asset = raced;
    }
  }

  if (!asset) throw new Error('không tạo được asset clip cảnh');
  const result = await applySceneVideo(db, {
    workspaceId: params.workspaceId,
    userId: params.userId,
    videoId: params.videoId,
    sceneId: params.sceneId,
    versionId: params.versionId,
    assetId: asset.id,
  });
  if (!result.ok) throw sceneWriteError(result.reason, result.message);
  return {
    assetId: asset.id,
    url: mediaUrl(asset.storageKey),
    versionId: result.versionId,
    versionNo: result.versionNo,
    durationSec: Math.round(durationSec * 100) / 100,
  };
}

export interface ReviseVideoSceneParams {  workspaceId: string;
  userId: string;
  videoId: string;
  sceneId: string;
  versionId: string;
  instruction?: string | undefined;
}

/** Nhờ AI viết lại một cảnh; worker sẽ đưa video quay lại hộp duyệt. */
export async function requestVideoSceneRevision(
  db: Db,
  temporal: TemporalClient,
  params: ReviseVideoSceneParams,
): Promise<{ workflowId: string }> {
  const result = await requestSceneRevision(db, temporal, params);
  if (!result.ok) throw sceneWriteError(result.reason, result.message);
  return { workflowId: result.workflowId };
}

/** Dựng preview cho phiên bản đang chờ duyệt mà chưa có mp4 (video cũ hoặc vừa sửa cảnh). */
export async function requestVideoPreview(
  db: Db,
  temporal: TemporalClient,
  params: { workspaceId: string; videoId: string; versionId: string },
): Promise<{ workflowId: string; runId: string | null }> {
  const found = await findVideoWithProduct(db, { workspaceId: params.workspaceId, videoId: params.videoId });
  if (!found) throw notFound('Không tìm thấy video');
  if (found.video.currentVersionId !== params.versionId) {
    throw conflict('Video đã có phiên bản mới hơn, tải lại để xem');
  }
  if (!PREVIEW_STATUSES.includes(found.video.status)) {
    throw conflict(`Chỉ dựng preview khi video đang chờ duyệt (hiện ${found.video.status})`);
  }
  return startPreviewWorkflow(temporal, {
    workspaceId: params.workspaceId,
    videoId: params.videoId,
    versionId: params.versionId,
  });
}

export interface GenerateSceneImageParams {  workspaceId: string;
  userId: string;
  videoId: string;
  sceneId: string;
  versionId: string;
  prompt: string;
  ffmpegBin?: string;
}

export interface GeneratedSceneImage {
  versionId: string;
  versionNo: number;
  url: string | null;
  sceneImages: Record<string, string>;
}

/**
 * Đổi prompt ảnh AI của một cảnh rồi sinh ảnh mới ngay (chỉ cảnh đó; ảnh các cảnh khác đã cache).
 * Kịch bản/lời thoại không đổi — đúng ý "giữ mạch video, chỉ đổi ảnh".
 */
export async function generateSceneImage(
  db: Db,
  storage: Storage,
  providers: ProviderSet,
  params: GenerateSceneImageParams,
): Promise<GeneratedSceneImage> {
  const result = await setSceneImagePrompt(db, {
    ...params,
    variant: randomUUID().slice(0, 12),
  });
  if (!result.ok) throw sceneWriteError(result.reason, result.message);

  const version = await findVideoVersion(db, {
    workspaceId: params.workspaceId,
    videoId: params.videoId,
    versionId: result.versionId,
  });
  if (!version) throw notFound('Không tìm thấy phiên bản video vừa tạo');

  try {
    await ensureSceneImages(db, storage, providers, {
      workspaceId: params.workspaceId,
      spec: version.spec,
      videoId: params.videoId,
      sceneId: params.sceneId,
      ...(params.ffmpegBin ? { ffmpegBin: params.ffmpegBin } : {}),
    });
  } catch (err) {
    if (err instanceof AiImageQualityError) {
      await markVideoImageQualityFailed(db, { videoId: params.videoId, versionId: version.id, kind: 'preview', reason: err.message });
      throw new AppError(422, 'Unprocessable Entity', err.message);
    }
    const detail = err instanceof Error ? err.message : 'không sinh được ảnh AI';
    if (detail.includes('hạn mức')) throw tooManyRequests(detail);
    throw err;
  }

  const sceneImages = await sceneImageUrls(db, params.workspaceId, version.spec, providers.image);
  return {
    versionId: result.versionId,
    versionNo: result.versionNo,
    url: sceneImages[params.sceneId] ?? null,
    sceneImages,
  };
}

export interface VideoVersionList {
  currentVersionId: string | null;
  versions: VideoVersionSummary[];
}

/** Lịch sử version để review/khôi phục; video phải thuộc workspace hiện tại. */
export async function listVersions(
  db: Db,
  params: { workspaceId: string; videoId: string },
): Promise<VideoVersionList> {
  const found = await findVideoWithProduct(db, params);
  if (!found) throw notFound('Không tìm thấy video');
  const versions = await listVideoVersions(db, params);
  return { currentVersionId: found.video.currentVersionId, versions };
}

export interface RestoreVideoParams {
  workspaceId: string;
  userId: string;
  videoId: string;
  versionId: string;
}

export interface VideoVersionDetail {
  version: VideoVersion;
  check: VideoCheck | null;
  isCurrent: boolean;
  /** sceneId → URL media để tab lịch sử hiển thị được ảnh của cảnh. */
  sceneImages: Record<string, string>;
}

/** Chi tiết một version (spec + kiểm tra) để xem trong tab lịch sử. */
export async function getVersionDetail(
  db: Db,
  params: { workspaceId: string; videoId: string; versionId: string; imageProvider: ProviderSet['image'] },
): Promise<VideoVersionDetail> {
  const found = await findVideoWithProduct(db, { workspaceId: params.workspaceId, videoId: params.videoId });
  if (!found) throw notFound('Không tìm thấy video');
  const version = await findVideoVersion(db, params);
  if (!version) throw notFound('Không tìm thấy phiên bản video');
  const bundle = await findVersionBundle(db, version.id);
  return {
    version,
    check: bundle.check,
    isCurrent: found.video.currentVersionId === version.id,
    sceneImages: await sceneImageUrls(db, params.workspaceId, version.spec, params.imageProvider),
  };
}

/** Khôi phục version cũ thành version mới, đưa video về trạng thái chờ duyệt. */
export async function restoreVideo(db: Db, params: RestoreVideoParams): Promise<{ versionId: string; versionNo: number }> {
  const result = await restoreVersion(db, params);
  if (!result.ok) {
    if (result.reason === 'not_found') throw notFound(result.message);
    if (result.reason === 'invalid') throw badRequest(result.message);
    throw conflict(result.message);
  }
  return { versionId: result.versionId, versionNo: result.versionNo };
}

export interface SubmitReviewParams {
  workspaceId: string;
  userId: string;
  videoId: string;
  versionId: string;
  decision: ReviewDecision;
}

/** Duyệt video; duyệt xong thì start workflow render bản cuối (idempotent theo phiên bản). */
export async function submitReview(db: Db, temporal: TemporalClient, params: SubmitReviewParams): Promise<Video> {
  const result = await reviewVideo(db, params);
  if (!result.ok) {
    // Chưa có video → 404; sai trạng thái hoặc phiên bản cũ → 409 (client tải lại rồi thử lại).
    throw result.reason === 'not_found' ? notFound(result.message) : conflict(result.message);
  }
  if (params.decision === 'approve') {
    await startRenderFinalWorkflow(temporal, { workspaceId: params.workspaceId, videoId: params.videoId, versionId: params.versionId });
  }
  return result.video;
}

export interface AddSceneNoteParams {
  workspaceId: string;
  userId: string;
  videoId: string;
  input: AddReviewNoteInput;
}

/** Ghi chú theo cảnh: chỉ cho cảnh có thật trong phiên bản đang xem của đúng video. */
export async function addSceneNote(db: Db, params: AddSceneNoteParams): Promise<ReviewNote> {
  const { versionId, sceneId, text } = params.input;
  const version = await findOwnedVersion(db, { workspaceId: params.workspaceId, videoId: params.videoId, versionId });
  if (!version) throw notFound('Không tìm thấy phiên bản video');
  if (!version.spec.scenes.some((scene) => scene.id === sceneId)) throw badRequest(`Không có cảnh ${sceneId}`);

  return insertReviewNote(db, { videoVersionId: versionId, sceneId, userId: params.userId, text });
}
