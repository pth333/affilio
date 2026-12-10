import {
  and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '#src/db/index.ts';
import {
  newId } from '#src/db/id.ts';
import {
  asset,
  channel,
  product,
  publication,
  render,
  video,
  videoVersion,
  type PublishStatus,
  metricSnapshot,
} from '#src/db/schema.ts';
import {
  usesAi, type VideoSpec } from '#src/spec/schema.ts';
import { createFacebookPublisher } from '#src/publish/facebook.ts';
import { notifyRealtime } from '#src/events/index.ts';
import { createShopeePublisher } from '#src/publish/shopee.ts';
import { createTiktokPublisher } from '#src/publish/tiktok.ts';
import { createYoutubePublisher } from '#src/publish/youtube.ts';
import { decryptCredentials, parseCredentialsKey } from '#src/publish/credentials.ts';
import {
  transitionVideo } from '#src/video/index.ts';

export * from '#src/publish/credentials.ts';
export * from '#src/publish/facebook-oauth.ts';
export * from '#src/publish/facebook.ts';

/**
 * Xuất bản: hàng đợi video đã render xong, kênh đã nối, và bản ghi `publication`.
 *
 * Luồng: video `ready` → tạo `publication` (queued) → worker lấy mp4 final từ Storage, gọi
 * publisher của kênh → `published` + video chuyển `published`. Chưa có adapter nền tảng thật thì
 * dùng `StubPublisher` (kênh mode `stub`) để toàn bộ luồng chạy được khi dev.
 */

export type ChannelRow = typeof channel.$inferSelect;
export type PublicationRow = typeof publication.$inferSelect;
export type Platform = ChannelRow['platform'];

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
  /** `stub` = chưa có API thật; `oauth` = đã dán token nền tảng. */
  mode?: 'stub' | 'oauth';
  credentials?: Record<string, unknown>;
}

export async function listChannels(db: Db, workspaceId: string): Promise<ChannelRow[]> {
  return db.select().from(channel).where(eq(channel.workspaceId, workspaceId)).orderBy(desc(channel.createdAt));
}

