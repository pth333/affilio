import { createVideoBatch, specHash, startDraftBatchWorkflow, type Db, type TemporalClient } from '@affilio/core';
import { countVideoBatches, findVideoBatch, listVideoBatchItems, listVideoBatches } from '#src/repositories/video-batch.repository.ts';
import type { CreateVideoBatchInput, NumberedPageQuery } from '#src/schemas.ts';
import { requireActiveChannel } from '#src/services/publish.service.ts';
import { resolveTemplate } from '#src/services/video.service.ts';
import { notFound, readListPage } from '#src/shared.ts';

export function getVideoBatchList(db: Db, workspaceId: string, query: NumberedPageQuery) {
  return readListPage({ page: query.page ?? 1, limit: query.limit },
    () => countVideoBatches(db, workspaceId),
    (offset = 0) => listVideoBatches(db, workspaceId, query.limit, offset),
  );
}

export async function getVideoBatchDetail(db: Db, workspaceId: string, id: string) {
  const row = await findVideoBatch(db, workspaceId, id);
  if (!row) throw notFound('Không tìm thấy lô video');
  return { ...row, items: await listVideoBatchItems(db, workspaceId, id) };
}

export async function prepareVideoBatch(
  db: Db, workspaceId: string, userId: string | null, input: CreateVideoBatchInput,
): Promise<string> {
  const productIds = [...input.productIds].sort();
  const batchId = `b_${specHash({ workspaceId, ...input, productIds }).slice(0, 40)}`;
  if (await findVideoBatch(db, workspaceId, batchId)) return batchId;

  await requireActiveChannel(db, workspaceId, input.channelId);
  const template = await resolveTemplate(db, workspaceId, input.templateId);
  const created = await createVideoBatch(db, {
    workspaceId, userId, batchId, productIds, name: input.name, template, channelId: input.channelId,
  });
  if (!created.ok) throw notFound('Có sản phẩm không còn hoạt động hoặc không thuộc workspace');
  return batchId;
}

export async function dispatchVideoBatch(db: Db, temporal: TemporalClient, workspaceId: string, id: string) {
  const row = await findVideoBatch(db, workspaceId, id);
  if (!row) throw notFound('Không tìm thấy lô video');
  if (row.status !== 'open') return { started: row.status !== 'cancelled' };

  try {
    await startDraftBatchWorkflow(temporal, { batchId: id, workspaceId });
    return { started: true };
  } catch (error) {
    return { started: false, error };
  }
}
