import { and, eq } from 'drizzle-orm';
import type { Db } from '#src/db/index.ts';
import { newId } from '#src/db/id.ts';
import { asset, render, video, videoVersion } from '#src/db/schema.ts';
import { renderPreset, renderSpecHash, RENDER_PRESET_VERSION } from '#src/render/index.ts';
import type { Storage } from '#src/storage/index.ts';

export interface RenderCacheHit {
  assetId: string;
  storageKey: string;
}

/**
 * Tìm bản render đã xong có cùng khóa nội dung (`renderSpecHash`: spec + tỉ lệ xuất + preset) để
 * dùng lại thay vì render lại. Nhờ vậy đổi khung hình rồi quay lại khung cũ là phát ngay, không tốn
 * thêm lần ffmpeg nào — kể cả khi bản render cũ thuộc phiên bản video khác.
 *
 * Chỉ trả về khi tệp mp4 vẫn còn trong storage; thiếu tệp thì coi là cache miss để render lại.
 */
export async function findReusableRender(
  db: Db,
  storage: Storage,
  params: { workspaceId: string; kind: 'preview' | 'final'; specHash: string; presetVersion: number },
): Promise<RenderCacheHit | null> {
  const [row] = await db
    .select({ assetId: render.assetId, storageKey: asset.storageKey })
    .from(render)
    .innerJoin(asset, eq(asset.id, render.assetId))
    .innerJoin(videoVersion, eq(videoVersion.id, render.videoVersionId))
    .innerJoin(video, eq(video.id, videoVersion.videoId))
    .where(
      and(
        eq(video.workspaceId, params.workspaceId),
        eq(render.kind, params.kind),
        eq(render.status, 'done'),
        eq(render.specHash, params.specHash),
        eq(render.presetVersion, params.presetVersion),
      ),
    )
    .limit(1);
  if (!row?.assetId) return null;
  if (!(await storage.exists(row.storageKey))) return null;
  return { assetId: row.assetId, storageKey: row.storageKey };
}

/**
 * Gắn bản render đã có vào một phiên bản mới nếu nội dung + tỉ lệ trùng khớp — dùng khi vừa đổi
 * khung hình: UI thấy mp4 ngay (đúng URL cũ) thay vì chờ worker dựng lại.
 * Trả true khi đã gắn được.
 */
export async function attachCachedRender(
  db: Db,
  storage: Storage,
  params: { workspaceId: string; versionId: string; kind?: 'preview' | 'final' },
): Promise<boolean> {
  const kind = params.kind ?? 'preview';
  const [version] = await db
    .select({ spec: videoVersion.spec })
    .from(videoVersion)
    .where(eq(videoVersion.id, params.versionId));
  if (!version) return false;

  const [existing] = await db
    .select({ id: render.id })
    .from(render)
    .where(and(eq(render.videoVersionId, params.versionId), eq(render.kind, kind)));
  if (existing) return true;

  const preset = renderPreset(kind, version.spec.edit?.outputSize ?? '9:16');
  const specHash = renderSpecHash(version.spec, preset);
  const hit = await findReusableRender(db, storage, {
    workspaceId: params.workspaceId,
    kind,
    specHash,
    presetVersion: RENDER_PRESET_VERSION,
  });
  if (!hit) return false;

  await db.insert(render).values({
    id: newId('render'),
    videoVersionId: params.versionId,
    kind,
    status: 'done',
    assetId: hit.assetId,
    presetVersion: RENDER_PRESET_VERSION,
    specHash,
    finishedAt: new Date(),
  });
  return true;
}
