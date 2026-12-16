import { and, asc, batch, batchItem, desc, eq, product, video, type Db } from '@affilio/core';

export function countVideoBatches(db: Db, workspaceId: string) {
  return db.$count(batch, eq(batch.workspaceId, workspaceId));
}

export function listVideoBatches(db: Db, workspaceId: string, limit: number, offset: number) {
  return db.select({
    id: batch.id, name: batch.name, status: batch.status, createdAt: batch.createdAt,
    total: db.$count(batchItem, eq(batchItem.batchId, batch.id)),
  }).from(batch).where(eq(batch.workspaceId, workspaceId))
    .orderBy(desc(batch.createdAt), desc(batch.id)).limit(limit).offset(offset);
}

export async function findVideoBatch(db: Db, workspaceId: string, id: string) {
  const [row] = await db.select({ id: batch.id, name: batch.name, status: batch.status, createdAt: batch.createdAt })
    .from(batch).where(and(eq(batch.id, id), eq(batch.workspaceId, workspaceId)));
  return row ?? null;
}

export function listVideoBatchItems(db: Db, workspaceId: string, id: string) {
  return db.select({
    productId: product.id,
    productName: product.name,
    videoId: video.id,
    videoStatus: video.status,
    failedReason: video.failedReason,
    status: batchItem.status,
  }).from(batchItem)
    .innerJoin(batch, eq(batch.id, batchItem.batchId))
    .innerJoin(product, and(eq(product.id, batchItem.productId), eq(product.workspaceId, batch.workspaceId)))
    .leftJoin(video, and(eq(video.id, batchItem.videoId), eq(video.workspaceId, batch.workspaceId)))
    .where(and(eq(batch.id, id), eq(batch.workspaceId, workspaceId)))
    .orderBy(asc(product.name), asc(product.id));
}
