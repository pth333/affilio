import type { FastifyReply, FastifyRequest } from 'fastify';
import { RENDER_PRESET_VERSION, startPreviewWorkflow } from '@affilio/core';
import {
  addReviewNoteSchema,
  createVideoSchema,
  generateSceneImageSchema,
  idParamsSchema,
  previewVideoSchema,
  reviseSceneSchema,
  restoreVideoSchema,
  reviewVideoSchema,
  confirmSceneUploadSchema,
  presignSceneUploadSchema,
  sceneParamsSchema,
  updateSceneSchema,
  uploadSceneImageSchema,
  uploadSceneVideoSchema,
  updateOutputSizeSchema,
  updateVideoEditSchema,
  updateVideoVoiceSchema,
  versionParamsSchema,
  videoListQuerySchema,
} from '#src/schemas.ts';
import {
  addSceneNote,
  confirmSceneImageUpload,
  confirmSceneVideoUpload,
  createDraftVideo,
  editVideoScene,
  generateSceneImage,
  getVersionDetail,
  getVideoDetail,
  listVersions,
  listVideoPage,
  presignSceneImageUpload,
  presignSceneVideoUpload,
  requestVideoPreview,
  requestVideoSceneRevision,
  restoreVideo,
  submitReview,
  updateOutputSize,
  updateVideoEdit as saveVideoEdit,
  updateVideoVoice,
  uploadSceneImage,
  uploadSceneVideo,
} from '#src/services/video.service.ts';
import { validate } from '#src/shared.ts';

/**
 * Upload media xong là đẩy luôn job preview vào Temporal (task queue render), không đợi UI
 * mở trang review mới gọi `/preview`. `startOnce` bỏ qua trường hợp workflow đã chạy.
 */
async function enqueuePreview(req: FastifyRequest, videoId: string, versionId: string): Promise<void> {
  const { temporal, session } = req.server.deps;
  try {
    await startPreviewWorkflow(temporal, { workspaceId: session.workspaceId, videoId, versionId });
  } catch (err) {
    req.log.warn({ err, videoId, versionId }, 'không đẩy được preview vào queue sau upload');
  }
}

/**
 * Tầng controller của video: nhận request, validate đầu vào, gọi service và trả response.
 * Không truy vấn DB, không chứa nghiệp vụ.
 */
