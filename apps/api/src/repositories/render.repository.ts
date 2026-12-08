import { and, desc, eq } from '@affilio/core';
import { asset, render, videoVersion, type AssetMeta, type Executor } from '@affilio/core';

/**
 * Tầng repository của kết quả render: chỉ truy vấn DB.
 * Bản render gắn với một version; file thật nằm ở Storage qua `asset.storage_key`.
 */

export interface VideoRenderRow {
  kind: 'preview' | 'final';
  status: string;
  assetId: string | null;
  storageKey: string | null;
  presetVersion: number;
  finishedAt: Date | null;
  meta: AssetMeta | null;
  error: string | null;
}

/** Bản render done gần nhất của một video (bất kể version) — dùng khi bản hiện tại lỗi/chưa có. */
export interface LatestRenderRow {
  assetId: string;
  storageKey: string;
  versionId: string;
  versionNo: number;
  meta: AssetMeta | null;
  createdAt: Date;
}

export async function findLatestDoneRender(
  db: Executor,
  { videoId, kind }: { videoId: string; kind: 'preview' | 'final' },
): Promise<LatestRenderRow | null> {
  const [row] = await db
    .select({
      assetId: asset.id,
      storageKey: asset.storageKey,
      versionId: render.videoVersionId,
      versionNo: videoVersion.versionNo,
      meta: asset.meta,
      createdAt: render.createdAt,
    })
    .from(render)
    .innerJoin(videoVersion, eq(videoVersion.id, render.videoVersionId))
    .innerJoin(asset, eq(asset.id, render.assetId))
    .where(and(eq(videoVersion.videoId, videoId), eq(render.kind, kind), eq(render.status, 'done')))
    .orderBy(desc(render.createdAt))
    .limit(1);
  return row ?? null;
}

/** Render của MỘT version (preview/final, mới nhất mỗi loại) để UI phát lại. */
export async function listVersionRenders(
  db: Executor,
  { videoId, versionId }: { videoId: string; versionId: string },
): Promise<VideoRenderRow[]> {
  const rows = await db
    .select({
      kind: render.kind,
      status: render.status,
      assetId: render.assetId,
      storageKey: asset.storageKey,
      presetVersion: render.presetVersion,
      finishedAt: render.finishedAt,
      meta: asset.meta,
      error: render.error,
    })
    .from(render)
    .innerJoin(videoVersion, eq(videoVersion.id, render.videoVersionId))
    .leftJoin(asset, eq(asset.id, render.assetId))
    .where(and(eq(videoVersion.videoId, videoId), eq(render.videoVersionId, versionId)))
    .orderBy(desc(render.createdAt));

  // Mới nhất trước → giữ bản đầu tiên của mỗi kind.
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.kind)) return false;
    seen.add(row.kind);
    return true;
  });
}
