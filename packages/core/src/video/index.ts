import { and, desc, eq, inArray, max, sql } from 'drizzle-orm';
import type { Db, Executor, Tx } from '#src/db/index.ts';
import { newId } from '#src/db/id.ts';
import {
  auditLog,
  batchItem,
  experimentVariant,
  jobs,
  publication,
  review,
  video,
  videoVersion,
  type ReviewDecision,
  type VersionSource,
  type VideoStatus,
} from '#src/db/schema.ts';
import { specHash, stableStringify } from '#src/spec/hash.ts';
import { notifyRealtime } from '#src/events/index.ts';
import { applyScenePatch } from '#src/spec/patch.ts';
import {
  narrationSeconds,
  validateSpec,
  type Motion,
  type OutputSize,
  type Scene,
  type VideoEdit,
  type VideoSpec,
} from '#src/spec/schema.ts';
import { startReviseWorkflow, type TemporalClient } from '#src/temporal/index.ts';

export type Video = typeof video.$inferSelect;
export type VideoVersion = typeof videoVersion.$inferSelect;

/** Máy trạng thái video (mục 4 plan v4). Mọi chuyển trạng thái phải nằm trong bảng này. */
export const VIDEO_TRANSITIONS: Record<VideoStatus, readonly VideoStatus[]> = {
  queued: ['drafting', 'failed'],
  drafting: ['auto_check', 'failed'],
  auto_check: ['previewing', 'rejected_auto', 'failed'],
  previewing: ['pending_review', 'failed'],
  pending_review: ['approved', 'rejected', 'needs_changes', 'pending_review'],
  approved: ['rendering', 'pending_review'],
  rendering: ['ready', 'failed'],
  ready: ['published', 'pending_review'],
  published: [],
  rejected_auto: ['revising', 'drafting'],
  rejected: [],
  needs_changes: ['revising', 'pending_review'],
  revising: ['auto_check', 'failed'],
  failed: ['queued', 'drafting', 'previewing', 'rendering', 'approved', 'pending_review'],
};

/** Các trạng thái cho phép khôi phục một phiên bản cũ (video chưa/không còn render dở). */
export const RESTORABLE_VIDEO_STATUSES: readonly VideoStatus[] = ['pending_review', 'needs_changes', 'ready', 'failed'];

export function canTransition(from: VideoStatus, to: VideoStatus): boolean {
  return VIDEO_TRANSITIONS[from].includes(to);
}

/** Các trạng thái mà job worker đang xử lý — UI không cho sửa khi đang ở đây. */
export const BUSY_STATUSES: readonly VideoStatus[] = ['queued', 'drafting', 'auto_check', 'previewing', 'revising', 'rendering'];

export interface TransitionInput {
  videoId: string;
  to: VideoStatus;
  /** Chỉ chuyển nếu video đang ở một trong các trạng thái này (khóa lạc quan). */
  from: readonly VideoStatus[];
  set?: Partial<Pick<Video, 'failedReason' | 'failedStep' | 'currentVersionId' | 'approvedVersionId'>>;
}

/** Chuyển trạng thái có điều kiện; trả null nếu video không còn ở trạng thái mong đợi. */
export async function transitionVideo(db: Executor, { videoId, to, from, set }: TransitionInput): Promise<Video | null> {
  const allowed = from.filter((s) => canTransition(s, to));
  if (allowed.length === 0) throw new Error(`không có đường chuyển hợp lệ ${from.join('|')} → ${to}`);
  const [row] = await db
    .update(video)
    .set({ ...set, status: to, updatedAt: sql`now()` })
    .where(and(eq(video.id, videoId), inArray(video.status, allowed)))
    .returning();
  if (row) {
    // SSE: client đang mở hộp duyệt/Đăng tải nhận trạng thái mới ngay, không cần polling.
    await notifyRealtime(db, {
      type: 'video',
      workspaceId: row.workspaceId,
      videoId,
      status: row.status,
      versionId: row.currentVersionId,
    });
  }
  return row ?? null;
}

export async function markVideoFailed(db: Executor, videoId: string, step: string, reason: string): Promise<void> {
  const [row] = await db
    .update(video)
    .set({ status: 'failed', failedStep: step, failedReason: reason.slice(0, 2000), updatedAt: sql`now()` })
    .where(and(eq(video.id, videoId), inArray(video.status, BUSY_STATUSES)))
    .returning({ workspaceId: video.workspaceId, currentVersionId: video.currentVersionId });
  if (row) {
    await notifyRealtime(db, {
      type: 'video',
      workspaceId: row.workspaceId,
      videoId,
      status: 'failed',
      versionId: row.currentVersionId,
    });
  }
}

// ───────────────────────── Phiên bản ─────────────────────────

export interface CreateVersionInput {
  videoId: string;
  spec: VideoSpec;
  source: VersionSource;
  authorUserId?: string | null;
  parentVersionId?: string | null;
  changeSummary?: string | null;
  /** Mặc định true: nếu nội dung spec y hệt một version cũ thì trỏ current về version đó. */
  dedupe?: boolean;
}

