/**
 * Hằng số + kiểu dùng chung giữa API/CLI (start workflow) và worker (workflow + activity).
 * File này KHÔNG được import gì có side effect / Node API: nó bị bundle vào sandbox workflow.
 */

/** Task queue: workflow chạy ở `video`, activity tách theo loại tài nguyên để giới hạn đồng thời riêng. */
export const TASK_QUEUES = {
  video: 'affilio-video',
  llm: 'affilio-llm',
  render: 'affilio-render',
  publish: 'affilio-publish',
} as const;

export const PUBLISH_ACTIVITY_RETRY = {
  initialInterval: 30_000,
  backoffCoefficient: 2,
  maximumInterval: 30 * 60_000,
  maximumAttempts: 3,
} as const;

/** Tên workflow type — phải trùng tên hàm export trong apps/worker/src/workflows.ts. */
export const WORKFLOW_TYPES = {
  draft: 'videoDraftWorkflow',
  draftBatch: 'videoDraftBatchWorkflow',
  renderFinal: 'videoRenderFinalWorkflow',
  preview: 'videoPreviewWorkflow',
  revise: 'videoReviseWorkflow',
  scriptWrite: 'scriptWriteWorkflow',
  publish: 'videoPublishWorkflow',
} as const;

export interface VideoDraftInput {
  workspaceId: string;
  videoId: string;
  /**
   * Phiên bản video đã có sẵn spec (video tạo từ kịch bản).
   * Có thì activity dùng spec của phiên bản này, không gọi AI và không tạo phiên bản mới.
   */
  versionId?: string;
}

export const MAX_VIDEO_BATCH_PRODUCTS = 20;

export interface VideoDraftBatchInput {
  workspaceId: string;
  batchId: string;
}

export interface VideoDraftBatchItemResult {
  videoId: string;
  status: 'done' | 'failed';
  reason?: string;
}

/** AI viết (hoặc viết lại) một kịch bản trong thư viện kịch bản. */
export interface ScriptWriteInput {
  workspaceId: string;
  scriptId: string;
  revision?: { versionId: string; prompt: string };
}

export interface VideoRenderFinalInput {
  workspaceId: string;
  videoId: string;
  versionId: string;
}

/** AI viết lại một cảnh của phiên bản đang chờ duyệt. */
export interface VideoReviseInput {
  workspaceId: string;
  videoId: string;
  versionId: string;
  sceneId: string;
  instruction: string | null;
}

/** Đăng một video đã render xong lên kênh đã nối (bản ghi `publication` tạo trước từ API). */
export interface VideoPublishInput {
  workspaceId: string;
  publicationId: string;
}

/** Workflow ID cố định theo đối tượng ⇒ start trùng không chạy hai lần (thay idempotency_key của bảng jobs). */
export function draftWorkflowId(videoId: string): string {
  return `video.draft:${videoId}`;
}

export function draftBatchWorkflowId(batchId: string): string {
  return `video.draft_batch:${batchId}`;
}

export function renderFinalWorkflowId(versionId: string): string {
  return `video.render_final:${versionId}`;
}

/** Render preview cho một phiên bản (dùng khi version chưa có mp4 — video cũ, hoặc sau khi sửa cảnh). */
export function previewWorkflowId(versionId: string): string {
  return `video.preview:${versionId}`;
}

/**
 * Mỗi lần viết kịch bản gắn với phiên bản đang có (`initial` khi chưa có):
 * bấm trùng thì dùng lại workflow, còn "AI viết lại" từ bản mới thì ra ID mới.
 */
export function scriptWriteWorkflowId(scriptId: string, fromVersionId: string | null): string {
  return `script.write:${scriptId}:${fromVersionId ?? 'initial'}`;
}

export function reviseWorkflowId(versionId: string, sceneId: string): string {
  return `video.revise:${versionId}:${sceneId}`;
}

/** Mỗi bản ghi đăng một workflow: bấm đăng hai lần không tạo hai lần upload. */
export function publishWorkflowId(publicationId: string): string {
  return `video.publish:${publicationId}`;
}