/** Tạo kênh; trùng `(platform, name)` thì cập nhật tài khoản/credential (nối lại token). */
export async function createChannel(db: Db, input: CreateChannelInput): Promise<ChannelRow> {
  const [row] = await db
    .insert(channel)
    .values({
      id: newId('channel'),
      workspaceId: input.workspaceId,
      platform: input.platform,
      name: input.name,
      account: input.account ?? null,
      mode: input.mode ?? 'stub',
      credentials: input.credentials ?? {},
      status: 'connected',
    })
    .onConflictDoUpdate({
      target: [channel.workspaceId, channel.platform, channel.name],
      set: {
        account: input.account ?? null,
        mode: input.mode ?? 'stub',
        credentials: input.credentials ?? {},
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

// ───────────────────────── Publisher (mỗi platform một adapter trong publish/) ─────────────────────────

export interface PublishRequest {
  platform: Platform;
  channel: ChannelRow;
  fileName: string;
  bytes: Buffer;
  caption: string;
  signal?: AbortSignal | undefined;
}

export interface PublishResult {
  /** ID bài đăng do nền tảng trả về. */
  externalId: string;
  url: string;
}

export interface Publisher {
  publish(request: PublishRequest): Promise<PublishResult>;
}

/** Adapter giả lập: chạy được toàn bộ luồng khi chưa có credential nền tảng thật. */
const stubPublisher: Publisher = {
  async publish(request) {
    return {
      externalId: `stub_${newId('publication').slice(-12)}`,
      url: `https://stub.affilio.local/${request.platform}/stub`,
    };
  },
};

/** Adapter thật của từng nền tảng; thêm platform mới = thêm file + đăng ký ở đây. */
const ADAPTERS: Record<Platform, (channel: ChannelRow) => Publisher> = {
  facebook: createFacebookPublisher,
  tiktok: createTiktokPublisher,
  youtube: createYoutubePublisher,
  shopee: createShopeePublisher,
};

/**
 * Publisher theo kênh: stub thì dùng adapter giả lập cho mọi platform; mode oauth thì
 * chọn adapter thật theo `platform`. Credential lưu trong DB có thể đã mã hoá — giải mã
 * bằng `credentialsKey` (env `CREDENTIALS_KEY`) trước khi đưa cho adapter.
 */
export function createPublisher(row: ChannelRow, options: { credentialsKey?: string | undefined } = {}): Publisher {
  if (row.mode === 'stub') return stubPublisher;
  const channel: ChannelRow = {
    ...row,
    credentials: decryptCredentials(row.credentials, parseCredentialsKey(options.credentialsKey)),
  };
  const factory = ADAPTERS[channel.platform];
  if (!factory) throw new Error(`chưa có adapter cho nền tảng ${channel.platform}`);
  return factory(channel);
}

// ───────────────────────── Hàng đợi đăng ─────────────────────────

export interface PublishQueueItem {
  videoId: string;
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
export async function publishQueue(db: Db, { workspaceId, limit = 50 }: { workspaceId: string; limit?: number }): Promise<PublishQueueItem[]> {
  const rows = await db
    .select({ video, product })
    .from(video)
    .innerJoin(product, eq(product.id, video.productId))
    .where(and(eq(video.workspaceId, workspaceId), inArray(video.status, ['ready', 'published'])))
    .orderBy(desc(video.updatedAt))
    .limit(limit);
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
      .where(and(inArray(publication.videoId, videoIds), eq(publication.status, 'published')))
      .groupBy(publication.videoId),
  ]);

  const versionByVideo = new Map(versions.map((version) => [version.videoId, version]));
  const keyByVersion = new Map(renderRows.map((row) => [row.versionId, row.storageKey]));
  const postedByVideo = new Map(postedRows.map((row) => [row.videoId, row.count]));

  const items: PublishQueueItem[] = [];
  for (const { video: rowVideo, product: rowProduct } of rows) {
    const version = versionByVideo.get(rowVideo.id);
    if (!version) continue;
    const draft = buildPublishDraft(version.spec, { productName: rowProduct.name, category: rowProduct.category ?? null });
    items.push({
      videoId: rowVideo.id,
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

export type PublicationFailure = 'not_found' | 'not_ready' | 'no_render' | 'channel_mismatch' | 'invalid';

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
  if (row.video.status !== 'ready' && row.video.status !== 'published') {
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
    if (ch.status !== 'connected') return { ok: false, reason: 'invalid', message: `kênh "${ch.name}" đang ${ch.status}` };
    if (platform && platform !== ch.platform) {
      return { ok: false, reason: 'channel_mismatch', message: `kênh "${ch.name}" là ${ch.platform}, không phải ${platform}` };
    }
    platform = ch.platform;
    account = ch.account;
    channelId = ch.id;
  }
  if (!platform) return { ok: false, reason: 'invalid', message: 'chưa chọn nền tảng hoặc kênh' };

  const [created] = await db
    .insert(publication)
    .values({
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
    })
    .returning();
  if (!created) return { ok: false, reason: 'invalid', message: 'không tạo được bản ghi đăng' };
  return { ok: true, publication: created };
}

export interface PublicationForWorker {
  publication: PublicationRow;
  channel: ChannelRow | null;
  /** Khóa mp4 final của đúng phiên bản đã đăng. */
  videoStorageKey: string | null;
}

/** Nạp dữ liệu worker cần: bản ghi đăng + kênh + khóa tệp mp4 final. */
export async function loadPublicationForWorker(db: Db, publicationId: string): Promise<PublicationForWorker | null> {
  const [row] = await db
    .select({ publication, channel })
    .from(publication)
    .leftJoin(channel, eq(channel.id, publication.channelId))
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
  return { publication: row.publication, channel: row.channel ?? null, videoStorageKey: final?.storageKey ?? null };
}

/** Chuyển queued/uploading/failed → uploading để worker bắt đầu (gọi lại được khi Temporal retry). */
export async function claimPublication(db: Db, publicationId: string): Promise<PublicationRow | null> {
  const [row] = await db
    .update(publication)
    .set({ status: 'uploading', error: null })
    .where(and(eq(publication.id, publicationId), inArray(publication.status, ['queued', 'uploading', 'failed'])))
    .returning();
  return row ?? null;
}

/** Ghi kết quả đăng thành công + đưa video sang `published` (video đã published thì giữ nguyên). */
export async function completePublication(
  db: Db,
  { publicationId, externalId, url }: { publicationId: string; externalId: string | null; url: string },
): Promise<PublicationRow | null> {
  const [row] = await db
    .update(publication)
    .set({ status: 'published', externalId, url, postedAt: new Date(), error: null })
    .where(eq(publication.id, publicationId))
    .returning();
  if (row) {
    await transitionVideo(db, { videoId: row.videoId, from: ['ready'], to: 'published' });
    await notifyRealtime(db, {
      type: 'publication',
      workspaceId: row.workspaceId,
      publicationId,
      videoId: row.videoId,
      status: 'published',
    });
  }
  return row ?? null;
}

export async function failPublication(db: Db, { publicationId, error }: { publicationId: string; error: string }): Promise<void> {
  const [row] = await db
    .update(publication)
    .set({ status: 'failed', error: error.slice(0, 1000) })
    .where(eq(publication.id, publicationId))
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
  const updated = await completePublication(db, { publicationId, externalId: row.externalId, url });
  if (!updated) return { ok: false, reason: 'invalid', message: 'không cập nhật được bản ghi đăng' };
  return { ok: true, publication: updated };
}

export interface PublicationListItem {
  id: string;
  videoId: string;
  platform: Platform;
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
export async function listPublications(db: Db, { workspaceId, limit = 50 }: { workspaceId: string; limit?: number }): Promise<PublicationListItem[]> {
  const rows = await db
    .select({ publication, channelName: channel.name, productName: product.name })
    .from(publication)
    .leftJoin(channel, eq(channel.id, publication.channelId))
    .innerJoin(video, eq(video.id, publication.videoId))
    .innerJoin(product, eq(product.id, video.productId))
    .where(eq(publication.workspaceId, workspaceId))
    .orderBy(desc(publication.createdAt))
    .limit(limit);
  return rows.map(({ publication: row, channelName, productName }) => ({
    id: row.id,
    videoId: row.videoId,
    platform: row.platform,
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
// ───────────────────────── Đo hiệu quả (metric_snapshot) ─────────────────────────

export const METRIC_CHECKPOINTS = ['1h', '24h', '7d', 'manual'] as const;
export type MetricCheckpoint = (typeof METRIC_CHECKPOINTS)[number];

export interface MetricSnapshotView {
  id: string;
  checkpoint: MetricCheckpoint;
  takenAt: string;
  views: number;
  clicks: number;
  orders: number;
  revenue: number | null;
  completionRate: number | null;
}

export interface AddMetricInput {
  checkpoint: MetricCheckpoint;
  views: number;
  clicks?: number;
  orders?: number;
  revenue?: number | null;
  completionRate?: number | null;
  takenAt?: Date;
}

function toMetricView(row: typeof metricSnapshot.$inferSelect): MetricSnapshotView {
  return {
    id: row.id,
    checkpoint: row.checkpoint,
    takenAt: row.takenAt.toISOString(),
    views: row.views,
    clicks: row.clicks,
    orders: row.orders,
    revenue: row.revenue,
    completionRate: row.completionRate,
  };
}

/** Ghi một lần đo hiệu quả cho bản ghi đăng; null nếu bản ghi không thuộc workspace. */
export async function addMetricSnapshot(
  db: Db,
  { workspaceId, publicationId, input }: { workspaceId: string; publicationId: string; input: AddMetricInput },
): Promise<MetricSnapshotView | null> {
  const [found] = await db
    .select({ id: publication.id })
    .from(publication)
    .where(and(eq(publication.id, publicationId), eq(publication.workspaceId, workspaceId)));
  if (!found) return null;

  const [row] = await db
    .insert(metricSnapshot)
    .values({
      id: newId('metric'),
      publicationId,
      checkpoint: input.checkpoint,
      takenAt: input.takenAt ?? new Date(),
      views: input.views,
      clicks: input.clicks ?? 0,
      orders: input.orders ?? 0,
      revenue: input.revenue ?? null,
      completionRate: input.completionRate ?? null,
    })
    .returning();
  return row ? toMetricView(row) : null;
}

export interface PublicationMetricRow {
  publicationId: string;
  videoId: string;
  platform: string;
  caption: string | null;
  url: string | null;
  postedAt: string | null;
  /** Lần đo mới nhất (null = chưa nhập số liệu). */
  latest: MetricSnapshotView | null;
}

/** Mỗi lần đăng kèm lần đo mới nhất — dựng bảng hiệu quả. */
export async function listPublicationMetrics(
  db: Db,
  { workspaceId, limit = 50 }: { workspaceId: string; limit?: number },
): Promise<PublicationMetricRow[]> {
  const pubs = await db
    .select({
      id: publication.id,
      videoId: publication.videoId,
      platform: publication.platform,
      caption: publication.caption,
      url: publication.url,
      postedAt: publication.postedAt,
    })
    .from(publication)
    .where(eq(publication.workspaceId, workspaceId))
    .orderBy(desc(publication.createdAt))
    .limit(limit);
  if (pubs.length === 0) return [];

  const snaps = await db
    .select()
    .from(metricSnapshot)
    .where(inArray(metricSnapshot.publicationId, pubs.map((pub) => pub.id)))
    .orderBy(desc(metricSnapshot.takenAt));
  const latest = new Map<string, MetricSnapshotView>();
  for (const snap of snaps) {
    if (!latest.has(snap.publicationId)) latest.set(snap.publicationId, toMetricView(snap));
  }

  return pubs.map((pub) => ({
    publicationId: pub.id,
    videoId: pub.videoId,
    platform: pub.platform,
    caption: pub.caption,
    url: pub.url,
    postedAt: pub.postedAt ? pub.postedAt.toISOString() : null,
    latest: latest.get(pub.id) ?? null,
  }));
}

export interface MetricsSummary {
  publications: number;
  measured: number;
  views: number;
  clicks: number;
  orders: number;
  revenue: number;
}

/** Tổng hợp theo lần đo mới nhất của từng bản ghi. */
export async function metricsSummary(db: Db, { workspaceId, limit = 50 }: { workspaceId: string; limit?: number }): Promise<MetricsSummary> {
  const rows = await listPublicationMetrics(db, { workspaceId, limit });
  const summary: MetricsSummary = { publications: rows.length, measured: 0, views: 0, clicks: 0, orders: 0, revenue: 0 };
  for (const row of rows) {
    if (!row.latest) continue;
    summary.measured += 1;
    summary.views += row.latest.views;
    summary.clicks += row.latest.clicks;
    summary.orders += row.latest.orders;
    summary.revenue += row.latest.revenue ?? 0;
  }
  return summary;
}