/**
 * Hash nội dung để so version: bỏ cờ `lock` vì đó là metadata sửa tay,
 * không phải nội dung ảnh/lời thoại. Nhờ vậy sửa rồi quay lại bản cũ vẫn nhận ra.
 */
export function versionContentHash(spec: VideoSpec): string {
  return specHash({
    ...spec,
    scenes: spec.scenes.map((scene) => ({
      ...scene,
      // lock là metadata sửa tay; duration là giá trị dẫn xuất từ narration/voice.
      lock: null,
      duration: null,
    })),
  });
}

/** Thêm phiên bản mới và trỏ current_version_id vào nó. Gọi trong transaction. */
export async function createVersion(tx: Tx, input: CreateVersionInput): Promise<VideoVersion> {
  // Khóa dòng video để hai lần lưu đồng thời không lấy trùng version_no.
  await tx.select({ id: video.id }).from(video).where(eq(video.id, input.videoId)).for('update');

  const hash = versionContentHash(input.spec);
  // Quay lại đúng nội dung cũ thì dùng lại version cũ, không tạo bản trùng.
  if (input.dedupe !== false) {
    const candidates = await tx
      .select({ id: videoVersion.id, spec: videoVersion.spec })
      .from(videoVersion)
      .where(eq(videoVersion.videoId, input.videoId))
      .orderBy(desc(videoVersion.versionNo));
    const existing = candidates.find((item) => versionContentHash(item.spec) === hash);
    if (existing) {
      await tx.update(video).set({ currentVersionId: existing.id, updatedAt: sql`now()` }).where(eq(video.id, input.videoId));
      return (await tx.select().from(videoVersion).where(eq(videoVersion.id, existing.id)))[0]!;
    }
  }

  const [last] = await tx
    .select({ n: max(videoVersion.versionNo) })
    .from(videoVersion)
    .where(eq(videoVersion.videoId, input.videoId));
  const [row] = await tx
    .insert(videoVersion)
    .values({
      id: newId('videoVersion'),
      videoId: input.videoId,
      versionNo: (last?.n ?? 0) + 1,
      parentVersionId: input.parentVersionId ?? null,
      spec: input.spec,
      specHash: hash,
      source: input.source,
      authorUserId: input.authorUserId ?? null,
      changeSummary: input.changeSummary ?? null,
    })
    .returning();
  if (!row) throw new Error('không tạo được video_version');
  await tx.update(video).set({ currentVersionId: row.id, updatedAt: sql`now()` }).where(eq(video.id, input.videoId));
  return row;
}

/** Cổng duyệt: chỉ render bản cuối khi đúng phiên bản đã được duyệt. */
export function canFinalRender(v: Pick<Video, 'status' | 'approvedVersionId' | 'currentVersionId'>): boolean {
  return v.status === 'approved' && v.approvedVersionId !== null && v.approvedVersionId === v.currentVersionId;
}

// ───────────────────────── Audit ─────────────────────────

export interface AuditInput {
  workspaceId: string;
  userId?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  data?: Record<string, unknown>;
}

export async function writeAudit(db: Executor, input: AuditInput): Promise<void> {
  await db.insert(auditLog).values({
    id: newId('audit'),
    workspaceId: input.workspaceId,
    userId: input.userId ?? null,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    data: input.data ?? {},
  });
}

// ───────────────────────── Duyệt ─────────────────────────

const DECISION_STATUS: Record<ReviewDecision, VideoStatus> = {
  approve: 'approved',
  reject: 'rejected',
  needs_changes: 'needs_changes',
};

export type ReviewOutcome =
  | { ok: true; video: Video }
  | { ok: false; reason: 'not_found' | 'not_reviewable' | 'stale_version'; message: string };

export interface ReviewInput {
  workspaceId: string;
  videoId: string;
  userId: string;
  /** Phiên bản người duyệt đang xem; khác current thì từ chối để tránh duyệt nhầm bản cũ. */
  versionId: string;
  decision: ReviewDecision;
}

/**
 * Xoá hẳn video nháp vừa bị từ chối — bản nháp bị từ chối không còn giá trị sử dụng.
 * Version/check/review/note/render xoá theo cascade; video đã từng đăng (có `publication`)
 * thì giữ lại để không mất lịch sử đăng bài.
 */
async function deleteRejectedVideo(tx: Tx, videoId: string): Promise<void> {
  // Video còn gắn với lần đăng bài / thử nghiệm thì giữ lại để không mất lịch sử.
  const [published] = await tx.select({ id: publication.id }).from(publication).where(eq(publication.videoId, videoId)).limit(1);
  const [inExperiment] = await tx
    .select({ experimentId: experimentVariant.experimentId })
    .from(experimentVariant)
    .where(eq(experimentVariant.videoId, videoId))
    .limit(1);
  if (published || inExperiment) return;
  // Hai bảng cũ (hàng đợi Postgres, lô video) còn tham chiếu video: bỏ liên kết trước khi xoá.
  await tx.update(batchItem).set({ videoId: null }).where(eq(batchItem.videoId, videoId));
  await tx.update(jobs).set({ videoId: null }).where(eq(jobs.videoId, videoId));
  await tx.delete(video).where(eq(video.id, videoId));
}

