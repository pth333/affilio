/**
 * Workflow chạy trong sandbox của Temporal: phải deterministic, KHÔNG I/O trực tiếp.
 * Chỉ import giá trị từ '@temporalio/workflow' và '@affilio/core/temporal/shared'; còn lại dùng `import type`.
 */
import { ActivityFailure, CancellationScope, executeChild, proxyActivities, sleep, type RetryPolicy } from '@temporalio/workflow';
import {
  draftWorkflowId,
  PUBLISH_ACTIVITY_RETRY,
  TASK_QUEUES,
  type ScriptWriteInput,
  type VideoDraftInput,
  type VideoDraftBatchInput,
  type VideoDraftBatchItemResult,
  type VideoPublishInput,
  type VideoRenderFinalInput,
  type VideoReviseInput,
} from '@affilio/core/temporal/shared';
import type { Activities } from '#src/activities.ts';

/** Giữ nguyên chính sách cũ của hàng đợi Postgres: 30s·2^n, tối đa 30 phút, 3 lần thử. */
const RETRY: RetryPolicy = { initialInterval: '30s', backoffCoefficient: 2, maximumInterval: '30m', maximumAttempts: 3 };

const llm = proxyActivities<Activities>({ taskQueue: TASK_QUEUES.llm, startToCloseTimeout: '5m', retry: RETRY });
const render = proxyActivities<Activities>({
  taskQueue: TASK_QUEUES.render,
  startToCloseTimeout: '30m',
  // Worker chết giữa chừng thì sau 2 phút không heartbeat Temporal giao lại cho worker khác.
  heartbeatTimeout: '2m',
  retry: RETRY,
});
/** Chạy trên task queue của workflow; chỉ ghi DB nên thử nhiều lần. */
const local = proxyActivities<Activities>({ startToCloseTimeout: '30s', retry: { maximumAttempts: 10 } });
/** Upload mp4 lên nền tảng: có thể lâu, tách queue riêng để không chặn render. */
const publish = proxyActivities<Activities>({ taskQueue: TASK_QUEUES.publish, startToCloseTimeout: '10m', heartbeatTimeout: '2m', retry: PUBLISH_ACTIVITY_RETRY });

export type DraftWorkflowResult =
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'rejected_auto'; versionId: string }
  | { outcome: 'pending_review'; versionId: string }
  | { outcome: 'preview_skipped'; versionId: string; reason: string };

export type ScriptWorkflowResult = { outcome: 'skipped'; reason: string } | { outcome: 'ready'; versionId: string };

export type ReviseWorkflowResult =
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'pending_review'; versionId: string }
  | { outcome: 'preview_skipped'; versionId: string; reason: string };

export type RenderFinalWorkflowResult = { outcome: 'ready' } | { outcome: 'pending_review' } | { outcome: 'skipped'; reason: string };

function failureMessage(err: unknown): string {
  if (err instanceof ActivityFailure && err.cause) return err.cause.message;
  return err instanceof Error ? err.message : String(err);
}

/** Hết lượt thử (hoặc bị huỷ) → đưa video về failed, kể cả khi workflow đang bị cancel. */
async function failVideo(videoId: string, step: string, err: unknown, versionId?: string): Promise<void> {
  await CancellationScope.nonCancellable(() => local.markVideoFailed({ videoId, step, reason: failureMessage(err), ...(versionId ? { versionId } : {}) }));
}

/**
 * AI viết kịch bản trong thư viện: writing → ready.
 * Hết lượt thử → kịch bản `failed` để giao diện hiện nút "AI viết lại".
 */
export async function scriptWriteWorkflow(input: ScriptWriteInput): Promise<ScriptWorkflowResult> {
  try {
    for (;;) {
      const script = await llm.draftScript(input);
      if (script.kind === 'deferred') {
        // Hết hạn mức ngày: ngủ tới lúc reset rồi viết lại, không tính vào lượt thử.
        await sleep(Math.max(0, Date.parse(script.retryAt) - Date.now()));
        continue;
      }
      if (script.kind === 'skipped') return { outcome: 'skipped', reason: script.reason };
      return { outcome: 'ready', versionId: script.versionId };
    }
  } catch (err) {
    await CancellationScope.nonCancellable(() => local.markScriptFailed({
      scriptId: input.scriptId, reason: failureMessage(err),
      ...(input.revision ? { revisionVersionId: input.revision.versionId } : {}),
    }));
    throw err;
  }
}

/** Viết nháp → kiểm tra luật cứng → (đạt) dựng preview → chờ duyệt. */
export async function videoDraftWorkflow(input: VideoDraftInput): Promise<DraftWorkflowResult> {
  let step = 'drafting';
  let previewVersion: string | undefined;
  try {
    for (;;) {
      const draft = await llm.draftVideo(input);
      if (draft.kind === 'deferred') {
        // Hết hạn mức ngày: ngủ tới lúc reset rồi viết lại, không tính vào lượt thử.
        await sleep(Math.max(0, Date.parse(draft.retryAt) - Date.now()));
        continue;
      }
      if (draft.kind === 'skipped') return { outcome: 'skipped', reason: draft.reason };
      if (!draft.passed) return { outcome: 'rejected_auto', versionId: draft.versionId };

      step = 'previewing';
      previewVersion = draft.versionId;
      const preview = await render.renderPreview({ ...input, versionId: previewVersion });
      return preview.kind === 'done'
        ? { outcome: 'pending_review', versionId: draft.versionId }
        : { outcome: 'preview_skipped', versionId: draft.versionId, reason: preview.reason };
    }
  } catch (err) {
    await failVideo(input.videoId, step, err, previewVersion);
    throw err;
  }
}

