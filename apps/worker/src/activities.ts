import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApplicationFailure, Context } from '@temporalio/activity';
import {
  AiImageQualityError,
  and,
  applyScenePatch,
  asset,
  beginVideoBatch,
  buildColorSceneArgs,
  buildConcatArgs,
  buildDraftPrompt,
  buildDraftSpec,
  buildDraftSystemPrompt,
  buildImageSceneArgs,
  buildVideoSceneArgs,
  buildRecordedNarrationArgs,
  recordedSceneDurations,
  clipSceneDuration,
  buildMusicMixArgs,
  buildTextBurnArgs,
  buildTextFilters,
  callProvider,
  canRunFinalRender,
  draftOutcome,
  PREVIEW_STATUSES,
  checkHardRules,
  channel,
  claimPublication,
  completePublication,
  completeVideoBatch,
  createPublisher,
  createScriptVersion,
  createVersion,
  deriveFfprobeBin,
  ensureSceneImages,
  ensureSceneAudio,
  resolveMusicTracks,
  eq,
  estimateSceneDuration,
  narrationSeconds,
  extractJson,
  failPublication,
  findReusableRender,
  loadPublicationForWorker,
  loadScript,
  markScriptFailed,
  markVideoFailed,
  markVideoImageQualityFailed,
  newId,
  probeMediaInfo,
  product,
  productImageIds,
  RENDER_PRESET_VERSION,
  readImageSize,
  render,
  renderPreset,
  renderSpecHash,
  renderVideoKey,
  runFfmpeg,
  templateContentFor,
  transitionScript,
  transitionVideo,
  validateRenderOutput,
  video,
  videoCheck,
  videoVersion,
  writeConcatList,
  type RenderPreset,
  type SceneAudio,
  type SceneImageAsset,
  type ScriptWriteInput,
  type TemplateContent,
  type ImageSize,
  type VideoDraftInput,
  type VideoDraftBatchInput,
  type VideoDraftBatchItemResult,
  type VideoPublishInput,
  type VideoRenderFinalInput,
  type VideoReviseInput,
  type VideoSpec,
} from '@affilio/core';
import { z } from 'zod';
import type {
  DraftResult,
  MarkFailedInput,
  MarkScriptFailedInput,
  RenderPreviewInput,
  RenderResult,
  ReviseResult,
  ScriptResult,
  WorkerDeps,
} from '#src/types.ts';

const REVISE_SYSTEM_PROMPT = [
  'Bạn viết lại đúng MỘT cảnh trong kịch bản video ngắn bán hàng affiliate tiếng Việt.',
  'Cảnh mới phải khớp mạch với cảnh TRƯỚC và cảnh SAU: không lặp ý/câu chữ, câu mở phải nối được với cảnh trước.',
  'Giữ nguyên vai trò cảnh, độ dài tương đương bản cũ (1–2 câu, tối đa 400 ký tự).',
  'Không cam kết tuyệt đối, không thêm thông tin sản phẩm ngoài dữ liệu được cung cấp.',
  'Trả về DUY NHẤT JSON: {"narration":"..."}',
].join('\n');

const revisedSceneSchema = z.object({ narration: z.string().trim().min(1).max(400) });

/** Kích thước ảnh thật của một cảnh, đọc 1 lần mỗi tệp (chọn cover hay blur-pad khi render). */
const imageSizeCache = new Map<string, ImageSize | null>();

async function probeImageSize(path: string): Promise<ImageSize | null> {
  if (imageSizeCache.has(path)) return imageSizeCache.get(path) ?? null;
  let size: ImageSize | null;
  try {
    size = readImageSize(await readFile(path));
  } catch {
    size = null;
  }
  imageSizeCache.set(path, size);
  return size;
}

/** Dữ liệu ghép prompt sửa cảnh: phải đủ ngữ cảnh để cảnh mới khớp các cảnh còn lại. */
interface RevisePromptInput {
  productName: string;
  tone: string;
  totalScenes: number;
  /** Vị trí cảnh trong kịch bản (1-based) để AI biết đang ở đầu/giữa/cuối. */
  sceneIndex: number;
  role: string;
  /** Gợi ý nội dung của template cho cảnh này. */
  brief?: string | undefined;
  narration: string;
  prev?: { role: string; narration: string } | undefined;
  next?: { role: string; narration: string } | undefined;
  instruction: string | null;
}

/** Gợi ý cho LLM: sản phẩm, vị trí cảnh, hai cảnh kề, lời thoại hiện tại và chỉ dẫn của người duyệt. */
function buildRevisePrompt(input: RevisePromptInput): string {
  return [
    `Sản phẩm: ${input.productName}`,
    `Giọng điệu kênh: ${input.tone}`,
    `Cảnh ${input.sceneIndex}/${input.totalScenes} — vai trò: ${input.role}${input.brief ? ` (định dạng gợi ý: ${input.brief})` : ''}`,
    input.prev ? `Cảnh trước (${input.prev.role}): "${input.prev.narration}"` : 'Đây là cảnh đầu tiên, không có cảnh trước.',
    input.next ? `Cảnh sau (${input.next.role}): "${input.next.narration}"` : 'Đây là cảnh cuối, không có cảnh sau.',
    `Lời thoại hiện tại của cảnh này: "${input.narration}"`,
    input.instruction
      ? `Yêu cầu của người duyệt: ${input.instruction}`
      : 'Yêu cầu: viết một phương án KHÁC cho cảnh này — tự nhiên và hấp dẫn hơn bản hiện tại, giữ nguyên ý chính và vai trò cảnh.',
    'Ràng buộc: không lặp lại câu chữ hoặc ý của cảnh trước và cảnh sau; phải chuyển ý mượt từ cảnh trước sang cảnh sau.',
  ].join('\n');
}