export async function reviewVideo(db: Db, input: ReviewInput): Promise<ReviewOutcome> {
  return db.transaction(async (tx) => {
    const [v] = await tx
      .select()
      .from(video)
      .where(and(eq(video.id, input.videoId), eq(video.workspaceId, input.workspaceId)))
      .for('update');
    if (!v) return { ok: false, reason: 'not_found', message: 'không tìm thấy video' };
    // Video lỗi vẫn duyệt lại được (bấm "Duyệt lại" để render lại bản cuối), nhưng chỉ khi còn phiên bản.
    const reapproveFailed = v.status === 'failed' && input.decision === 'approve' && v.currentVersionId !== null;
    if (v.status !== 'pending_review' && !reapproveFailed) {
      return { ok: false, reason: 'not_reviewable', message: `video đang ở trạng thái ${v.status}, không duyệt được` };
    }
    if (v.currentVersionId !== input.versionId) {
      return { ok: false, reason: 'stale_version', message: 'video đã có phiên bản mới hơn, tải lại để xem' };
    }

    await tx.insert(review).values({
      id: newId('review'),
      videoVersionId: input.versionId,
      userId: input.userId,
      decision: input.decision,
    });
    const updated = await transitionVideo(tx, {
      videoId: v.id,
      from: [v.status],
      to: DECISION_STATUS[input.decision],
      set:
        input.decision === 'approve'
          ? { approvedVersionId: input.versionId, failedReason: null, failedStep: null }
          : { approvedVersionId: null },
    });
    if (!updated) return { ok: false, reason: 'not_reviewable', message: 'trạng thái video vừa thay đổi' };

    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      action: `video.${input.decision}`,
      targetType: 'video',
      targetId: v.id,
      data: { versionId: input.versionId },
    });
    // Từ chối bản nháp: xoá hẳn video thay vì giữ trạng thái `rejected` trong hộp thư.
    if (input.decision === 'reject') await deleteRejectedVideo(tx, v.id);
    return { ok: true, video: updated };
  });
}

// ───────────────────────── Sửa cảnh trong hộp duyệt ─────────────────────────

/** Lý do không ghi được cảnh — tầng service API đổi thành mã HTTP tương ứng. */
export type SceneWriteFailure = 'not_found' | 'not_reviewable' | 'stale_version' | 'scene_not_found' | 'locked' | 'invalid';

export interface VersionGateInput {
  workspaceId: string;
  videoId: string;
  versionId: string;
}

export interface SceneGateInput extends VersionGateInput {
  sceneId: string;
}

interface VersionGate {
  video: Video;
  version: VideoVersion;
}

interface SceneGate extends VersionGate {
  scene: Scene;
}

type VersionGateResult = { ok: true; gate: VersionGate } | { ok: false; reason: SceneWriteFailure; message: string };
type SceneGateResult = { ok: true; gate: SceneGate } | { ok: false; reason: SceneWriteFailure; message: string };

/**
 * Khóa dòng video rồi kiểm tra: đúng workspace, đang chờ duyệt, đúng phiên bản đang xem.
 * Dùng chung cho sửa cảnh và đổi lớp chữ/nhạc.
 */
async function findReviewableVersion(tx: Tx, input: VersionGateInput): Promise<VersionGateResult> {
  const [v] = await tx
    .select()
    .from(video)
    .where(and(eq(video.id, input.videoId), eq(video.workspaceId, input.workspaceId)))
    .for('update');
  if (!v) return { ok: false, reason: 'not_found', message: 'không tìm thấy video' };
  if (v.status !== 'pending_review') {
    return { ok: false, reason: 'not_reviewable', message: `video đang ở trạng thái ${v.status}, chỉ sửa được khi chờ duyệt` };
  }
  if (v.currentVersionId !== input.versionId) {
    return { ok: false, reason: 'stale_version', message: 'video đã có phiên bản mới hơn, tải lại để xem' };
  }
  const [version] = await tx.select().from(videoVersion).where(eq(videoVersion.id, input.versionId));
  if (!version) return { ok: false, reason: 'not_found', message: 'không tìm thấy phiên bản video' };
  return { ok: true, gate: { video: v, version } };
}

/** Như trên, kèm kiểm tra cảnh có thật trong phiên bản. */
async function findReviewableScene(tx: Tx, input: SceneGateInput): Promise<SceneGateResult> {
  const found = await findReviewableVersion(tx, input);
  if (!found.ok) return found;
  const scene = found.gate.version.spec.scenes.find((item) => item.id === input.sceneId);
  if (!scene) return { ok: false, reason: 'scene_not_found', message: `không có cảnh ${input.sceneId}` };
  return { ok: true, gate: { ...found.gate, scene } };
}