/** Mỗi sản phẩm có workflow nháp riêng và giữ nguyên bước duyệt trước khi render final. */
export async function videoDraftBatchWorkflow(input: VideoDraftBatchInput): Promise<void> {
  const videoIds = await local.beginVideoBatch(input);
  if (!videoIds) return;

  const results = await Promise.all(videoIds.map(async (videoId): Promise<VideoDraftBatchItemResult> => {
    try {
      const result = await executeChild(videoDraftWorkflow, {
        workflowId: draftWorkflowId(videoId),
        workflowIdReusePolicy: 'ALLOW_DUPLICATE_FAILED_ONLY',
        args: [{ workspaceId: input.workspaceId, videoId }],
      });
      return result.outcome === 'pending_review'
        ? { videoId, status: 'done' }
        : { videoId, status: 'failed', reason: 'reason' in result ? result.reason : 'Video chưa qua kiểm tra tự động' };
    } catch (err) {
      return { videoId, status: 'failed', reason: failureMessage(err) };
    }
  }));
  await local.completeVideoBatch(input, results);
}

/** Render bản cuối sau khi duyệt. */
export async function videoRenderFinalWorkflow(input: VideoRenderFinalInput): Promise<RenderFinalWorkflowResult> {
  try {
    const result = await render.renderFinal(input);
    return result.kind === 'done' ? { outcome: 'ready' } : { outcome: 'skipped', reason: result.reason };
  } catch (err) {
    await failVideo(input.videoId, 'rendering', err, input.versionId);
    throw err;
  }
}

/** Dựng preview cho một phiên bản chưa có mp4 (video cũ hoặc vừa sửa cảnh); xong thì về chờ duyệt. */
export async function videoPreviewWorkflow(input: VideoRenderFinalInput): Promise<RenderFinalWorkflowResult> {
  try {
    const result = await render.renderPreview(input);
    return result.kind === 'done' ? { outcome: 'pending_review' } : { outcome: 'skipped', reason: result.reason };
  } catch (err) {
    await failVideo(input.videoId, 'previewing', err, input.versionId);
    throw err;
  }
}

/** AI sửa một cảnh → dựng preview cho phiên bản mới → quay lại hộp duyệt. */
export async function videoReviseWorkflow(input: VideoReviseInput): Promise<ReviseWorkflowResult> {
  let step = 'revising';
  let previewVersion: string | undefined;
  try {
    for (;;) {
      const revised = await llm.reviseScene(input);
      if (revised.kind === 'deferred') {
        // Hết hạn mức ngày: ngủ tới lúc reset rồi thử lại, không tính vào lượt thử.
        await sleep(Math.max(0, Date.parse(revised.retryAt) - Date.now()));
        continue;
      }
      if (revised.kind === 'skipped') return { outcome: 'skipped', reason: revised.reason };

      step = 'previewing';
      previewVersion = revised.versionId;
      const preview = await render.renderPreview({ workspaceId: input.workspaceId, videoId: input.videoId, versionId: previewVersion });
      return preview.kind === 'done'
        ? { outcome: 'pending_review', versionId: revised.versionId }
        : { outcome: 'preview_skipped', versionId: revised.versionId, reason: preview.reason };
    }
  } catch (err) {
    await failVideo(input.videoId, step, err, previewVersion);
    throw err;
  }
}

export type PublishWorkflowResult = { outcome: 'published' } | { outcome: 'needs_confirmation' } | { outcome: 'skipped'; reason: string };

/**
 * Đăng một video đã render xong lên kênh đã nối. Lỗi upload không đánh dấu video `failed`
 * (video vẫn `ready` để đăng lại); trạng thái lỗi nằm ở bản ghi `publication`.
 */
export async function videoPublishWorkflow(input: VideoPublishInput): Promise<PublishWorkflowResult> {
  let result = await publish.publishVideo(input);
  const checkDelays = ['10s', '30s', '1m', '2m', '2m'] as const;
  let checks = 0;
  let rateLimitRetries = 0;
  while (result.kind === 'pending' || result.kind === 'rate_limited' || result.kind === 'page_cooldown') {
    if (result.kind === 'page_cooldown') {
      await sleep(result.retryAfterMs);
    } else if (result.kind === 'rate_limited') {
      // Chỉ để Temporal phát lại lịch sử do worker cũ ghi. Worker mới trả page_cooldown.
      if (rateLimitRetries >= PUBLISH_ACTIVITY_RETRY.maximumAttempts - 1) break;
      await sleep(result.retryAfterMs);
      rateLimitRetries++;
    } else {
      const delay = checkDelays[checks++];
      if (!delay) break;
      await sleep(delay);
    }
    result = rateLimitRetries ? await publish.publishVideo(input, rateLimitRetries) : await publish.publishVideo(input);
  }
  if (result.kind === 'skipped') return { outcome: 'skipped', reason: result.reason };
  return { outcome: result.kind === 'published' ? 'published' : 'needs_confirmation' };
}
