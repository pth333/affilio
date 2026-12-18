/** Quy tắc thuần dùng chung cho Drizzle, API, worker và Nuxt. Không import mã server ở đây. */
export const VIDEO_STATUSES = [
  'queued',
  'drafting',
  'auto_check',
  'previewing',
  'pending_review',
  'approved',
  'rendering',
  'ready',
  'published',
  'rejected_auto',
  'rejected',
  'needs_changes',
  'revising',
  'failed',
] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];

export const SCRIPT_STATUSES = ['writing', 'ready', 'failed', 'archived'] as const;
export type ScriptStatus = (typeof SCRIPT_STATUSES)[number];

export const REVIEW_DECISIONS = ['approve', 'reject', 'needs_changes'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const CHANNEL_STATUSES = ['connected', 'expired', 'disabled'] as const;

export type ChannelStatus = (typeof CHANNEL_STATUSES)[number];

export const PUBLISH_STATUSES = ['queued', 'uploading', 'needs_confirmation', 'published', 'failed'] as const;
export type PublishStatus = (typeof PUBLISH_STATUSES)[number];

export const VIDEO_TRANSITIONS: Record<VideoStatus, readonly VideoStatus[]> = {
  queued: ['drafting', 'failed'],
  drafting: ['auto_check', 'failed'],
  auto_check: ['previewing', 'rejected_auto', 'failed'],
  previewing: ['pending_review', 'failed'],
  pending_review: ['approved', 'rejected', 'needs_changes', 'pending_review', 'failed'],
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

export const OUTPUT_SIZE_STATUSES = RESTORABLE_VIDEO_STATUSES;
export const SCENE_IMAGE_STATUSES = RESTORABLE_VIDEO_STATUSES;
export const PREVIEW_STATUSES: readonly VideoStatus[] = ['previewing', 'pending_review'];
export const FINAL_RENDER_STATUSES: readonly VideoStatus[] = ['approved', 'rendering'];
export const PUBLISHABLE_VIDEO_STATUSES: readonly VideoStatus[] = ['ready', 'published'];

/** Bản đã xác nhận vẫn dựng preview để người duyệt thấy các cảnh báo mới. */
export function draftOutcome(confirmed: boolean, rulesPassed: boolean) {
  const preview = confirmed || rulesPassed;
  return { status: preview ? 'previewing' : 'rejected_auto', preview } as const;
}

export function canRunFinalRender(
  video: { status: VideoStatus; currentVersionId: string | null; approvedVersionId: string | null },
  versionId: string,
): boolean {
  return FINAL_RENDER_STATUSES.includes(video.status)
    && video.currentVersionId === versionId && video.approvedVersionId === versionId;
}

export const DECISION_STATUS: Record<ReviewDecision, VideoStatus> = {
  approve: 'approved',
  reject: 'rejected',
  needs_changes: 'needs_changes',
};

/** Phiên bản người dùng gửi lên vẫn phải được đối chiếu trong transaction. */
export function canReviewVideo(status: VideoStatus, decision: ReviewDecision, currentVersionId: string | null): boolean {
  return !!currentVersionId && (status === 'pending_review' || (status === 'failed' && decision === 'approve'));
}

export const SCRIPT_TRANSITIONS: Record<ScriptStatus, readonly ScriptStatus[]> = {
  writing: ['ready', 'failed'],
  ready: ['writing', 'archived'],
  failed: ['writing', 'archived'],
  archived: [],
};

export function canTransitionScript(from: ScriptStatus, to: ScriptStatus): boolean {
  return SCRIPT_TRANSITIONS[from].includes(to);
}

export function canUseScript(status: ScriptStatus, versionId: string | null): boolean {
  return status === 'ready' && !!versionId;
}

export function canPublishToChannel(channel: { status: ChannelStatus; archivedAt: Date | string | null }): boolean {
  return channel.status === 'connected' && !channel.archivedAt;
}

// Web dùng danh sách này mà không cần tải code adapter phía server.
export const DIRECT_PUBLISH_PLATFORMS = ['facebook'] as const;
export type DirectPublishPlatform = typeof DIRECT_PUBLISH_PLATFORMS[number];

export function supportsDirectPublishing(platform: string): platform is DirectPublishPlatform {
  return DIRECT_PUBLISH_PLATFORMS.some((id) => id === platform);
}

/** Temporal có thể nhận lại việc sau lỗi. Chỉ xác nhận thủ công được sửa link đã đăng. */
export const PUBLICATION_EVENTS = {
  claim: { from: ['queued', 'failed'], to: 'uploading' },
  uncertain: { from: ['uploading'], to: 'needs_confirmation' },
  complete: { from: ['uploading', 'needs_confirmation'], to: 'published' },
  confirm: { from: PUBLISH_STATUSES, to: 'published' },
  fail: { from: ['queued', 'failed'], to: 'failed' },
  reject: { from: ['uploading', 'needs_confirmation'], to: 'failed' },
} as const satisfies Record<string, { from: readonly PublishStatus[]; to: PublishStatus }>;