export interface EditSceneInput extends SceneGateInput {
  userId: string;
  narration: string;
  /** Hiệu ứng chuyển động người dùng chọn cho cảnh; bỏ trống = giữ nguyên hiện tại. */
  motion?: Motion;
}

export type SceneEditResult =
  | { ok: true; versionId: string; versionNo: number; /** false = dữ liệu không đổi, không tạo version mới. */ changed?: boolean }
  | { ok: false; reason: SceneWriteFailure; message: string };

/** Người dùng sửa lời thoại (và/hoặc hiệu ứng) một cảnh: tạo phiên bản mới và giữ video trong hộp duyệt. */
export async function editScene(db: Db, input: EditSceneInput): Promise<SceneEditResult> {
  return db.transaction(async (tx) => {
    const found = await findReviewableScene(tx, input);
    if (!found.ok) return found;
    const gate = found.gate;
    const patched = applyScenePatch(
      gate.version.spec,
      {
        ops: [
          {
            op: 'update',
            sceneId: input.sceneId,
            changes: input.motion
              ? { narration: input.narration, duration: narrationSeconds(input.narration, gate.scene.voice.rate), visual: { ...gate.scene.visual, motion: input.motion } }
              : { narration: input.narration, duration: narrationSeconds(input.narration, gate.scene.voice.rate) },
          },
        ],
      },
      { kind: 'user' },
    );
    if (!patched.ok) return { ok: false, reason: 'invalid', message: patched.errors.join('; ') };

    const version = await createVersion(tx, {
      videoId: gate.video.id,
      spec: patched.value,
      source: 'user_edit',
      authorUserId: input.userId,
      parentVersionId: input.versionId,
      changeSummary: `người dùng sửa cảnh ${input.sceneId}`,
    });
    // Ở lại hộp duyệt với phiên bản mới; người duyệt quyết định trên bản này.
    await transitionVideo(tx, { videoId: gate.video.id, from: ['pending_review'], to: 'pending_review' });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      action: 'video.scene_edit',
      targetType: 'video',
      targetId: gate.video.id,
      data: { versionId: input.versionId, sceneId: input.sceneId, newVersionId: version.id },
    });
    return { ok: true, versionId: version.id, versionNo: version.versionNo };
  });
}

export interface SetVideoVoiceInput extends VersionGateInput {
  userId: string;
  /** Giọng chọn ở màn preview/template: áp cho mọi cảnh của video. */
  voice: { name: string; language?: string | undefined; rate?: number | undefined };
}

/**
 * Đổi giọng đọc cho toàn bộ cảnh của video (nguồn chính là spec, không phải env):
 * tạo version mới, video về chờ duyệt, backend tự enqueue preview.
 */
export async function setVideoVoice(db: Db, input: SetVideoVoiceInput): Promise<SceneEditResult> {
  return db.transaction(async (tx) => {
    const [v] = await tx
      .select()
      .from(video)
      .where(and(eq(video.id, input.videoId), eq(video.workspaceId, input.workspaceId)))
      .for('update');
    if (!v) return { ok: false, reason: 'not_found', message: 'không tìm thấy video' };
    if (!SCENE_IMAGE_STATUSES.includes(v.status)) {
      return { ok: false, reason: 'not_reviewable', message: `video đang ở trạng thái ${v.status}, chưa đổi giọng được` };
    }
    if (v.currentVersionId !== input.versionId) {
      return { ok: false, reason: 'stale_version', message: 'video đã có phiên bản mới hơn, tải lại để xem' };
    }

    const [version] = await tx.select().from(videoVersion).where(eq(videoVersion.id, input.versionId));
    if (!version) return { ok: false, reason: 'not_found', message: 'không tìm thấy phiên bản video' };

    const nextSpec = {
      ...version.spec,
      scenes: version.spec.scenes.map((scene) => ({
        ...scene,
        voice: {
          ...scene.voice,
          name: input.voice.name,
          ...(input.voice.language ? { language: input.voice.language } : {}),
          ...(input.voice.rate !== undefined ? { rate: input.voice.rate } : {}),
        },
      })),
    };
    const validated = validateSpec(nextSpec);
    if (!validated.ok) return { ok: false, reason: 'invalid', message: validated.errors.join('; ') };

    // Chọn lại đúng giọng đang dùng → không tạo version, không dựng lại video.
    if (stableStringify(validated.value) === stableStringify(version.spec)) {
      return { ok: true, versionId: version.id, versionNo: version.versionNo, changed: false };
    }

    const created = await createVersion(tx, {
      videoId: v.id,
      spec: validated.value,
      source: 'user_edit',
      authorUserId: input.userId,
      parentVersionId: input.versionId,
      changeSummary: `đổi giọng đọc ${input.voice.name}`,
    });
    await transitionVideo(tx, {
      videoId: v.id,
      from: [v.status],
      to: 'pending_review',
      set: { approvedVersionId: null, failedReason: null, failedStep: null },
    });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      action: 'video.voice',
      targetType: 'video',
      targetId: v.id,
      data: { versionId: input.versionId, newVersionId: created.id, voice: input.voice },
    });
    return { ok: true, versionId: created.id, versionNo: created.versionNo, changed: true };
  });
}

