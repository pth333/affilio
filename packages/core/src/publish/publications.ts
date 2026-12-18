import { and, desc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { pageBounds, type Db, type Executor } from '#src/db/index.ts';
import { newId } from '#src/db/id.ts';
import { asset, channel, product, publication, render, video, videoVersion, type PublishStatus } from '#src/db/schema.ts';
import { notifyRealtime } from '#src/events/index.ts';
import type { ChannelRow, Platform } from '#src/publish/publisher.ts';
import { usesAi, type VideoSpec } from '#src/spec/schema.ts';
import { PUBLICATION_EVENTS, PUBLISHABLE_VIDEO_STATUSES, canPublishToChannel, supportsDirectPublishing } from '#src/state.ts';
import { transitionVideo } from '#src/video/index.ts';

export type PublicationRow = typeof publication.$inferSelect;

// ───────────────────────── Nội dung đăng ─────────────────────────

/** Bỏ dấu tiếng Việt để thành hashtag hợp lệ trên nền tảng (Đ/đ không tách được bằng NFD). */
function toHashtag(text: string): string {
  const ascii = text
    .replace(/[Đđ]/g, (letter) => (letter === 'Đ' ? 'D' : 'd'))
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toLowerCase();
  return ascii ? `#${ascii}` : '';
}

/**
 * Caption + hashtag gợi ý cho một video: hook + CTA từ spec, hashtag theo sản phẩm/danh mục.
 * Người dùng sửa lại được trước khi đăng nên chỉ cần hợp lý, không cần hoàn hảo.
 */
export function buildPublishDraft(
  spec: VideoSpec,
  product: { productName: string; category: string | null },
): { caption: string; hashtags: string[] } {
  const hook = spec.scenes.find((scene) => scene.role === 'hook')?.narration ?? spec.scenes[0]?.narration ?? '';
  const cta = spec.scenes.find((scene) => scene.role === 'cta')?.narration ?? '';
  const caption = [hook, cta]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(' ')
    .slice(0, 2200);
  const tags = [product.category ?? '', product.productName, 'review'].map(toHashtag).filter((tag) => tag.length > 1);
  return { caption: caption || product.productName, hashtags: [...new Set(tags)].slice(0, 5) };
}

// ───────────────────────── Kênh ─────────────────────────

export interface CreateChannelInput {
  workspaceId: string;
  platform: Platform;
  name: string;
  account?: string | null;
  credentials: Record<string, unknown>;
}

export async function listChannels(db: Db, workspaceId: string): Promise<ChannelRow[]> {
  return db.select().from(channel).where(eq(channel.workspaceId, workspaceId)).orderBy(desc(channel.createdAt));
}

export async function listChannelPage(
  db: Db, workspaceId: string,
  { page, limit, channelId, tab }: { page: number; limit: number; channelId?: string | undefined; tab?: 'active' | 'archived' | undefined },
) {
  const where = and(eq(channel.workspaceId, workspaceId), channelId ? eq(channel.id, channelId) : undefined,
    tab === 'active' ? isNull(channel.archivedAt) : tab === 'archived' ? isNotNull(channel.archivedAt) : undefined);
  const { offset, pagination } = pageBounds(page, limit, await db.$count(channel, where));
  const items = await db.select().from(channel).where(where)
    .orderBy(desc(channel.createdAt), desc(channel.id)).limit(limit).offset(offset);
  return { items, pagination };
}

export async function countChannelTabs(db: Db, workspaceId: string) {
  const [row] = await db.select({
    active: sql<number>`count(*) filter (where ${channel.archivedAt} is null)`.mapWith(Number),
    archived: sql<number>`count(*) filter (where ${channel.archivedAt} is not null)`.mapWith(Number),
  }).from(channel).where(eq(channel.workspaceId, workspaceId));
  return row ?? { active: 0, archived: 0 };
}

export async function findChannel(db: Executor, workspaceId: string, id: string): Promise<ChannelRow | null> {
  const [row] = await db.select().from(channel).where(and(eq(channel.workspaceId, workspaceId), eq(channel.id, id)));
  return row ?? null;
}

export type ChannelProfile = Pick<ChannelRow, 'category' | 'series' | 'tone' | 'followers'>;

export async function updateChannel(
  db: Db,
  workspaceId: string,
  id: string,
  changes: Partial<ChannelProfile> & { archived?: boolean | undefined },
): Promise<ChannelRow | null> {
  const { archived, ...profile } = changes;
  const [row] = await db.update(channel)
    .set({ ...profile, ...(archived === undefined ? {} : { archivedAt: archived ? sql`coalesce(${channel.archivedAt}, now())` : null }) })
    .where(and(eq(channel.workspaceId, workspaceId), eq(channel.id, id)))
    .returning();
  return row ?? null;
}

/** Facebook dùng Page ID để nối lại đúng kênh kể cả khi Page đổi tên. */
export async function createChannel(db: Db, input: CreateChannelInput): Promise<ChannelRow> {
  const facebook = input.platform === 'facebook';
  if (facebook && !input.account?.trim()) throw new Error('Kênh Facebook cần Page ID');
  const [row] = await db
    .insert(channel)
    .values({
      id: newId('channel'),
      workspaceId: input.workspaceId,
      platform: input.platform,
      name: input.name,
      account: input.account ?? null,
      credentials: input.credentials,
      status: 'connected',
    })
    .onConflictDoUpdate({
      target: facebook ? [channel.workspaceId, channel.account] : [channel.workspaceId, channel.platform, channel.name],
      targetWhere: facebook ? sql`platform = 'facebook'` : sql`platform <> 'facebook'`,
      set: {
        name: input.name,
        account: input.account ?? null,
        credentials: input.credentials,
        status: 'connected',
      },
    })
    .returning();
  if (!row) throw new Error('không lưu được kênh');
  return row;
}

export async function deleteChannel(db: Db, { workspaceId, channelId }: { workspaceId: string; channelId: string }): Promise<boolean> {
  const rows = await db
    .delete(channel)
    .where(and(eq(channel.id, channelId), eq(channel.workspaceId, workspaceId)))
    .returning({ id: channel.id });
  return rows.length > 0;
}

// ───────────────────────── Hàng đợi đăng ─────────────────────────

export interface PublishQueueItem {
  videoId: string;
  channelId: string | null;
  channelName: string | null;
  versionId: string;
  productId: string;
  productName: string;
  affiliateUrl: string;
  caption: string;
  hashtags: string[];
  /** Khóa mp4 bản final trong Storage; null khi chưa render xong. */
  videoStorageKey: string | null;
  /** Số kênh đã đăng thành công video này. */
  postedCount: number;
  updatedAt: Date;
}

/** Video đã render xong (`ready`) kèm caption/hashtag gợi ý để đưa sang trang Đăng tải. */
function publishQueueFilters(workspaceId: string, unposted?: boolean) {
  return and(eq(video.workspaceId, workspaceId), inArray(video.status, PUBLISHABLE_VIDEO_STATUSES),
    sql`exists (select 1 from ${videoVersion} where ${videoVersion.id} = ${video.currentVersionId}
      and ${videoVersion.videoId} = ${video.id})`,
    unposted ? sql`not exists (select 1 from ${publication} where ${publication.videoId} = ${video.id}
      and ${publication.workspaceId} = ${workspaceId} and ${publication.status} = 'published')` : undefined);
}

export function countPublishQueue(db: Db, workspaceId: string, unposted?: boolean) {
  return db.$count(video, publishQueueFilters(workspaceId, unposted));
}

export async function publishQueue(db: Db, { workspaceId, limit = 50, offset = 0, unposted }:
  { workspaceId: string; limit?: number; offset?: number; unposted?: boolean | undefined }): Promise<PublishQueueItem[]> {
  const rows = await db
    .select({ video, product, channelName: channel.name })
    .from(video)
    .innerJoin(product, eq(product.id, video.productId))
    .leftJoin(channel, and(eq(channel.id, video.channelId), eq(channel.workspaceId, workspaceId)))
    .where(publishQueueFilters(workspaceId, unposted))
    .orderBy(desc(video.updatedAt), desc(video.id))
    .limit(limit).offset(offset);
  if (rows.length === 0) return [];

  const versionIds = rows
    .map((row) => row.video.currentVersionId)
    .filter((id): id is string => Boolean(id));
  const videoIds = rows.map((row) => row.video.id);

  const [versions, renderRows, postedRows] = await Promise.all([
    db
      .select({ id: videoVersion.id, videoId: videoVersion.videoId, spec: videoVersion.spec })
      .from(videoVersion)
      .where(inArray(videoVersion.id, versionIds)),
    db
      .select({ versionId: render.videoVersionId, storageKey: asset.storageKey })
      .from(render)
      .innerJoin(asset, eq(asset.id, render.assetId))
      .where(
        and(
          inArray(render.videoVersionId, versionIds),
          eq(render.kind, 'final'),
          eq(render.status, 'done'),
        ),
      ),
    db
      .select({ videoId: publication.videoId, count: sql<number>`count(*)::int` })
      .from(publication)
      .where(and(eq(publication.workspaceId, workspaceId), inArray(publication.videoId, videoIds), eq(publication.status, 'published')))
      .groupBy(publication.videoId),
  ]);

  const versionByVideo = new Map(versions.map((version) => [version.videoId, version]));
  const keyByVersion = new Map(renderRows.map((row) => [row.versionId, row.storageKey]));
  const postedByVideo = new Map(postedRows.map((row) => [row.videoId, row.count]));

  const items: PublishQueueItem[] = [];
  for (const { video: rowVideo, product: rowProduct, channelName } of rows) {
    const version = versionByVideo.get(rowVideo.id);
    if (!version) continue;
    const draft = buildPublishDraft(version.spec, { productName: rowProduct.name, category: rowProduct.category ?? null });
    items.push({
      videoId: rowVideo.id,
      channelId: rowVideo.channelId,
      channelName,
      versionId: version.id,
      productId: rowProduct.id,
      productName: rowProduct.name,
      affiliateUrl: rowProduct.affiliateUrl,
      caption: draft.caption,
      hashtags: draft.hashtags,
      videoStorageKey: keyByVersion.get(version.id) ?? null,
      postedCount: postedByVideo.get(rowVideo.id) ?? 0,
      updatedAt: rowVideo.updatedAt,
    });
  }
  return items;
}

export function videoUrlFor(storageKey: string | null): string | null {
  return storageKey ? `/api/media/${storageKey}` : null;
}

// ───────────────────────── Publication ─────────────────────────

export type PublicationFailure = 'not_found' | 'not_ready' | 'no_render' | 'in_progress' | 'channel_mismatch' | 'invalid';

export type PublicationResult =
  | { ok: true; publication: PublicationRow }
  | { ok: false; reason: PublicationFailure; message: string };

export interface CreatePublicationInput {
  workspaceId: string;
  videoId: string;
  channelId?: string | null;
  platform?: Platform | undefined;
  caption?: string | null;
}

/** Tạo bản ghi đăng cho một video đã render xong; worker sẽ nhận và đẩy lên kênh. */
export async function createPublication(db: Db, input: CreatePublicationInput): Promise<PublicationResult> {
  const [row] = await db
    .select({ video, version: videoVersion })
    .from(video)
    .innerJoin(videoVersion, eq(videoVersion.id, video.currentVersionId))
    .where(and(eq(video.id, input.videoId), eq(video.workspaceId, input.workspaceId)));
  if (!row) return { ok: false, reason: 'not_found', message: 'không tìm thấy video' };
  // `published` vẫn cho đăng tiếp: cùng một video có thể đăng lên nhiều kênh.
  if (!PUBLISHABLE_VIDEO_STATUSES.includes(row.video.status)) {
    return { ok: false, reason: 'not_ready', message: `video đang ở trạng thái ${row.video.status}, chỉ đăng được khi đã render xong` };
  }

  const [final] = await db
    .select({ assetId: render.assetId })
    .from(render)
    .where(and(eq(render.videoVersionId, row.version.id), eq(render.kind, 'final'), eq(render.status, 'done')));
  if (!final?.assetId) return { ok: false, reason: 'no_render', message: 'bản final chưa render xong' };

  let platform = input.platform;
  let account: string | null = null;
  let channelId: string | null = null;
  if (input.channelId) {
    const [ch] = await db
      .select()
      .from(channel)
      .where(and(eq(channel.id, input.channelId), eq(channel.workspaceId, input.workspaceId)));
    if (!ch) return { ok: false, reason: 'not_found', message: 'không tìm thấy kênh' };
    if (ch.archivedAt) return { ok: false, reason: 'invalid', message: `kênh "${ch.name}" đã lưu trữ` };
    if (!canPublishToChannel(ch)) return { ok: false, reason: 'invalid', message: `kênh "${ch.name}" đang ${ch.status}` };
    if (platform && platform !== ch.platform) {
      return { ok: false, reason: 'channel_mismatch', message: `kênh "${ch.name}" là ${ch.platform}, không phải ${platform}` };
    }
    if (!supportsDirectPublishing(ch.platform)) {
      return { ok: false, reason: 'invalid', message: `đăng trực tiếp lên ${ch.platform} chưa hỗ trợ` };
    }
    platform = ch.platform;
    account = ch.account;
    channelId = ch.id;
  }
  if (!platform) return { ok: false, reason: 'invalid', message: 'chưa chọn nền tảng hoặc kênh' };

  return db.transaction(async (tx): Promise<PublicationResult> => {
    if (channelId) {
      // Tuần tự hoá yêu cầu đăng cùng video để hai request đồng thời không tạo hai lượt chờ.
      await tx.select({ id: video.id }).from(video).where(eq(video.id, row.video.id)).for('update');
      const [active] = await tx.select().from(publication).where(and(
        eq(publication.workspaceId, input.workspaceId), eq(publication.channelId, channelId),
        eq(publication.videoVersionId, row.version.id),
        inArray(publication.status, ['queued', 'uploading', 'needs_confirmation']),
      )).limit(1);
      if (active?.status === 'queued') return { ok: true, publication: active };
      if (active) return { ok: false, reason: 'in_progress', message: 'Video đang đăng hoặc chờ xác nhận trên kênh này. Kiểm tra Lịch sử đăng.' };
    }
    const [created] = await tx.insert(publication).values({
      id: newId('publication'),
      workspaceId: input.workspaceId,
      videoId: row.video.id,
      videoVersionId: row.version.id,
      channelId,
      platform,
      account,
      status: 'queued',
      caption: input.caption ?? null,
      aiLabelOn: usesAi(row.version.spec),
    }).returning();
    if (!created) return { ok: false, reason: 'invalid', message: 'không tạo được bản ghi đăng' };
    return { ok: true, publication: created };
  });
}

export interface PublicationForWorker {
  publication: PublicationRow;
  channel: ChannelRow | null;
  affiliateUrl: string | null;
  /** Khóa mp4 final của đúng phiên bản đã đăng. */
  videoStorageKey: string | null;
}

/** Nạp bản ghi đăng, kênh, link affiliate và khóa tệp mp4 final cho worker. */
export async function loadPublicationForWorker(db: Db, publicationId: string): Promise<PublicationForWorker | null> {
  const [row] = await db
    .select({ publication, channel, affiliateUrl: product.affiliateUrl })
    .from(publication)
    .leftJoin(channel, eq(channel.id, publication.channelId))
    .leftJoin(video, and(eq(video.id, publication.videoId), eq(video.workspaceId, publication.workspaceId)))
    .leftJoin(product, and(eq(product.id, video.productId), eq(product.workspaceId, publication.workspaceId)))
    .where(eq(publication.id, publicationId));
  if (!row) return null;
  const [final] = await db
    .select({ storageKey: asset.storageKey })
    .from(render)
    .innerJoin(asset, eq(asset.id, render.assetId))
    .where(
      and(
        eq(render.videoVersionId, row.publication.videoVersionId),
        eq(render.kind, 'final'),
        eq(render.status, 'done'),
      ),
    );
  return { ...row, videoStorageKey: final?.storageKey ?? null };
}

/** Giữ quyền gửi finish và lưu video ID bằng một cập nhật có điều kiện. */
export async function claimPublication(db: Db, publicationId: string, externalId: string, uploadSessionId: string | null): Promise<PublicationRow | null> {
  const [row] = await db
    .update(publication)
    .set({ status: PUBLICATION_EVENTS.claim.to, externalId, uploadSessionId, finishRetryAt: null, error: null })
    .where(and(eq(publication.id, publicationId), inArray(publication.status, PUBLICATION_EVENTS.claim.from), isNull(publication.externalId)))
    .returning();
  if (row) {
    await notifyRealtime(db, {
      type: 'publication', workspaceId: row.workspaceId, publicationId, videoId: row.videoId, status: row.status,
    });
  }
  return row ?? null;
}

/** Chỉ ghi mốc thử lại khi nền tảng đã từ chối rõ ràng vì giới hạn lượt gọi. */
export async function deferPublicationFinish(
  db: Db, publicationId: string, externalId: string, retryAt: Date,
): Promise<void> {
  const [row] = await db.update(publication)
    .set({ finishRetryAt: retryAt, error: 'Nền tảng đang giới hạn lượt gọi. Hệ thống sẽ tự thử đăng lại.' })
    .where(and(eq(publication.id, publicationId), eq(publication.status, 'uploading'),
      eq(publication.externalId, externalId), isNotNull(publication.uploadSessionId), isNull(publication.finishRetryAt)))
    .returning({ workspaceId: publication.workspaceId, videoId: publication.videoId });
  if (row) {
    await notifyRealtime(db, { type: 'publication', workspaceId: row.workspaceId, publicationId, videoId: row.videoId, status: 'uploading' });
  }
}

/** Xoá mốc hẹn trước khi gửi finish để lượt gọi chưa rõ kết quả chỉ có thể được đối chiếu. */
export async function resumePublicationFinish(
  db: Db, publicationId: string, externalId: string, retryAt: Date,
): Promise<PublicationRow | null> {
  const [row] = await db.update(publication)
    .set({ finishRetryAt: null, error: null })
    .where(and(eq(publication.id, publicationId), eq(publication.status, 'uploading'), eq(publication.externalId, externalId),
      eq(publication.finishRetryAt, retryAt), lte(publication.finishRetryAt, sql`now()`), isNotNull(publication.uploadSessionId)))
    .returning();
  return row ?? null;
}

export async function awaitPublicationConfirmation(db: Db, publicationId: string): Promise<void> {
  const { from, to } = PUBLICATION_EVENTS.uncertain;
  const [row] = await db.update(publication)
    .set({ status: to, finishRetryAt: null, error: 'Chưa xác minh được video đã đăng. Kiểm tra kênh trước khi đăng lại.' })
    .where(and(eq(publication.id, publicationId), inArray(publication.status, from)))
    .returning({ workspaceId: publication.workspaceId, videoId: publication.videoId });
  if (row) {
    await notifyRealtime(db, { type: 'publication', workspaceId: row.workspaceId, publicationId, videoId: row.videoId, status: to });
  }
}

/** Ghi kết quả đăng thành công + đưa video sang `published` (video đã published thì giữ nguyên). */
export async function completePublication(
  db: Db,
  { publicationId, externalId, url }: { publicationId: string; externalId: string; url: string },
): Promise<PublicationRow | null> {
  return recordPublished(db, { publicationId, externalId, url }, 'complete');
}

async function recordPublished(
  db: Db,
  { publicationId, externalId, url }: { publicationId: string; externalId: string | null; url: string },
  event: 'complete' | 'confirm',
): Promise<PublicationRow | null> {
  const { from, to } = PUBLICATION_EVENTS[event];
  return db.transaction(async (tx) => {
    const [row] = await tx.update(publication)
      .set({ status: to, ...(event === 'complete' ? { externalId } : {}), url, postedAt: new Date(), error: null,
        uploadSessionId: null, finishRetryAt: null })
      .where(and(eq(publication.id, publicationId), inArray(publication.status, from),
        event === 'complete' && externalId ? eq(publication.externalId, externalId) : undefined))
      .returning();
    if (!row) return null;
    await transitionVideo(tx, { videoId: row.videoId, expectedVersionId: row.videoVersionId, from: ['ready'], to: 'published' });
    await notifyRealtime(tx, {
      type: 'publication',
      workspaceId: row.workspaceId,
      publicationId,
      videoId: row.videoId,
      status: 'published',
    });
    return row;
  });
}

export async function failPublication(
  db: Db,
  { publicationId, error, rejectedExternalId }: { publicationId: string; error: string; rejectedExternalId?: string },
): Promise<void> {
  const { from, to } = rejectedExternalId ? PUBLICATION_EVENTS.reject : PUBLICATION_EVENTS.fail;
  const [row] = await db
    .update(publication)
    .set({ status: to, error: error.slice(0, 1000), uploadSessionId: null, finishRetryAt: null })
    .where(and(eq(publication.id, publicationId), inArray(publication.status, from),
      rejectedExternalId ? eq(publication.externalId, rejectedExternalId) : isNull(publication.externalId)))
    .returning({ workspaceId: publication.workspaceId, videoId: publication.videoId });
  if (row) {
    await notifyRealtime(db, {
      type: 'publication',
      workspaceId: row.workspaceId,
      publicationId,
      videoId: row.videoId,
      status: 'failed',
    });
  }
}

/** Người dùng đăng tay ngoài hệ thống rồi dán link vào: ghi nhận luôn là đã đăng. */
export async function confirmPublication(
  db: Db,
  { workspaceId, publicationId, url }: { workspaceId: string; publicationId: string; url: string },
): Promise<PublicationResult> {
  const [row] = await db
    .select()
    .from(publication)
    .where(and(eq(publication.id, publicationId), eq(publication.workspaceId, workspaceId)));
  if (!row) return { ok: false, reason: 'not_found', message: 'không tìm thấy bản ghi đăng' };
  const updated = await recordPublished(db, { publicationId, externalId: row.externalId, url }, 'confirm');
  if (!updated) return { ok: false, reason: 'invalid', message: 'không cập nhật được bản ghi đăng' };
  return { ok: true, publication: updated };
}

export interface PublicationListItem {
  id: string;
  videoId: string;
  platform: Platform;
  channelId: string | null;
  channelName: string | null;
  account: string | null;
  status: PublishStatus;
  caption: string | null;
  url: string | null;
  error: string | null;
  postedAt: Date | null;
  createdAt: Date;
  productName: string;
}

/** Lịch sử đăng (mới nhất trước) để hiện ở tab "Đã đăng". */
export function countPublications(db: Db, workspaceId: string) {
  return db.$count(publication, eq(publication.workspaceId, workspaceId));
}

export async function listPublications(db: Db, { workspaceId, limit = 50, offset = 0 }:
  { workspaceId: string; limit?: number; offset?: number }): Promise<PublicationListItem[]> {
  const rows = await db
    .select({ publication, channelName: channel.name, productName: product.name })
    .from(publication)
    .leftJoin(channel, eq(channel.id, publication.channelId))
    .innerJoin(video, eq(video.id, publication.videoId))
    .innerJoin(product, eq(product.id, video.productId))
    .where(eq(publication.workspaceId, workspaceId))
    .orderBy(desc(publication.createdAt), desc(publication.id))
    .limit(limit).offset(offset);
  return rows.map(({ publication: row, channelName, productName }) => ({
    id: row.id,
    videoId: row.videoId,
    platform: row.platform,
    channelId: row.channelId,
    channelName,
    account: row.account,
    status: row.status,
    caption: row.caption,
    url: row.url,
    error: row.error,
    postedAt: row.postedAt,
    createdAt: row.createdAt,
    productName,
  }));
}