/**
 * Activity = phần có I/O (DB, LLM, FFmpeg). Temporal tự retry khi activity ném lỗi,
 * nên mỗi activity phải idempotent: chạy lại sau khi đã xong một phần không được làm hỏng dữ liệu.
 */
export function createActivities(deps: WorkerDeps) {
  const { db, providers, storage } = deps;
  const ffmpegBin = deps.config.FFMPEG_BIN;
  const ffprobeBin = deps.config.FFPROBE_BIN !== 'ffprobe' ? deps.config.FFPROBE_BIN : deriveFfprobeBin(ffmpegBin);

  function activityLog() {
    const info = Context.current().info;
    return deps.logger.child({ workflowId: info.workflowExecution?.workflowId, activity: info.activityType, attempt: info.attempt });
  }

  async function prepareSceneImages(input: Parameters<typeof ensureSceneImages>[3] & {
    videoId: string; versionId: string; kind: 'preview' | 'final';
  }) {
    try {
      return await ensureSceneImages(db, storage, providers, { ...input, ffmpegBin });
    } catch (error) {
      if (!(error instanceof AiImageQualityError)) throw error;
      await markVideoImageQualityFailed(db, { ...input, reason: error.message });
      throw ApplicationFailure.nonRetryable(error.message, error.name);
    }
  }

  /**
   * Ghi/cập nhật dòng `render` cho (version, kind) — dùng chung cho cả render mới và dùng lại
   * bản render đã có trong cache (`spec_hash`).
   */
  async function saveRenderResult(params: {
    versionId: string;
    kind: RenderPreset['name'];
    assetId: string;
    specHash: string;
  }): Promise<void> {
    const { versionId, kind, assetId, specHash } = params;
    const [current] = await db
      .select()
      .from(render)
      .where(and(eq(render.videoVersionId, versionId), eq(render.kind, kind)));
    if (current) {
      await db
        .update(render)
        .set({ status: 'done', assetId, presetVersion: RENDER_PRESET_VERSION, specHash, error: null, finishedAt: new Date() })
        .where(eq(render.id, current.id));
      return;
    }
    await db.insert(render).values({
      id: newId('render'),
      videoVersionId: versionId,
      kind,
      status: 'done',
      assetId,
      presetVersion: RENDER_PRESET_VERSION,
      specHash,
      finishedAt: new Date(),
    });
  }

  /**
   * Dựng mp4 từ spec: mỗi cảnh → clip (ảnh + zoompan) rồi ghép bằng concat demuxer (không re-encode).
   * Trước khi render, tra cache theo `renderSpecHash` (spec + tỉ lệ xuất + preset): đổi khung hình rồi
   * quay lại khung cũ sẽ dùng lại đúng mp4 cũ, không tốn thêm lần ffmpeg nào và URL không đổi.
   */
  async function renderSpecVideo(params: {
    workspaceId: string;
    videoId: string;
    versionId: string;
    spec: VideoSpec;
    images: readonly SceneImageAsset[];
    /** Giọng đọc từng cảnh (đã tổng hợp/tái dùng ở `ensureSceneAudio`). */
    audios: readonly SceneAudio[];
    preset: RenderPreset;
    signal?: AbortSignal;
  }): Promise<{ assetId: string; storageKey: string; durationSec: number }> {
    const { workspaceId, videoId, versionId, spec, images, audios, preset } = params;
    const specHash = renderSpecHash(spec, preset);
    const plannedDurations = spec.scenes.map(estimateSceneDuration);
    const recording = spec.recordedNarration;
    const recordedDurations = recording ? recordedSceneDurations(plannedDurations, recording.durationSec, preset.fps) : null;
    const estimatedTotal = (recordedDurations ?? plannedDurations).reduce((sum, seconds) => sum + seconds, 0);
    const reusable = await findReusableRender(db, storage, {
      workspaceId,
      kind: preset.name,
      specHash,
      presetVersion: RENDER_PRESET_VERSION,
    });
    if (reusable) {
      await saveRenderResult({ versionId, kind: preset.name, assetId: reusable.assetId, specHash });
      activityLog().info({ versionId, kind: preset.name, specHash }, 'dùng lại bản render đã có (cache khung hình)');
      return { assetId: reusable.assetId, storageKey: reusable.storageKey, durationSec: estimatedTotal };
    }

    const ctx = Context.current();
    const dir = await mkdtemp(join(tmpdir(), `affilio-${preset.name}-`));
    /**
     * ffmpeg một cảnh clip dài (tới 60s) hoặc bước burn/mix có thể chạy vài phút mà không có
     * heartbeat → Temporal kill activity vì heartbeat timeout 2 phút. Gửi heartbeat định kỳ trong lúc chạy.
     */
    const runStep = async (args: string[], stage: string): Promise<void> => {
      const timer = setInterval(() => ctx.heartbeat({ stage }), 30_000);
      try {
        await runFfmpeg(args, { bin: ffmpegBin, signal: params.signal });
      } finally {
        clearInterval(timer);
      }
    };
    try {
      const clips: string[] = [];
      let total = 0;
      const sceneTimings: { sceneId: string; start: number; duration: number }[] = [];

      for (const [index, scene] of spec.scenes.entries()) {
        const audio = audios.find((item) => item.sceneId === scene.id);
        const output = join(dir, `scene-${index + 1}.mp4`);
        const image = images.find((item) => item.sceneId === scene.id);
        // `video` = clip tải lên; `ai_clip` đã có asset = clip do AI reference-to-video sinh ra.
        const isVideoScene = (scene.visual.type === 'video' || scene.visual.type === 'ai_clip') && Boolean(image?.path);

        // Cảnh clip: cắt theo thời lượng phân cảnh (scene.duration, không có thì ước lượng từ lời thoại).
        // Cần probe clip trước để biết độ dài thật và có tiếng hay không.
        const mediaInfo = !recording && isVideoScene && image?.path
          ? await probeMediaInfo(image.path, { bin: ffprobeBin, ...(params.signal ? { signal: params.signal } : {}) })
          : null;
        const plannedDuration = plannedDurations[index] ?? estimateSceneDuration(scene);
        // Cảnh ảnh: dài bằng giọng đọc thật (nếu có) để khớp tiếng và hình.
        const durationSec = recordedDurations?.[index] ?? (mediaInfo
          ? clipSceneDuration(plannedDuration, mediaInfo.durationSec)
          : Math.max(plannedDuration, audio ? audio.durationSec + 0.15 : 0));
        sceneTimings.push({ sceneId: scene.id, start: total, duration: durationSec });

        // Ảnh lệch tỉ lệ khung (vd. AI trả ảnh vuông) sẽ được blur-pad thay vì cắt mất nội dung.
        const sourceSize = isVideoScene ? null : image?.path ? await probeImageSize(image.path) : null;
        const args =
          isVideoScene && image?.path
            ? buildVideoSceneArgs({
                clip: image.path,
                output,
                durationSec,
                preset,
                hasAudio: mediaInfo?.hasAudio ?? false,
                padVideo: Boolean(recording),
              })
            : image?.path
              ? buildImageSceneArgs({
                  image: image.path,
                  output,
                  durationSec,
                  motion: scene.visual.motion,
                  preset,
                  ...(sourceSize ? { sourceSize } : {}),
                  ...(audio ? { audio: audio.path } : {}),
                })
              : // Chưa có ảnh/clip → dùng nền màu để video vẫn ra được.
                buildColorSceneArgs({ color: '#1c1917', output, durationSec, preset, ...(audio ? { audio: audio.path } : {}) });

        if (mediaInfo) {
          activityLog().info({ sceneId: scene.id, durationSec: mediaInfo.durationSec, hasAudio: mediaInfo.hasAudio }, 'cảnh clip');
        }
        await runStep(args, 'scene');
        clips.push(output);
        total += durationSec;
        ctx.heartbeat({ stage: 'scene', index: index + 1, total: spec.scenes.length });
      }

      const listPath = join(dir, 'clips.txt');
      await writeConcatList(listPath, clips);
      const outputPath = join(dir, `${preset.name}.mp4`);
      await runStep(buildConcatArgs({ listPath, output: outputPath }), 'concat');

      // Burn chữ vào hình (re-encode một lần) rồi mix nhạc nền với giọng đọc.
      let finalPath = outputPath;
      if (recording) {
        const [source] = await db.select({ storageKey: asset.storageKey }).from(asset)
          .where(and(eq(asset.workspaceId, workspaceId), eq(asset.id, recording.assetId)));
        if (!source) throw new Error('Không tìm thấy tệp giọng đọc của video');
        const narration = await storage.materialize(source.storageKey);
        const narrated = join(dir, 'narrated.mp4');
        await runStep(buildRecordedNarrationArgs({ input: finalPath, narration, output: narrated }), 'narration');
        finalPath = narrated;
      }
      const textFilters = await buildTextFilters({
        layers: spec.edit?.textLayers ?? [],
        width: preset.width,
        height: preset.height,
        fontDir: deps.config.FONT_DIR,
      });
      if (textFilters) {
        const burned = join(dir, 'text.mp4');
        await runStep(buildTextBurnArgs({ input: finalPath, output: burned, filters: textFilters, preset }), 'text');
        finalPath = burned;
        ctx.heartbeat({ stage: 'text' });
      }

      const musicTracks = await resolveMusicTracks(deps.config.MUSIC_DIR, spec.edit?.audioTracks ?? []);
      if (musicTracks.length > 0) {
        const mixed = join(dir, 'music.mp4');
        await runStep(buildMusicMixArgs({ input: finalPath, tracks: musicTracks, output: mixed }), 'music');
        finalPath = mixed;
        ctx.heartbeat({ stage: 'music' });
      }

      // Kiểm tra file trước khi lưu: thiếu tiếng / tiếng lệch độ dài / AAC hỏng → fail rõ ràng,
      // thay vì đẩy lên storage một mp4 phát được nửa chừng.
      const validation = await validateRenderOutput(finalPath, {
        ffmpegBin,
        ffprobeBin,
        ...(params.signal ? { signal: params.signal } : {}),
      });
      ctx.heartbeat({ stage: 'validate', ...validation });
      activityLog().info(validation, 'bản render hợp lệ');

      const storageKey = renderVideoKey(workspaceId, videoId, `${versionId}-${preset.name}.mp4`);
      const stored = await storage.putFile(storageKey, finalPath);

      const [existing] = await db
        .select()
        .from(asset)
        .where(and(eq(asset.workspaceId, workspaceId), eq(asset.sha256, stored.sha256)));
      const renderMeta = {
        w: preset.width,
        h: preset.height,
        duration: Math.round(total * 100) / 100,
        sceneTimings,
      };
      const created =
        existing ??
        (
          await db
            .insert(asset)
            .values({
              id: newId('asset'),
              workspaceId,
              kind: 'render',
              storageKey: stored.key,
              sha256: stored.sha256,
              mime: 'video/mp4',
              productId: spec.product_id,
              source: 'self',
              meta: renderMeta,
            })
            .returning()
        )[0];
      if (!created) throw new Error('không lưu được asset của video render');
      // Bản render cũ được dùng lại theo sha cũng cần bổ sung sceneTimings cho UI.
      if (existing && !existing.meta?.sceneTimings?.length) {
        await db.update(asset).set({ meta: { ...existing.meta, ...renderMeta } }).where(eq(asset.id, existing.id));
      }

      await saveRenderResult({ versionId, kind: preset.name, assetId: created.id, specHash });
      return { assetId: created.id, storageKey: stored.key, durationSec: total };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /**
   * Gọi AI viết kịch bản theo template rồi ghép thành spec hợp lệ.
   * Hết hạn mức ngày → trả `deferred` để workflow ngủ tới lúc reset; kịch bản hỏng → ném lỗi để Temporal thử lại.
   */
  async function generateSpec(input: {
    workspaceId: string;
    /** Có khi AI viết thẳng cho video (CLI); viết kịch bản thì không gắn video. */
    videoId?: string | undefined;
    product: { id: string; name: string; description: string | null; category: string | null };
    template: { id: string; version: number } | undefined;
    content: TemplateContent;
    images: readonly string[];
    series?: string | null;
  }): Promise<{ kind: 'deferred'; retryAt: string } | { kind: 'spec'; spec: VideoSpec }> {
    const ctx = Context.current();
    const { content } = input;
    const request = {
      system: buildDraftSystemPrompt(content),
      prompt: input.series ? `${buildDraftPrompt(input.product)}\nSeries của kênh: ${input.series}` : buildDraftPrompt(input.product),
      // Kịch bản 5 cảnh + phần suy luận của gpt-oss: 800 token là bị cắt giữa JSON.
      maxTokens: deps.config.LLM_SCRIPT_MAX_TOKENS,
    };
    const llm = providers.llm;
    const outcome = await callProvider(
      db,
      {
        workspaceId: input.workspaceId,
        purpose: 'script',
        provider: llm.provider,
        model: llm.model,
        estUnits: llm.estimateUnits(request),
        dailyLimit: providers.dailyLimits[llm.provider],
        jobId: ctx.info.workflowExecution?.workflowId ?? ctx.info.activityId,
        ...(input.videoId ? { videoId: input.videoId } : {}),
        prompt: request.prompt,
      },
      () => llm.complete(request, ctx.cancellationSignal),
      (text) => text,
    );
    if (!outcome.ok) {
      activityLog().warn({ retryAt: outcome.retryAt }, 'hết hạn mức AI trong ngày, dời lại');
      return { kind: 'deferred', retryAt: outcome.retryAt.toISOString() };
    }

    const built = buildDraftSpec({
      llmText: outcome.value,
      productId: input.product.id,
      productImageIds: input.images,
      voice: content.voice,
      roles: content.scenes.map((scene) => scene.role),
      templateContent: content,
      ...(input.template ? { template: input.template } : {}),
    });
    if (!built.ok) {
      // Ghi đuôi câu trả lời để biết bị cắt cụt hay sai định dạng khi debug.
      activityLog().warn({ tail: outcome.value.slice(-400), errors: built.errors }, 'kịch bản LLM không hợp lệ');
      throw new Error(`kịch bản LLM không hợp lệ: ${built.errors.join('; ')}`);
    }
    return { kind: 'spec', spec: built.value };
  }

  return {
    async beginVideoBatch(input: VideoDraftBatchInput): Promise<string[] | null> {
      return beginVideoBatch(db, input);
    },

    async completeVideoBatch(input: VideoDraftBatchInput, results: VideoDraftBatchItemResult[]): Promise<void> {
      await completeVideoBatch(db, input, results);
    },

    /**
     * AI viết (hoặc viết lại) một kịch bản trong thư viện: writing → ready, ghi `script_version` kèm kết quả kiểm luật.
     * Không tạo video; người dùng xem/sửa rồi bấm "Tạo video" khi muốn.
     */
    async draftScript({ workspaceId, scriptId }: ScriptWriteInput): Promise<ScriptResult> {
      const log = activityLog();
      const found = await loadScript(db, workspaceId, scriptId);
      if (!found) return { kind: 'skipped', reason: 'kịch bản không còn tồn tại' };
      const { script } = found;

      // Lần thử trước đã commit xong nhưng chết trước khi báo về Temporal → trả lại đúng kết quả cũ.
      // (Viết lại luôn chuyển về `writing` trước khi start, nên `ready` ở đây chỉ có thể là kết quả của lần này.)
      if (script.status === 'ready' && script.currentVersionId) return { kind: 'scripted', versionId: script.currentVersionId };
      if (script.status !== 'writing') return { kind: 'skipped', reason: `kịch bản đang ở trạng thái ${script.status}` };

      const [p] = await db.select().from(product).where(eq(product.id, script.productId));
      if (!p) return { kind: 'skipped', reason: 'sản phẩm không còn tồn tại' };

      const content = await templateContentFor(db, workspaceId, script.templateId);
      const images = await productImageIds(db, workspaceId, p.id);
      const generated = await generateSpec({
        workspaceId,
        product: p,
        template: script.templateId ? { id: script.templateId, version: script.templateVersion ?? 1 } : undefined,
        content,
        images,
      });
      if (generated.kind === 'deferred') return generated;
      const spec = generated.spec;

      // Luật cứng chỉ ghi nhận để người dùng thấy và sửa; chặn ở bước tạo video.
      const rules = checkHardRules(spec, { affiliateUrl: p.affiliateUrl, productAssetIds: images });
      const versionId = await db.transaction(async (tx) => {
        const version = await createScriptVersion(tx, {
          scriptId,
          spec,
          source: 'ai_draft',
          rules,
          parentVersionId: script.currentVersionId,
          changeSummary: script.currentVersionId ? 'AI viết lại kịch bản' : 'kịch bản AI',
        });
        const moved = await transitionScript(tx, { scriptId, from: ['writing'], to: 'ready' });
        if (!moved) throw new Error('trạng thái kịch bản vừa đổi trong lúc lưu');
        return version.id;
      });

      log.info({ scriptId, versionId, failedRules: rules.filter((r) => !r.passed).map((r) => r.rule) }, 'AI đã viết xong kịch bản');
      return { kind: 'scripted', versionId };
    },

    /**
     * AI viết + dựng nháp (CLI): queued → drafting → auto_check → previewing | rejected_auto (mục 4 plan v4).
     * Kịch bản người dùng đã xác nhận (`versionId`): video đã ở auto_check từ lúc confirm → previewing.
     */
    async draftVideo({ workspaceId, videoId, versionId: confirmedVersionId }: VideoDraftInput): Promise<DraftResult> {
      const log = activityLog();
      const [row] = await db
        .select({ video, product, tone: channel.tone, series: channel.series })
        .from(video)
        .innerJoin(product, eq(product.id, video.productId))
        .leftJoin(channel, and(eq(channel.id, video.channelId), eq(channel.workspaceId, video.workspaceId)))
        .where(eq(video.id, videoId));
      if (!row) return { kind: 'skipped', reason: 'video không còn tồn tại' };

      // Lần thử trước đã commit xong nhưng chết trước khi báo về Temporal → trả lại đúng kết quả cũ.
      const done = row.video.currentVersionId;
      if (confirmedVersionId && done !== confirmedVersionId) {
        return { kind: 'skipped', reason: 'phiên bản đã xác nhận không còn là bản hiện tại' };
      }
      if (done && (row.video.status === 'previewing' || row.video.status === 'rejected_auto')) {
        return { kind: 'drafted', versionId: done, passed: row.video.status === 'previewing' };
      }
      if (confirmedVersionId) {
        if (row.video.status !== 'auto_check') return { kind: 'skipped', reason: `video đang ở trạng thái ${row.video.status}` };
      } else if (row.video.status !== 'drafting') {
        const moved = await transitionVideo(db, { videoId, from: ['queued', 'failed'], to: 'drafting' });
        if (!moved) return { kind: 'skipped', reason: `video đang ở trạng thái ${row.video.status}` };
      }

      const content = await templateContentFor(db, workspaceId, row.video.templateId);
      const images = await productImageIds(db, workspaceId, row.product.id);

      // Hai đường vào: phiên bản người dùng đã xác nhận, hoặc AI viết mới hoàn toàn (luồng CLI).
      let spec: VideoSpec;
      if (confirmedVersionId) {
        const [confirmed] = await db.select().from(videoVersion).where(eq(videoVersion.id, confirmedVersionId));
        if (!confirmed || confirmed.videoId !== videoId) {
          return { kind: 'skipped', reason: `không tìm thấy phiên bản ${confirmedVersionId} của video` };
        }
        spec = confirmed.spec;
      } else {
        const generated = await generateSpec({
          workspaceId,
          videoId,
          product: row.product,
          template: row.video.templateId ? { id: row.video.templateId, version: row.video.templateVersion ?? 1 } : undefined,
          content: row.tone ? { ...content, tone: row.tone } : content,
          images,
          series: row.series,
        });
        if (generated.kind === 'deferred') return generated;
        spec = generated.spec;
      }

      const rules = checkHardRules(spec, { affiliateUrl: row.product.affiliateUrl, productAssetIds: images });
      const passed = rules.every((rule) => rule.passed);
      // Kịch bản người dùng đã duyệt: chỉ ghi nhận luật cứng để họ thấy, không tự loại khỏi hộp duyệt.
      const approved = Boolean(confirmedVersionId);
      const outcome = draftOutcome(approved, passed);

      const versionId = await db.transaction(async (tx) => {
        // Phiên bản đã xác nhận thì giữ nguyên, không sinh thêm phiên bản trùng nội dung.
        let id = confirmedVersionId;
        if (!id) {
          const version = await createVersion(tx, {
            videoId,
            spec,
            source: 'ai_draft',
            changeSummary: 'bản nháp AI',
          });
          id = version.id;
        }
        if (!confirmedVersionId) await transitionVideo(tx, { videoId, from: ['drafting'], to: 'auto_check' });
        await tx.insert(videoCheck).values({ id: newId('videoCheck'), videoVersionId: id, rules, passed });
        const moved = await transitionVideo(tx, { videoId, expectedVersionId: id, from: ['auto_check'], to: outcome.status });
        if (!moved) throw new Error('trạng thái hoặc phiên bản video vừa đổi trong lúc lưu nháp');
        return id;
      });

      log.info(
        { versionId, passed, approved, failedRules: rules.filter((r) => !r.passed).map((r) => r.rule) },
        'đã lưu kịch bản',
      );
      return { kind: 'drafted', versionId, passed: outcome.preview };
    },

    /**
     * Nhờ AI sửa một cảnh: needs_changes → revising → auto_check → previewing.
     * Luật cứng chỉ ghi nhận để người duyệt thấy, không tự đá video ra khỏi hộp duyệt.
     */
    async reviseScene({ workspaceId, videoId, versionId, sceneId, instruction }: VideoReviseInput): Promise<ReviseResult> {
      const ctx = Context.current();
      const log = activityLog();
      const [row] = await db
        .select({ video, product, tone: channel.tone })
        .from(video)
        .innerJoin(product, eq(product.id, video.productId))
        .leftJoin(channel, and(eq(channel.id, video.channelId), eq(channel.workspaceId, video.workspaceId)))
        .where(eq(video.id, videoId));
      if (!row) return { kind: 'skipped', reason: 'video không còn tồn tại' };

      // Lần thử trước đã commit phiên bản mới (parent = versionId) nhưng chết trước khi báo về → trả lại kết quả cũ.
      if (row.video.status === 'previewing' && row.video.currentVersionId) {
        const [current] = await db
          .select({ parentVersionId: videoVersion.parentVersionId })
          .from(videoVersion)
          .where(eq(videoVersion.id, row.video.currentVersionId));
        if (current?.parentVersionId === versionId) return { kind: 'revised', versionId: row.video.currentVersionId };
      }
      if (row.video.currentVersionId !== versionId || (row.video.status !== 'needs_changes' && row.video.status !== 'revising')) {
        return { kind: 'skipped', reason: `bản đã đổi hoặc không còn chờ AI sửa (trạng thái ${row.video.status})` };
      }

      const [version] = await db.select().from(videoVersion).where(eq(videoVersion.id, versionId));
      const scene = version?.spec.scenes.find((item) => item.id === sceneId);
      if (!version || !scene) return { kind: 'skipped', reason: `không tìm thấy cảnh ${sceneId}` };

      if (row.video.status === 'needs_changes') {
        const moved = await transitionVideo(db, { videoId, from: ['needs_changes'], to: 'revising' });
        if (!moved) return { kind: 'skipped', reason: 'trạng thái video vừa đổi' };
      }

      const sceneIndex = version.spec.scenes.findIndex((item) => item.id === sceneId);
      const prevScene = sceneIndex > 0 ? version.spec.scenes[sceneIndex - 1] : undefined;
      const nextScene = sceneIndex >= 0 ? version.spec.scenes[sceneIndex + 1] : undefined;
      const content = await templateContentFor(db, workspaceId, row.video.templateId);

      const request = {
        system: REVISE_SYSTEM_PROMPT,
        prompt: buildRevisePrompt({
          productName: row.product.name,
          tone: row.tone ?? content.tone,
          totalScenes: version.spec.scenes.length,
          sceneIndex: sceneIndex + 1,
          role: scene.role,
          brief: content.scenes[sceneIndex]?.brief,
          narration: scene.narration,
          prev: prevScene ? { role: prevScene.role, narration: prevScene.narration } : undefined,
          next: nextScene ? { role: nextScene.role, narration: nextScene.narration } : undefined,
          instruction,
        }),
        // gpt-oss là model reasoning: để 300 token là hết chỗ cho phần suy luận, content rỗng.
        maxTokens: deps.config.LLM_REVISE_MAX_TOKENS,
        // Cao hơn chút để phương án mới thật sự khác bản cũ.
        temperature: 0.8,
      };
      const llm = providers.llm;
      const outcome = await callProvider(
        db,
        {
          workspaceId,
          purpose: 'revise',
          provider: llm.provider,
          model: llm.model,
          estUnits: llm.estimateUnits(request),
          dailyLimit: providers.dailyLimits[llm.provider],
          jobId: ctx.info.workflowExecution?.workflowId ?? ctx.info.activityId,
          videoId,
          prompt: request.prompt,
        },
        () => llm.complete(request, ctx.cancellationSignal),
        (text) => text,
      );
      if (!outcome.ok) {
        log.warn({ retryAt: outcome.retryAt }, 'hết hạn mức AI trong ngày, dời lại');
        return { kind: 'deferred', retryAt: outcome.retryAt.toISOString() };
      }

      const parsed = revisedSceneSchema.safeParse(extractJson(outcome.value));
      if (!parsed.success) throw new Error('AI không trả về lời thoại cảnh hợp lệ');
      const patched = applyScenePatch(
        version.spec,
        {
          ops: [
            {
              op: 'update',
              sceneId,
              changes: { narration: parsed.data.narration, duration: narrationSeconds(parsed.data.narration, scene.voice.rate) },
            },
          ],
        },
        // Người dùng bấm gọi AI cho cảnh này → được phép ghi đè cảnh đã sửa tay.
        { kind: 'ai', targetSceneIds: [sceneId], allowLocked: true },
      );
      if (!patched.ok) throw new Error(`cảnh AI sửa không hợp lệ: ${patched.errors.join('; ')}`);

      const images = await productImageIds(db, workspaceId, row.product.id);
      const rules = checkHardRules(patched.value, { affiliateUrl: row.product.affiliateUrl, productAssetIds: images });
      const passed = rules.every((rule) => rule.passed);

      const newVersionId = await db.transaction(async (tx) => {
        const created = await createVersion(tx, {
          videoId,
          spec: patched.value,
          source: 'ai_revise',
          parentVersionId: versionId,
          changeSummary: `AI sửa cảnh ${sceneId}`,
        });
        await transitionVideo(tx, { videoId, from: ['revising'], to: 'auto_check' });
        await tx.insert(videoCheck).values({ id: newId('videoCheck'), videoVersionId: created.id, rules, passed });
        await transitionVideo(tx, { videoId, from: ['auto_check'], to: 'previewing' });
        return created.id;
      });

      log.info({ newVersionId, sceneId, passed }, 'AI đã sửa cảnh, chờ render preview');
      return { kind: 'revised', versionId: newVersionId };
    },

    /** Dựng bản preview 540p từ ảnh từng cảnh (ảnh AI sinh/dùng lại trước), rồi về chờ duyệt. */
    async renderPreview({ videoId, versionId }: RenderPreviewInput): Promise<RenderResult> {
      const ctx = Context.current();
      ctx.heartbeat({ stage: 'start' });
      const log = activityLog();
      const [v] = await db.select().from(video).where(eq(video.id, videoId));
      // Cho phép render lại từ `pending_review` (version chưa có mp4 hoặc vừa sửa cảnh).
      if (!v || !PREVIEW_STATUSES.includes(v.status) || v.currentVersionId !== versionId) {
        return { kind: 'skipped', reason: `preview không còn cần (trạng thái ${v?.status ?? 'không còn video'})` };
      }

      const [version] = await db.select().from(videoVersion).where(eq(videoVersion.id, versionId));
      if (!version) return { kind: 'skipped', reason: 'không tìm thấy phiên bản video' };

      // Sinh (hoặc dùng lại) ảnh Cloudflare cho các cảnh AI trước khi dựng video.
      const images = await prepareSceneImages({
        kind: 'preview',
        workspaceId: v.workspaceId,
        spec: version.spec,
        videoId,
        versionId,
        signal: ctx.cancellationSignal,
      });
      log.info({ versionId, generated: images.generated, reused: images.reused }, 'đã chuẩn bị ảnh cho cảnh AI');

      const audio = await ensureSceneAudio(db, storage, providers, {
        workspaceId: v.workspaceId,
        spec: version.spec,
        videoId,
        signal: ctx.cancellationSignal,
        ffprobeBin: ffprobeBin,
      });
      log.info({ versionId, generated: audio.generated, reused: audio.reused }, 'đã chuẩn bị giọng đọc');

      const rendered = await renderSpecVideo({
        workspaceId: v.workspaceId,
        videoId,
        versionId,
        spec: version.spec,
        images: images.images,
        audios: audio.audios,
        preset: renderPreset('preview', version.spec.edit?.outputSize ?? '9:16'),
        signal: ctx.cancellationSignal,
      });

      const moved = await transitionVideo(db, { videoId, expectedVersionId: versionId, from: [v.status], to: 'pending_review' });
      if (!moved) return { kind: 'skipped', reason: 'video đã đổi trong khi dựng preview' };
      log.info({ versionId, assetId: rendered.assetId, storageKey: rendered.storageKey, durationSec: rendered.durationSec }, 'preview xong, chờ duyệt');
      return { kind: 'done' };
    },

    /** Dựng bản cuối 1080p (dùng lại ảnh đã sinh cho preview) rồi chuyển `ready`. */
    async renderFinal({ videoId, versionId }: VideoRenderFinalInput): Promise<RenderResult> {
      const ctx = Context.current();
      ctx.heartbeat({ stage: 'start' });
      const log = activityLog();
      const [v] = await db.select().from(video).where(eq(video.id, videoId));
      if (!v) return { kind: 'skipped', reason: 'video không còn tồn tại' };
      // Cổng duyệt: chỉ render đúng bản đã duyệt và đang là bản hiện tại.
      if (!canRunFinalRender(v, versionId)) {
        return { kind: 'skipped', reason: 'phiên bản không còn chờ render bản cuối' };
      }
      if (v.status === 'approved') {
        const claimed = await transitionVideo(db, { videoId, expectedVersionId: versionId, from: ['approved'], to: 'rendering' });
        if (!claimed) return { kind: 'skipped', reason: 'video vừa đổi trạng thái' };
      }

      const [version] = await db.select().from(videoVersion).where(eq(videoVersion.id, versionId));
      if (!version) return { kind: 'skipped', reason: 'không tìm thấy phiên bản video' };

      // Bản cuối dùng lại đúng ảnh đã sinh cho preview (cache theo imageKey, không tốn thêm lượt AI).
      const images = await prepareSceneImages({
        kind: 'final',
        workspaceId: v.workspaceId,
        spec: version.spec,
        videoId,
        versionId,
        signal: ctx.cancellationSignal,
      });
      log.info({ versionId, generated: images.generated, reused: images.reused }, 'đã chuẩn bị ảnh cho bản cuối');

      const audio = await ensureSceneAudio(db, storage, providers, {
        workspaceId: v.workspaceId,
        spec: version.spec,
        videoId,
        signal: ctx.cancellationSignal,
        ffprobeBin: ffprobeBin,
      });
      log.info({ versionId, generated: audio.generated, reused: audio.reused }, 'đã chuẩn bị giọng đọc cho bản cuối');

      const rendered = await renderSpecVideo({
        workspaceId: v.workspaceId,
        videoId,
        versionId,
        spec: version.spec,
        images: images.images,
        audios: audio.audios,
        preset: renderPreset('final', version.spec.edit?.outputSize ?? '9:16'),
        signal: ctx.cancellationSignal,
      });

      const moved = await transitionVideo(db, { videoId, expectedVersionId: versionId, from: ['rendering'], to: 'ready' });
      if (!moved) return { kind: 'skipped', reason: 'video đã đổi trong khi render' };
      log.info({ versionId, assetId: rendered.assetId, storageKey: rendered.storageKey, durationSec: rendered.durationSec }, 'render cuối xong');
      return { kind: 'done' };
    },

    /** Workflow gọi khi activity đã hết lượt thử: đưa video về failed để người dùng thấy và làm lại. */
    async markScriptFailed({ scriptId, reason }: MarkScriptFailedInput): Promise<void> {
      await markScriptFailed(db, scriptId, reason);
      activityLog().error({ scriptId, reason }, 'AI viết kịch bản thất bại');
    },

    /**
     * Đăng mp4 bản final lên kênh đã nối. Idempotent: claim lại được khi Temporal thử lại,
     * lỗi thì ghi `failed` kèm lý do (để UI thấy) rồi ném để Temporal retry.
     */
    async publishVideo({ workspaceId, publicationId }: VideoPublishInput): Promise<{ kind: 'published' } | { kind: 'skipped'; reason: string }> {
      const ctx = Context.current();
      const log = activityLog();
      const loaded = await loadPublicationForWorker(db, publicationId);
      if (!loaded) return { kind: 'skipped', reason: 'bản ghi đăng không còn tồn tại' };
      if (loaded.publication.workspaceId !== workspaceId) return { kind: 'skipped', reason: 'bản ghi đăng thuộc workspace khác' };
      if (loaded.publication.status === 'published') return { kind: 'skipped', reason: 'video này đã đăng rồi' };
      if (!loaded.channel) return { kind: 'skipped', reason: 'bản ghi đăng không gắn kênh (đăng tay)' };
      if (!loaded.videoStorageKey) {
        const reason = 'không tìm thấy mp4 bản final';
        await failPublication(db, { publicationId, error: reason });
        return { kind: 'skipped', reason };
      }

      const claimed = await claimPublication(db, publicationId);
      if (!claimed) return { kind: 'skipped', reason: 'bản ghi đăng đang được xử lý ở nơi khác' };

      try {
        const publisher = createPublisher(loaded.channel, { credentialsKey: deps.config.CREDENTIALS_KEY });
        // Publisher cần nội dung tệp: materialize để chắc chắn tệp có trên đĩa (R2 thì tải về cache).
        const bytes = await readFile(await storage.materialize(loaded.videoStorageKey));
        const result = await publisher.publish({
          platform: loaded.publication.platform,
          channel: loaded.channel,
          fileName: `${loaded.publication.videoId}.mp4`,
          bytes,
          caption: loaded.publication.caption ?? '',
          signal: ctx.cancellationSignal,
        });
        const completed = await completePublication(db, { publicationId, externalId: result.externalId, url: result.url });
        if (!completed) return { kind: 'skipped', reason: 'lượt đăng đã được xác nhận' };
        log.info({ publicationId, platform: loaded.publication.platform, url: result.url }, 'đã đăng video lên kênh');
        const affiliateUrl = loaded.affiliateUrl?.trim();
        if (publisher.comment && affiliateUrl) {
          await publisher.comment({
            externalId: result.externalId,
            message: affiliateUrl,
            signal: ctx.cancellationSignal,
          }).catch((err: unknown) => {
            log.warn({ publicationId, externalId: result.externalId, err }, 'đăng bình luận link affiliate lỗi');
          });
        }
        return { kind: 'published' };
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        await failPublication(db, { publicationId, error: reason });
        log.warn({ publicationId, err }, 'đăng video lỗi');
        throw err;
      }
    },

    async markVideoFailed({ videoId, step, reason, versionId }: MarkFailedInput): Promise<void> {
      await markVideoFailed(db, videoId, step, reason, versionId);
      activityLog().error({ videoId, step, reason }, 'video thất bại');
    },
  };
}

export type Activities = ReturnType<typeof createActivities>;