export interface SetSceneImageInput extends SceneGateInput {
  userId: string;
  /** Asset ảnh đã upload, thuộc cùng workspace. */
  assetId: string;
}

/** Gắn ảnh thật vào một cảnh: tạo version mới, video về chờ duyệt (kể cả bản ready/failed). */
export async function setSceneImage(db: Db, input: SetSceneImageInput): Promise<SceneEditResult> {
  return db.transaction(async (tx) => {
    const [v] = await tx
      .select()
      .from(video)
      .where(and(eq(video.id, input.videoId), eq(video.workspaceId, input.workspaceId)))
      .for('update');
    if (!v) return { ok: false, reason: 'not_found', message: 'không tìm thấy video' };
    if (!SCENE_IMAGE_STATUSES.includes(v.status)) {
      return {
        ok: false,
        reason: 'not_reviewable',
        message: `video đang ở trạng thái ${v.status}, chưa đổi ảnh được`,
      };
    }
    if (v.currentVersionId !== input.versionId) {
      return { ok: false, reason: 'stale_version', message: 'video đã có phiên bản mới hơn, tải lại để xem' };
    }

    const [version] = await tx.select().from(videoVersion).where(eq(videoVersion.id, input.versionId));
    if (!version) return { ok: false, reason: 'not_found', message: 'không tìm thấy phiên bản video' };
    const scene = version.spec.scenes.find((item) => item.id === input.sceneId);
    if (!scene) return { ok: false, reason: 'scene_not_found', message: `không có cảnh ${input.sceneId}` };

    const patched = applyScenePatch(
      version.spec,
      {
        ops: [
          {
            op: 'update',
            sceneId: input.sceneId,
            changes: {
              visual: {
                type: 'image',
                asset_id: input.assetId,
                motion: scene.visual.motion,
              },
            },
          },
        ],
      },
      { kind: 'user' },
    );
    if (!patched.ok) return { ok: false, reason: 'invalid', message: patched.errors.join('; ') };

    const moved = await transitionVideo(tx, {
      videoId: v.id,
      from: [v.status],
      to: 'pending_review',
      set: { approvedVersionId: null, failedReason: null, failedStep: null },
    });
    if (!moved) return { ok: false, reason: 'not_reviewable', message: 'trạng thái video vừa thay đổi' };

    const created = await createVersion(tx, {
      videoId: v.id,
      spec: patched.value,
      source: 'user_edit',
      authorUserId: input.userId,
      parentVersionId: input.versionId,
      changeSummary: `đổi ảnh cảnh ${input.sceneId}`,
    });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      action: 'video.scene_image',
      targetType: 'video',
      targetId: v.id,
      data: { versionId: input.versionId, newVersionId: created.id, sceneId: input.sceneId, assetId: input.assetId },
    });
    return { ok: true, versionId: created.id, versionNo: created.versionNo };
  });
}

export interface SetSceneVideoInput extends SceneGateInput {
  userId: string;
  /** Asset clip (mp4/webm) đã upload, thuộc cùng workspace. */
  assetId: string;
}

/**
 * Gắn clip cho một cảnh (người dùng tải lên hoặc clip AI đã có asset): tạo version mới,
 * video về chờ duyệt. Cảnh clip dùng chính âm thanh của clip, không sinh TTS đè lên.
 */
export async function setSceneVideo(db: Db, input: SetSceneVideoInput): Promise<SceneEditResult> {
  return db.transaction(async (tx) => {
    const [v] = await tx
      .select()
      .from(video)
      .where(and(eq(video.id, input.videoId), eq(video.workspaceId, input.workspaceId)))
      .for('update');
    if (!v) return { ok: false, reason: 'not_found', message: 'không tìm thấy video' };
    if (!SCENE_IMAGE_STATUSES.includes(v.status)) {
      return {
        ok: false,
        reason: 'not_reviewable',
        message: `video đang ở trạng thái ${v.status}, chưa đổi clip được`,
      };
    }
    if (v.currentVersionId !== input.versionId) {
      return { ok: false, reason: 'stale_version', message: 'video đã có phiên bản mới hơn, tải lại để xem' };
    }

    const [version] = await tx.select().from(videoVersion).where(eq(videoVersion.id, input.versionId));
    if (!version) return { ok: false, reason: 'not_found', message: 'không tìm thấy phiên bản video' };
    const scene = version.spec.scenes.find((item) => item.id === input.sceneId);
    if (!scene) return { ok: false, reason: 'scene_not_found', message: `không có cảnh ${input.sceneId}` };

    const patched = applyScenePatch(
      version.spec,
      {
        ops: [
          {
            op: 'update',
            sceneId: input.sceneId,
            changes: { visual: { type: 'video', asset_id: input.assetId, motion: scene.visual.motion } },
          },
        ],
      },
      { kind: 'user' },
    );
    if (!patched.ok) return { ok: false, reason: 'invalid', message: patched.errors.join('; ') };

    const moved = await transitionVideo(tx, {
      videoId: v.id,
      from: [v.status],
      to: 'pending_review',
      set: { approvedVersionId: null, failedReason: null, failedStep: null },
    });
    if (!moved) return { ok: false, reason: 'not_reviewable', message: 'trạng thái video vừa thay đổi' };

    const created = await createVersion(tx, {
      videoId: v.id,
      spec: patched.value,
      source: 'user_edit',
      authorUserId: input.userId,
      parentVersionId: input.versionId,
      changeSummary: `đổi clip cảnh ${input.sceneId}`,
    });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      action: 'video.scene_video',
      targetType: 'video',
      targetId: v.id,
      data: { versionId: input.versionId, newVersionId: created.id, sceneId: input.sceneId, assetId: input.assetId },
    });
    return { ok: true, versionId: created.id, versionNo: created.versionNo };
  });
}

