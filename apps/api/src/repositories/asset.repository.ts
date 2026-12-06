import { and, eq, inArray } from '@affilio/core';
import type { AssetKind, AssetMeta, AssetSource, Executor } from '@affilio/core';
import { asset } from '@affilio/core';

/**
 * Tầng repository của tệp: chỉ truy vấn DB, không chứa nghiệp vụ và không biết HTTP.
 * Tệp nằm trong Storage, DB chỉ giữ khóa tương đối.
 */

export type Asset = typeof asset.$inferSelect;

export async function findAssetBySha(
  db: Executor,
  { workspaceId, sha256 }: { workspaceId: string; sha256: string },
): Promise<Asset | undefined> {
  const [row] = await db
    .select()
    .from(asset)
    .where(and(eq(asset.workspaceId, workspaceId), eq(asset.sha256, sha256)));
  return row;
}

export interface AssetMedia {
  id: string;
  storageKey: string;
}

/** Khóa Storage của nhiều asset một lượt — dùng để dựng URL media cho ảnh từng cảnh. */
export async function listAssetMedia(
  db: Executor,
  { workspaceId, assetIds }: { workspaceId: string; assetIds: readonly string[] },
): Promise<AssetMedia[]> {
  if (assetIds.length === 0) return [];
  return db
    .select({ id: asset.id, storageKey: asset.storageKey })
    .from(asset)
    .where(and(eq(asset.workspaceId, workspaceId), inArray(asset.id, [...assetIds])));
}

/** Asset ảnh AI theo cacheKey (`imageKey` của core) — dùng khi spec chỉ có prompt, chưa gắn asset_id. */
export async function listAssetMediaByCacheKeys(
  db: Executor,
  { workspaceId, cacheKeys }: { workspaceId: string; cacheKeys: readonly string[] },
): Promise<(AssetMedia & { cacheKey: string })[]> {
  if (cacheKeys.length === 0) return [];
  const rows = await db
    .select({ id: asset.id, storageKey: asset.storageKey, cacheKey: asset.cacheKey })
    .from(asset)
    .where(and(eq(asset.workspaceId, workspaceId), inArray(asset.cacheKey, [...cacheKeys])));
  return rows.filter((row): row is AssetMedia & { cacheKey: string } => typeof row.cacheKey === 'string');
}

export interface InsertAssetInput {
  workspaceId: string;
  kind: AssetKind;
  storageKey: string;
  sha256: string;
  mime: string;
  source: AssetSource;
  productId?: string | null;
}

/** TTS asset theo `ttsKey` của từng cảnh, kèm metadata duration nếu đã từng được đo. */
export interface TtsAssetRow {
  id: string;
  storageKey: string;
  cacheKey: string;
  meta: AssetMeta;
}

export async function listTtsAssetsByKeys(
  db: Executor,
  { workspaceId, cacheKeys }: { workspaceId: string; cacheKeys: readonly string[] },
): Promise<TtsAssetRow[]> {
  if (cacheKeys.length === 0) return [];
  const rows = await db
    .select({ id: asset.id, storageKey: asset.storageKey, cacheKey: asset.cacheKey, meta: asset.meta })
    .from(asset)
    .where(
      and(
        eq(asset.workspaceId, workspaceId),
        eq(asset.kind, 'tts'),
        inArray(asset.cacheKey, [...cacheKeys]),
      ),
    );
  return rows.filter((row): row is TtsAssetRow => typeof row.cacheKey === 'string');
}

export async function updateAssetMeta(db: Executor, assetId: string, meta: AssetMeta): Promise<void> {
  await db.update(asset).set({ meta }).where(eq(asset.id, assetId));
}

export async function insertAsset(db: Executor, input: InsertAssetInput & { id: string }): Promise<Asset> {
  const [row] = await db
    .insert(asset)
    .values({
      id: input.id,
      workspaceId: input.workspaceId,
      kind: input.kind,
      storageKey: input.storageKey,
      sha256: input.sha256,
      mime: input.mime,
      productId: input.productId ?? null,
      source: input.source,
      meta: {},
    })
    .returning();
  if (!row) throw new Error('không tạo được asset');
  return row;
}
