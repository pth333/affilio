import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '#src/db/index.ts';
import { batch, batchItem, product } from '#src/db/schema.ts';
import type { VideoDraftBatchInput, VideoDraftBatchItemResult } from '#src/temporal/shared.ts';
import { insertDraftVideo, type RequestDraftParams } from '#src/video/draft.ts';
import { transitionVideo, writeAudit } from '#src/video/index.ts';

interface CreateVideoBatchParams extends Omit<RequestDraftParams, 'productId'> {
  batchId: string;
  name: string;
  productIds: readonly string[];
}

export async function createVideoBatch(db: Db, params: CreateVideoBatchParams): Promise<{ ok: true } | { ok: false }> {
  const { batchId, name, workspaceId, userId, productIds } = params;
  return db.transaction(async (tx) => {
    const products = await tx.select({ id: product.id }).from(product).where(and(
      eq(product.workspaceId, workspaceId),
      inArray(product.id, productIds),
      isNull(product.archivedAt),
    )).for('share');
    if (products.length !== productIds.length) return { ok: false };

    const [created] = await tx.insert(batch).values({ id: batchId, workspaceId, name }).onConflictDoNothing().returning({ id: batch.id });
    // Một yêu cầu gửi lại đồng thời chỉ có một transaction thắng và tạo video.
    if (!created) return { ok: true };

    const items: (typeof batchItem.$inferInsert)[] = [];
    for (const productId of productIds) {
      const video = await insertDraftVideo(tx, { ...params, productId });
      items.push({ batchId, productId, videoId: video.id });
    }
    await tx.insert(batchItem).values(items);
    await writeAudit(tx, { workspaceId, userId, action: 'batch.create', targetType: 'batch', targetId: batchId, data: { productIds } });
    return { ok: true };
  });
}

export async function beginVideoBatch(db: Db, { batchId, workspaceId }: VideoDraftBatchInput): Promise<string[] | null> {
  return db.transaction(async (tx) => {
    const [started] = await tx.update(batch)
      .set({ status: 'running' })
      .where(and(eq(batch.id, batchId), eq(batch.workspaceId, workspaceId), inArray(batch.status, ['open', 'running'])))
      .returning({ id: batch.id });
    if (!started) return null;
    const items = await tx.select({ videoId: batchItem.videoId }).from(batchItem).where(
      and(eq(batchItem.batchId, batchId), eq(batchItem.status, 'queued')),
    );
    return items.flatMap(({ videoId }) => videoId === null ? [] : [videoId]);
  });
}

export async function completeVideoBatch(
  db: Db,
  { batchId, workspaceId }: VideoDraftBatchInput,
  results: readonly VideoDraftBatchItemResult[],
): Promise<void> {
  await db.transaction(async (tx) => {
    const [running] = await tx.select({ id: batch.id }).from(batch).where(
      and(eq(batch.id, batchId), eq(batch.workspaceId, workspaceId), eq(batch.status, 'running')),
    ).for('update');
    if (!running) return;

    for (const { videoId, status, reason } of results) {
      const [item] = await tx.update(batchItem).set({ status }).where(
        and(eq(batchItem.batchId, batchId), eq(batchItem.videoId, videoId), eq(batchItem.status, 'queued')),
      ).returning({ videoId: batchItem.videoId });
      if (item && status === 'failed' && reason) {
        // Nếu workflow con chưa chạy được, video có thể vẫn chờ. Workflow con tự ghi lỗi sau khi đã nhận việc.
        await transitionVideo(tx, {
          videoId, from: ['queued'], to: 'failed', set: { failedStep: 'drafting', failedReason: reason.slice(0, 2000) },
        });
      }
    }
    await tx.update(batchItem).set({ status: 'failed' }).where(
      and(eq(batchItem.batchId, batchId), isNull(batchItem.videoId), eq(batchItem.status, 'queued')),
    );
    await tx.update(batch).set({ status: 'done' }).where(eq(batch.id, batchId));
  });
}