export interface SetSceneImagePromptInput extends SceneGateInput {
  userId: string;
  /** Prompt mới cho ảnh AI của cảnh. */
  prompt: string;
  /** Biến thể mới (nút Tạo lại ảnh); bỏ trống thì giữ biến thể cũ. */
  variant?: string | undefined;
}

/**
 * Đổi prompt ảnh AI của một cảnh: tạo version mới, video về chờ duyệt.
 * Lời thoại và các cảnh khác giữ nguyên; ảnh mới chỉ được sinh ở bước render (ảnh cũ vẫn cache).
 */
export async function setSceneImagePrompt(db: Db, input: SetSceneImagePromptInput): Promise<SceneEditResult> {
  return db.transaction(async (tx) => {
    const [v] = await tx
      .select()
      .from(video)
      .where(and(eq(video.id, input.videoId), eq(video.workspaceId, input.workspaceId)))
      .for('update');
    if (!v) return { ok: false, reason: 'not_found', message: 'không tìm thấy video' };
    if (!SCENE_IMAGE_STATUSES.includes(v.status)) {
      return {
        ok: false,
        reason: 'not_reviewable',
        message: `video đang ở trạng thái ${v.status}, chưa đổi ảnh được`,
      };
    }
    if (v.currentVersionId !== input.versionId) {
      return { ok: false, reason: 'stale_version', message: 'video đã có phiên bản mới hơn, tải lại để xem' };
    }

    const [version] = await tx.select().from(videoVersion).where(eq(videoVersion.id, input.versionId));
    if (!version) return { ok: false, reason: 'not_found', message: 'không tìm thấy phiên bản video' };
    const scene = version.spec.scenes.find((item) => item.id === input.sceneId);
    if (!scene) return { ok: false, reason: 'scene_not_found', message: `không có cảnh ${input.sceneId}` };
    if (scene.visual.type !== 'ai_image') {
      return { ok: false, reason: 'invalid', message: 'chỉ cảnh ảnh AI mới đổi prompt được' };
    }

    const patched = applyScenePatch(
      version.spec,
      {
        ops: [
          {
            op: 'update',
            sceneId: input.sceneId,
            changes: {
              visual: {
                type: 'ai_image',
                prompt: input.prompt,
                variant: input.variant ?? scene.visual.variant,
                asset_id: null,
                motion: scene.visual.motion,
              },
            },
          },
        ],
      },
      { kind: 'user' },
    );
    if (!patched.ok) return { ok: false, reason: 'invalid', message: patched.errors.join('; ') };

    const moved = await transitionVideo(tx, {
      videoId: v.id,
      from: [v.status],
      to: 'pending_review',
      set: { approvedVersionId: null, failedReason: null, failedStep: null },
    });
    if (!moved) return { ok: false, reason: 'not_reviewable', message: 'trạng thái video vừa thay đổi' };

    const created = await createVersion(tx, {
      videoId: v.id,
      spec: patched.value,
      source: 'user_edit',
      authorUserId: input.userId,
      parentVersionId: input.versionId,
      changeSummary: `đổi prompt ảnh cảnh ${input.sceneId}`,
    });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      action: 'video.scene_image_prompt',
      targetType: 'video',
      targetId: v.id,
      data: { versionId: input.versionId, newVersionId: created.id, sceneId: input.sceneId },
    });
    return { ok: true, versionId: created.id, versionNo: created.versionNo };
  });
}

export interface UpdateVideoEditInput extends VersionGateInput {
  userId: string;
  /** Lớp chữ/nhạc; mảng rỗng = không chèn. */
  edit: VideoEdit;
}

export type VideoEditResult = SceneEditResult;

/**
 * Đổi lớp chữ/nhạc của bản đang chờ duyệt: tạo phiên bản mới, giữ video trong hộp duyệt.
 * Video chính vẫn dựa trên kịch bản + AI; đây chỉ là các lớp phủ tuỳ chọn.
 */
