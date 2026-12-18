import { readFile } from 'node:fs/promises';
import { Context } from '@temporalio/activity';
import {
  awaitPublicationConfirmation,
  claimPublication,
  completePublication,
  createPublisher,
  getPageCooldown,
  extendPageCooldown,
  deferPublicationFinish,
  failPublication,
  PublishRejectedError,
  PublishRateLimitError,
  loadPublicationForWorker,
  PUBLISH_ACTIVITY_RETRY,
  resumePublicationFinish,
  type PublishResult,
  type VideoPublishInput,
  type Logger,
} from '@affilio/core';
import type { WorkerDeps } from '#src/types.ts';

type PublishActivityResult =
  | { kind: 'published' }
  | { kind: 'pending' }
  | { kind: 'page_cooldown'; retryAfterMs: number }
  | { kind: 'rate_limited'; retryAfterMs: number }
  | { kind: 'skipped'; reason: string };

export function createPublishActivity(
  { db, storage, config }: Pick<WorkerDeps, 'db' | 'storage' | 'config'>,
  activityLog: () => Logger,
) {
  return async function publishVideo({ workspaceId, publicationId }: VideoPublishInput, rateLimitRetries = 0): Promise<PublishActivityResult> {
    const ctx = Context.current();
    const log = activityLog();
    const loaded = await loadPublicationForWorker(db, publicationId);
    if (!loaded) return { kind: 'skipped', reason: 'bản ghi đăng không còn tồn tại' };
    if (loaded.publication.workspaceId !== workspaceId) return { kind: 'skipped', reason: 'bản ghi đăng thuộc workspace khác' };
    if (loaded.publication.status === 'published') return { kind: 'published' };

    let externalId = loaded.publication.externalId;
    if (externalId && loaded.publication.status === 'failed') {
      return { kind: 'skipped', reason: loaded.publication.error ?? 'Nền tảng đã từ chối lượt đăng' };
    }
    if (!externalId && (loaded.publication.status === 'uploading' || loaded.publication.status === 'needs_confirmation')) {
      await awaitPublicationConfirmation(db, publicationId);
      return { kind: 'skipped', reason: 'lượt đăng cũ cần đối chiếu trên nền tảng' };
    }
    if (!loaded.channel) {
      if (externalId) await awaitPublicationConfirmation(db, publicationId);
      return { kind: 'skipped', reason: 'bản ghi đăng không gắn kênh' };
    }

    const { finishRetryAt, uploadSessionId } = loaded.publication;
    const waitMs = finishRetryAt ? finishRetryAt.getTime() - Date.now() : 0;
    if (waitMs > 0) return { kind: 'rate_limited', retryAfterMs: waitMs };

    ctx.heartbeat();
    const heartbeat = setInterval(() => ctx.heartbeat(), 30_000);
    try {
      const publisher = createPublisher(loaded.channel, { credentialsKey: config.CREDENTIALS_KEY });
      if (publisher.facebookPageId) {
        const remaining = await getPageCooldown(db, publisher.facebookPageId);
        if (remaining > 0) return { kind: 'page_cooldown', retryAfterMs: remaining };
      }
      let result: PublishResult | null;
      if (externalId && finishRetryAt && uploadSessionId && publisher.finishUpload) {
        const resumed = await resumePublicationFinish(db, publicationId, externalId, finishRetryAt);
        if (!resumed) return { kind: 'pending' };
        result = await publisher.finishUpload({
          externalId, uploadSessionId, caption: loaded.publication.caption ?? '', signal: ctx.cancellationSignal,
        });
      } else if (externalId) {
        result = await publisher.checkPublished?.(externalId, ctx.cancellationSignal) ?? null;
        if (!result) {
          await awaitPublicationConfirmation(db, publicationId);
          return { kind: 'pending' };
        }
      } else {
        if (!loaded.videoStorageKey) {
          const reason = 'không tìm thấy mp4 bản final';
          await failPublication(db, { publicationId, error: reason });
          return { kind: 'skipped', reason };
        }
        const bytes = await readFile(await storage.materialize(loaded.videoStorageKey));
        result = await publisher.publish({
          fileName: `${loaded.publication.videoId}.mp4`,
          bytes,
          caption: loaded.publication.caption ?? '',
          signal: ctx.cancellationSignal,
          async beforeFinish(videoId, sessionId) {
            const claimed = await claimPublication(db, publicationId, videoId, sessionId ?? null);
            if (!claimed) return false;
            externalId = videoId;
            return true;
          },
        });
        if (!result) return { kind: 'pending' };
      }
      const completed = await completePublication(db, { publicationId, externalId: result.externalId, url: result.url });
      if (!completed) return { kind: 'skipped', reason: 'lượt đăng đã được xác nhận' };
      log.info({ publicationId, platform: loaded.publication.platform, url: result.url }, 'đã đăng video lên kênh');
      const affiliateUrl = loaded.affiliateUrl?.trim();
      if (publisher.comment && affiliateUrl) {
        await publisher.comment({
          externalId: result.externalId,
          message: affiliateUrl,
          signal: ctx.cancellationSignal,
        }).catch(async (err: unknown) => {
          if (err instanceof PublishRateLimitError && err.limitedPageId) {
            await extendPageCooldown(db, err.limitedPageId, err.retryAfterMs ?? PUBLISH_ACTIVITY_RETRY.initialInterval);
          }
          log.warn({ publicationId, externalId: result.externalId, err }, 'đăng bình luận link affiliate lỗi');
        });
      }
      return { kind: 'published' };
    } catch (err) {
      return await handlePublishError(err, { db, log, publicationId, externalId, rateLimitRetries });
    } finally {
      clearInterval(heartbeat);
    }
  };
}