export const videoController = {
  /** Hộp duyệt: danh sách video, lọc theo trạng thái. */
  async list(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const query = validate(videoListQuerySchema, req.query);
    const { db, session } = req.server.deps;
    const page = await listVideoPage(db, { workspaceId: session.workspaceId, ...query });
    return reply.status(200).send(page);
  },

  async detail(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const { db, session, providers, storage, config } = req.server.deps;
    const detail = await getVideoDetail(db, {
      workspaceId: session.workspaceId,
      videoId: id,
      imageProvider: providers.image,
      storage,
      ffprobeBin: config.FFPROBE_BIN,
      ttsProvider: providers.tts.provider,
    });
    // Bản preview được render bằng preset cũ (vd. track tiếng bị hỏng do concat lệch sample rate)
    // → tự đẩy job render lại để mở video là có bản mới, không cần thao tác tay.
    const preview = detail.renders.preview;
    if (detail.version && preview?.status === 'done' && preview.presetVersion !== RENDER_PRESET_VERSION) {
      await enqueuePreview(req, id, detail.version.id);
    }
    return reply.status(200).send(detail);
  },

  /** Lịch sử version để xem/khôi phục. */
  async versions(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const { db, session } = req.server.deps;
    const result = await listVersions(db, { workspaceId: session.workspaceId, videoId: id });
    return reply.status(200).send(result);
  },

  /** Chi tiết một version cụ thể (spec + kiểm tra). */
  async versionDetail(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id, versionId } = validate(versionParamsSchema, req.params);
    const { db, session, providers } = req.server.deps;
    const result = await getVersionDetail(db, {
      workspaceId: session.workspaceId,
      videoId: id,
      versionId,
      imageProvider: providers.image,
    });
    return reply.status(200).send(result);
  },

  /** Khôi phục một version cũ thành version mới rồi đưa video về chờ duyệt. */
  async restore(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const body = validate(restoreVideoSchema, req.body);
    const { db, session } = req.server.deps;
    const result = await restoreVideo(db, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      ...body,
    });
    req.log.info({ videoId: id, versionId: result.versionId }, 'người dùng khôi phục phiên bản video');
    await enqueuePreview(req, id, result.versionId);
    return reply.status(200).send(result);
  },

  async create(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const body = validate(createVideoSchema, req.body);
    const { db, temporal, session } = req.server.deps;
    const created = await createDraftVideo(db, temporal, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      productId: body.productId,
      templateId: body.templateId,
      channelId: body.channelId,
    });
    req.log.info({ videoId: created.video.id, workflowId: created.workflowId }, 'đã start workflow cho video');
    return reply.status(202).send(created);
  },

  async review(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const body = validate(reviewVideoSchema, req.body);
    const { db, temporal, session } = req.server.deps;
    const video = await submitReview(db, temporal, { workspaceId: session.workspaceId, videoId: id, userId: session.userId, ...body });
    return reply.status(200).send(video);
  },

  async addNote(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const input = validate(addReviewNoteSchema, req.body);
    const { db, session } = req.server.deps;
    const note = await addSceneNote(db, { workspaceId: session.workspaceId, videoId: id, userId: session.userId, input });
    return reply.status(201).send(note);
  },

  /** Người duyệt sửa tay lời thoại một cảnh. */
  async updateScene(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id, sceneId } = validate(sceneParamsSchema, req.params);
    const body = validate(updateSceneSchema, req.body);
    const { db, session } = req.server.deps;
    const result = await editVideoScene(db, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      sceneId,
      ...body,
    });
    req.log.info({ videoId: id, sceneId, versionId: result.versionId }, 'người dùng sửa cảnh');
    await enqueuePreview(req, id, result.versionId);
    return reply.status(200).send(result);
  },

  /** Đổi lớp chữ/nhạc tuỳ chọn của bản đang chờ duyệt. */
  async updateEdit(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const body = validate(updateVideoEditSchema, req.body);
    const { db, session } = req.server.deps;
    const result = await saveVideoEdit(db, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      ...body,
    });
    req.log.info({ videoId: id, versionId: result.versionId }, 'người dùng đổi lớp chữ/nhạc');
    await enqueuePreview(req, id, result.versionId);
    return reply.status(200).send(result);
  },

  /** Đổi kích thước xuất; ready/failed quay về chờ duyệt. */
  async updateOutputSize(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const body = validate(updateOutputSizeSchema, req.body);
    const { db, session, storage } = req.server.deps;
    const result = await updateOutputSize(db, storage, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      ...body,
    });
    req.log.info({ videoId: id, versionId: result.versionId, size: body.size }, 'người dùng đổi kích thước xuất');
    await enqueuePreview(req, id, result.versionId);
    return reply.status(200).send(result);
  },

  /** Upload ảnh thật cho một cảnh trong video đang chờ duyệt. */
  async uploadSceneImage(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id, sceneId } = validate(sceneParamsSchema, req.params);
    const body = validate(uploadSceneImageSchema, req.body);
    const { db, storage, session } = req.server.deps;
    const result = await uploadSceneImage(db, storage, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      sceneId,
      ...body,
    });
    req.log.info({ videoId: id, sceneId, assetId: result.assetId }, 'người dùng upload ảnh cảnh');
    await enqueuePreview(req, id, result.versionId);
    return reply.status(201).send(result);
  },

  /** Upload clip thật cho một cảnh (đường "ghép video" thay cho ảnh). */
  async uploadSceneVideo(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id, sceneId } = validate(sceneParamsSchema, req.params);
    const body = validate(uploadSceneVideoSchema, req.body);
    const { db, storage, session } = req.server.deps;
    const result = await uploadSceneVideo(db, storage, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      sceneId,
      ...body,
    });
    req.log.info({ videoId: id, sceneId, assetId: result.assetId, durationSec: result.durationSec }, 'người dùng upload clip cảnh');
    await enqueuePreview(req, id, result.versionId);
    return reply.status(201).send(result);
  },

  /** Cấp presigned URL để browser PUT ảnh cảnh trực tiếp lên R2. */
  async presignSceneImage(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id, sceneId } = validate(sceneParamsSchema, req.params);
    const input = validate(presignSceneUploadSchema, req.body);
    const { db, storage, session } = req.server.deps;
    const result = await presignSceneImageUpload(db, storage, {
      workspaceId: session.workspaceId,
      videoId: id,
      sceneId,
      ...input,
    });
    return reply.send(result);
  },

  /** Xác nhận ảnh cảnh đã PUT lên R2. */
  async confirmSceneImage(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id, sceneId } = validate(sceneParamsSchema, req.params);
    const body = validate(confirmSceneUploadSchema, req.body);
    const { db, storage, session } = req.server.deps;
    const result = await confirmSceneImageUpload(db, storage, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      sceneId,
      ...body,
    });
    await enqueuePreview(req, id, result.versionId);
    return reply.status(201).send(result);
  },

  /** Cấp presigned URL để browser PUT clip cảnh trực tiếp lên R2. */
  async presignSceneVideo(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id, sceneId } = validate(sceneParamsSchema, req.params);
    const input = validate(presignSceneUploadSchema, req.body);
    const { db, storage, session } = req.server.deps;
    const result = await presignSceneVideoUpload(db, storage, {
      workspaceId: session.workspaceId,
      videoId: id,
      sceneId,
      ...input,
    });
    return reply.send(result);
  },

  /** Xác nhận clip cảnh đã PUT lên R2. */
  async confirmSceneVideo(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id, sceneId } = validate(sceneParamsSchema, req.params);
    const body = validate(confirmSceneUploadSchema, req.body);
    const { db, storage, session } = req.server.deps;
    const result = await confirmSceneVideoUpload(db, storage, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      sceneId,
      ...body,
    });
    await enqueuePreview(req, id, result.versionId);
    return reply.status(201).send(result);
  },

  /** Đổi giọng đọc cho cả video rồi enqueue preview. */
  async updateVoice(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const body = validate(updateVideoVoiceSchema, req.body);
    const { db, session } = req.server.deps;
    const result = await updateVideoVoice(db, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      ...body,
    });
    req.log.info({ videoId: id, versionId: result.versionId, voice: body.name, changed: result.changed }, 'người dùng đổi giọng đọc');
    if (result.changed) await enqueuePreview(req, id, result.versionId);
    return reply.status(200).send(result);
  },

  /** Dựng preview (mp4) cho phiên bản đang xem khi chưa có render. */
  async requestPreview(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const body = validate(previewVideoSchema, req.body);
    const { db, temporal, session } = req.server.deps;
    const result = await requestVideoPreview(db, temporal, {
      workspaceId: session.workspaceId,
      videoId: id,
      versionId: body.versionId,
    });
    req.log.info({ videoId: id, versionId: body.versionId }, 'người dùng yêu cầu dựng preview');
    return reply.status(202).send(result);
  },

  /** Đổi prompt ảnh AI của một cảnh rồi sinh lại ảnh ngay; lời thoại và các cảnh khác giữ nguyên. */
  async regenerateSceneImage(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id, sceneId } = validate(sceneParamsSchema, req.params);
    const body = validate(generateSceneImageSchema, req.body);
    const { db, storage, providers, session, config } = req.server.deps;
    const result = await generateSceneImage(db, storage, providers, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      sceneId,
      ffmpegBin: config.FFMPEG_BIN,
      ...body,
    });
    req.log.info({ videoId: id, sceneId, versionId: result.versionId }, 'người dùng đổi prompt ảnh cảnh');
    await enqueuePreview(req, id, result.versionId);
    return reply.status(200).send(result);
  },

  /** Nhờ AI viết lại một cảnh; workflow trên worker xử lý rồi đưa video về hộp duyệt. */  async reviseScene(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id, sceneId } = validate(sceneParamsSchema, req.params);
    const body = validate(reviseSceneSchema, req.body);
    const { db, temporal, session } = req.server.deps;
    const result = await requestVideoSceneRevision(db, temporal, {
      workspaceId: session.workspaceId,
      userId: session.userId,
      videoId: id,
      sceneId,
      ...body,
    });
    req.log.info({ videoId: id, sceneId, workflowId: result.workflowId }, 'đã start workflow AI sửa cảnh');
    return reply.status(202).send(result);
  },
};