export async function updateVideoEdit(db: Db, input: UpdateVideoEditInput): Promise<VideoEditResult> {
  return db.transaction(async (tx) => {
    const found = await findReviewableVersion(tx, input);
    if (!found.ok) return found;
    const { gate } = found;

    const nextSpec: VideoSpec = { ...gate.version.spec, edit: input.edit };
    const validated = validateSpec(nextSpec);
    if (!validated.ok) return { ok: false, reason: 'invalid', message: validated.errors.join('; ') };

    const version = await createVersion(tx, {
      videoId: gate.video.id,
      spec: validated.value,
      source: 'user_edit',
      authorUserId: input.userId,
      parentVersionId: input.versionId,
      changeSummary: 'cập nhật lớp chữ/nhạc & kích thước',
    });
    // Ở lại hộp duyệt với phiên bản mới; người duyệt quyết định trên bản này.
    await transitionVideo(tx, { videoId: gate.video.id, from: ['pending_review'], to: 'pending_review' });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      action: 'video.edit',
      targetType: 'video',
      targetId: gate.video.id,
      data: {
        versionId: input.versionId,
        newVersionId: version.id,
        textLayers: input.edit.textLayers.length,
        audioTracks: input.edit.audioTracks.length,
      },
    });
    return { ok: true, versionId: version.id, versionNo: version.versionNo };
  });
}

export type RestoreFailure = 'not_found' | 'not_restorable' | 'invalid' | 'same_version';

export interface RestoreVideoInput {
  workspaceId: string;
  userId: string;
  videoId: string;
  /** Phiên bản cũ muốn khôi phục (không cần là bản hiện tại). */
  versionId: string;
}

export type RestoreVideoResult =
  | { ok: true; versionId: string; versionNo: number }
  | { ok: false; reason: RestoreFailure; message: string };

/**
 * Khôi phục một phiên bản cũ: tạo version mới từ spec cũ (append-only), đưa video về chờ duyệt.
 * Không copy check/notes/reviews/approval của bản cũ; người dùng phải duyệt lại trước khi render.
 */
export async function restoreVideoVersion(db: Db, input: RestoreVideoInput): Promise<RestoreVideoResult> {
  return db.transaction(async (tx) => {
    const [v] = await tx
      .select()
      .from(video)
      .where(and(eq(video.id, input.videoId), eq(video.workspaceId, input.workspaceId)))
      .for('update');
    if (!v) return { ok: false, reason: 'not_found', message: 'không tìm thấy video' };
    if (!RESTORABLE_VIDEO_STATUSES.includes(v.status)) {
      return {
        ok: false,
        reason: 'not_restorable',
        message: `video đang ở trạng thái ${v.status}, chưa khôi phục được`,
      };
    }

    const [target] = await tx
      .select()
      .from(videoVersion)
      .where(and(eq(videoVersion.id, input.versionId), eq(videoVersion.videoId, v.id)));
    if (!target) return { ok: false, reason: 'not_found', message: 'không tìm thấy phiên bản cần khôi phục' };

    const validated = validateSpec(target.spec);
    if (!validated.ok) return { ok: false, reason: 'invalid', message: validated.errors.join('; ') };

    if (v.currentVersionId) {
      const [current] = await tx
        .select({ spec: videoVersion.spec })
        .from(videoVersion)
        .where(eq(videoVersion.id, v.currentVersionId));
      if (current && versionContentHash(current.spec) === versionContentHash(validated.value)) {
        return { ok: false, reason: 'same_version', message: 'video đang ở đúng phiên bản này' };
      }
    }

    // Chuyển trạng thái trước khi tạo version; nếu insert lỗi thì transaction rollback cả hai.
    const moved = await transitionVideo(tx, {
      videoId: v.id,
      from: [v.status],
      to: 'pending_review',
      set: { approvedVersionId: null, failedReason: null, failedStep: null },
    });
    if (!moved) return { ok: false, reason: 'not_restorable', message: 'trạng thái video vừa thay đổi, tải lại để xem' };

    const version = await createVersion(tx, {
      videoId: v.id,
      spec: validated.value,
      source: 'restore',
      authorUserId: input.userId,
      parentVersionId: v.currentVersionId,
      changeSummary: `Khôi phục từ v${target.versionNo}`,
    });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      action: 'video.restore',
      targetType: 'video',
      targetId: v.id,
      data: {
        previousVersionId: v.currentVersionId,
        targetVersionId: target.id,
        targetVersionNo: target.versionNo,
        newVersionId: version.id,
      },
    });
    return { ok: true, versionId: version.id, versionNo: version.versionNo };
  });
}

/** Các trạng thái cho phép đổi kích thước xuất; ready/failed sẽ quay về chờ duyệt. */
export const OUTPUT_SIZE_STATUSES: readonly VideoStatus[] = ['pending_review', 'needs_changes', 'ready', 'failed'];