async function handlePublishError(
  err: unknown,
  { db, log, publicationId, externalId, rateLimitRetries }: {
    db: WorkerDeps['db'];
    log: Logger;
    publicationId: string;
    externalId: string | null;
    rateLimitRetries: number;
  },
): Promise<PublishActivityResult> {
  if (err instanceof PublishRateLimitError) {
    const { initialInterval, backoffCoefficient, maximumInterval, maximumAttempts } = PUBLISH_ACTIVITY_RETRY;
    const delay = err.retryAfterMs ?? Math.min(maximumInterval, initialInterval * backoffCoefficient ** rateLimitRetries);
    if (err.limitedPageId) await extendPageCooldown(db, err.limitedPageId, delay);
    if (rateLimitRetries >= maximumAttempts - 1) {
      if (!externalId || err.finishRejected) {
        await failPublication(db, { publicationId, error: err.message, ...(externalId ? { rejectedExternalId: externalId } : {}) });
      } else {
        await awaitPublicationConfirmation(db, publicationId);
      }
      return { kind: 'skipped', reason: err.message };
    }
    if (externalId && err.finishRejected) {
      await deferPublicationFinish(db, publicationId, externalId, new Date(Date.now() + delay));
    } else if (externalId) {
      await awaitPublicationConfirmation(db, publicationId);
    }
    log.warn({ publicationId, externalId, delay }, 'Nền tảng giới hạn lượt gọi, chờ trước khi thử lại');
    return { kind: 'rate_limited', retryAfterMs: delay };
  }
  if (err instanceof PublishRejectedError) {
    await failPublication(db, { publicationId, error: err.message, ...(externalId ? { rejectedExternalId: externalId } : {}) });
    return { kind: 'skipped', reason: err.message };
  }
  if (externalId) {
    await awaitPublicationConfirmation(db, publicationId);
    log.warn({ publicationId, externalId, err }, 'chưa xác minh được kết quả đăng video');
    return { kind: 'pending' };
  }
  const reason = err instanceof Error ? err.message : String(err);
  await failPublication(db, { publicationId, error: reason });
  log.warn({ publicationId, err }, 'đăng video lỗi');
  throw err;
}