/** Các trạng thái cho phép thay ảnh cảnh; ready/failed sẽ quay về chờ duyệt. */
export const SCENE_IMAGE_STATUSES: readonly VideoStatus[] = ['pending_review', 'needs_changes', 'ready', 'failed'];

export interface UpdateOutputSizeInput {
  workspaceId: string;
  userId: string;
  videoId: string;
  versionId: string;
  size: OutputSize;
}

/**
 * Đổi kích thước xuất: tạo version mới từ spec hiện tại, đưa video về chờ duyệt.
 * Video đã ready/failed cũng đổi được nhưng phải duyệt lại trước khi render.
 */
export async function updateVideoOutputSize(db: Db, input: UpdateOutputSizeInput): Promise<SceneEditResult> {
  return db.transaction(async (tx) => {
    const [v] = await tx
      .select()
      .from(video)
      .where(and(eq(video.id, input.videoId), eq(video.workspaceId, input.workspaceId)))
      .for('update');
    if (!v) return { ok: false, reason: 'not_found', message: 'không tìm thấy video' };
    if (!OUTPUT_SIZE_STATUSES.includes(v.status)) {
      return {
        ok: false,
        reason: 'not_reviewable',
        message: `video đang ở trạng thái ${v.status}, chưa đổi kích thước xuất được`,
      };
    }
    if (v.currentVersionId !== input.versionId) {
      return { ok: false, reason: 'stale_version', message: 'video đã có phiên bản mới hơn, tải lại để xem' };
    }

    const [version] = await tx.select().from(videoVersion).where(eq(videoVersion.id, input.versionId));
    if (!version) return { ok: false, reason: 'not_found', message: 'không tìm thấy phiên bản video' };

    const currentEdit = version.spec.edit;
    const nextSpec: VideoSpec = {
      ...version.spec,
      edit: {
        ...(currentEdit ?? {}),
        textLayers: currentEdit?.textLayers ?? [],
        audioTracks: currentEdit?.audioTracks ?? [],
        outputSize: input.size,
      },
    };
    const validated = validateSpec(nextSpec);
    if (!validated.ok) return { ok: false, reason: 'invalid', message: validated.errors.join('; ') };

    const moved = await transitionVideo(tx, {
      videoId: v.id,
      from: [v.status],
      to: 'pending_review',
      set: { approvedVersionId: null, failedReason: null, failedStep: null },
    });
    if (!moved) return { ok: false, reason: 'not_reviewable', message: 'trạng thái video vừa thay đổi, tải lại để xem' };

    const created = await createVersion(tx, {
      videoId: v.id,
      spec: validated.value,
      source: 'user_edit',
      authorUserId: input.userId,
      parentVersionId: input.versionId,
      changeSummary: `đổi kích thước xuất sang ${input.size}`,
    });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      action: 'video.output_size',
      targetType: 'video',
      targetId: v.id,
      data: { versionId: input.versionId, newVersionId: created.id, size: input.size },
    });
    return { ok: true, versionId: created.id, versionNo: created.versionNo };
  });
}

export interface ReviseSceneInput extends SceneGateInput {
  userId: string;
  instruction?: string | undefined;
}

export type SceneReviseResult =
  | { ok: true; workflowId: string }
  | { ok: false; reason: SceneWriteFailure; message: string };

/**
 * Nhờ AI sửa một cảnh: chuyển sang needs_changes rồi start workflow sửa cảnh trên Temporal.
 * Start sau khi commit (worker phải thấy trạng thái mới); start lỗi thì trả video về hộp duyệt
 * để không treo ở `needs_changes` và người dùng thử lại được.
 */
export async function requestSceneRevision(db: Db, temporal: TemporalClient, input: ReviseSceneInput): Promise<SceneReviseResult> {
  const gated = await db.transaction(async (tx): Promise<{ ok: true } | { ok: false; reason: SceneWriteFailure; message: string }> => {
    const found = await findReviewableScene(tx, input);
    if (!found.ok) return found;
    const { gate } = found;

    const moved = await transitionVideo(tx, { videoId: gate.video.id, from: ['pending_review'], to: 'needs_changes' });
    if (!moved) return { ok: false, reason: 'not_reviewable', message: 'trạng thái video vừa thay đổi, tải lại để xem' };

    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      action: 'video.scene_revise',
      targetType: 'video',
      targetId: gate.video.id,
      data: { versionId: input.versionId, sceneId: input.sceneId },
    });
    return { ok: true };
  });
  if (!gated.ok) return gated;

  try {
    const { workflowId } = await startReviseWorkflow(temporal, {
      workspaceId: input.workspaceId,
      videoId: input.videoId,
      versionId: input.versionId,
      sceneId: input.sceneId,
      instruction: input.instruction ?? null,
    });
    return { ok: true, workflowId };
  } catch (err) {
    await transitionVideo(db, { videoId: input.videoId, from: ['needs_changes'], to: 'pending_review' });
    throw new Error(`không start được workflow sửa cảnh cho video ${input.videoId}`, { cause: err });
  }
}

export * from '#src/video/draft.ts';
