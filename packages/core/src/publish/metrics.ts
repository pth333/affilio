import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Db } from '#src/db/index.ts';
import { newId } from '#src/db/id.ts';
import { channel, metricSnapshot, publication, video, videoVersion } from '#src/db/schema.ts';
import type { Platform } from '#src/publish/publisher.ts';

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
  platform: Platform;
  channelId: string | null;
  channelName: string | null;
  caption: string | null;
  url: string | null;
  postedAt: string | null;
  /** Lần đo mới nhất (null = chưa nhập số liệu). */
  latest: MetricSnapshotView | null;
}

function publicationMetricFilters(workspaceId: string, channelId?: string) {
  return and(eq(publication.workspaceId, workspaceId),
    channelId ? and(eq(publication.channelId, channelId), eq(publication.status, 'published')) : undefined);
}

/** Mỗi lần đăng kèm lần đo mới nhất — dựng bảng hiệu quả. */
export async function listPublicationMetrics(
  db: Db,
  { workspaceId, limit = 50, channelId, offset = 0 }:
  { workspaceId: string; limit?: number; channelId?: string | undefined; offset?: number },
): Promise<PublicationMetricRow[]> {
  const pubs = await db
    .select({
      id: publication.id,
      videoId: publication.videoId,
      platform: publication.platform,
      channelId: publication.channelId,
      channelName: channel.name,
      caption: publication.caption,
      url: publication.url,
      postedAt: publication.postedAt,
    })
    .from(publication)
    .leftJoin(channel, and(eq(channel.id, publication.channelId), eq(channel.workspaceId, workspaceId)))
    .where(publicationMetricFilters(workspaceId, channelId))
    .orderBy(desc(publication.createdAt), desc(publication.id))
    .limit(limit).offset(offset);
  if (pubs.length === 0) return [];

  const snaps = await db
    .selectDistinctOn([metricSnapshot.publicationId])
    .from(metricSnapshot)
    .where(inArray(metricSnapshot.publicationId, pubs.map((pub) => pub.id)))
    .orderBy(metricSnapshot.publicationId, desc(metricSnapshot.takenAt), desc(metricSnapshot.id));
  const latest = new Map<string, MetricSnapshotView>();
  for (const snap of snaps) {
    if (!latest.has(snap.publicationId)) latest.set(snap.publicationId, toMetricView(snap));
  }

  return pubs.map((pub) => ({
    publicationId: pub.id,
    videoId: pub.videoId,
    platform: pub.platform,
    channelId: pub.channelId,
    channelName: pub.channelName,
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
export function metricsSummary(rows: PublicationMetricRow[]): MetricsSummary {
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

function latestPublicationMetric(db: Db) {
  return db.select({
    id: metricSnapshot.id,
    views: metricSnapshot.views,
    clicks: metricSnapshot.clicks,
    orders: metricSnapshot.orders,
    revenue: metricSnapshot.revenue,
    completionRate: metricSnapshot.completionRate,
  }).from(metricSnapshot)
    .where(eq(metricSnapshot.publicationId, publication.id))
    .orderBy(desc(metricSnapshot.takenAt), desc(metricSnapshot.id))
    .limit(1)
    .as('latest_metric');
}

export async function summarizePublicationMetrics(db: Db, workspaceId: string, channelId?: string): Promise<MetricsSummary> {
  const latest = latestPublicationMetric(db);
  const [row] = await db.select({
    publications: sql<number>`count(*)`.mapWith(Number),
    measured: sql<number>`count(${latest.id})`.mapWith(Number),
    views: sql<number>`coalesce(sum(${latest.views}), 0)`.mapWith(Number),
    clicks: sql<number>`coalesce(sum(${latest.clicks}), 0)`.mapWith(Number),
    orders: sql<number>`coalesce(sum(${latest.orders}), 0)`.mapWith(Number),
    revenue: sql<number>`coalesce(sum(${latest.revenue}), 0)`.mapWith(Number),
  }).from(publication).leftJoinLateral(latest, sql`true`)
    .where(publicationMetricFilters(workspaceId, channelId));
  return row ?? metricsSummary([]);
}

export async function listChannelStats(db: Db, workspaceId: string, since?: Date) {
  const latest = latestPublicationMetric(db);

  const [posts, videos] = await Promise.all([
    db.select({
      channelId: publication.channelId,
      published: sql<number>`count(*)`.mapWith(Number),
      measured: sql<number>`count(${latest.id})`.mapWith(Number),
      views: sql<number>`coalesce(sum(${latest.views}), 0)`.mapWith(Number),
      clicks: sql<number>`coalesce(sum(${latest.clicks}), 0)`.mapWith(Number),
      orders: sql<number>`coalesce(sum(${latest.orders}), 0)`.mapWith(Number),
      revenue: sql<number>`coalesce(sum(${latest.revenue}), 0)`.mapWith(Number),
      lastPostedAt: sql`max(${publication.postedAt})`.mapWith(publication.postedAt),
    }).from(publication)
      .leftJoinLateral(latest, sql`true`)
      .where(and(eq(publication.workspaceId, workspaceId), eq(publication.status, 'published'),
        since ? gte(publication.postedAt, since) : undefined))
      .groupBy(publication.channelId),
    db.select({
      channelId: video.channelId,
      pending: sql<number>`count(*) filter (where ${video.status} = 'pending_review')`.mapWith(Number),
      ready: sql<number>`count(*) filter (where ${video.status} = 'ready')`.mapWith(Number),
    })
      .from(video)
      .where(and(eq(video.workspaceId, workspaceId), inArray(video.status, ['pending_review', 'ready'])))
      .groupBy(video.channelId),
  ]);

  return {
    posts: new Map(posts.map((row) => [row.channelId, row])),
    videos: new Map(videos.map((row) => [row.channelId, row])),
  };
}

export async function listChannelTopHooks(db: Db, workspaceId: string, since: Date, activeOnly = false, channelId?: string) {
  const latest = latestPublicationMetric(db);
  const rows = await db.selectDistinctOn([publication.channelId], {
    channelId: publication.channelId,
    channelName: channel.name,
    publicationId: publication.id,
    spec: videoVersion.spec,
    views: latest.views,
    clicks: latest.clicks,
    completionRate: latest.completionRate,
  }).from(publication)
    .leftJoin(channel, and(eq(channel.id, publication.channelId), eq(channel.workspaceId, workspaceId)))
    .innerJoin(videoVersion, eq(videoVersion.id, publication.videoVersionId))
    .innerJoinLateral(latest, sql`true`)
    .where(and(eq(publication.workspaceId, workspaceId), eq(publication.status, 'published'),
      gte(publication.postedAt, since),
      activeOnly ? and(isNotNull(channel.id), isNull(channel.archivedAt)) : undefined,
      channelId ? eq(publication.channelId, channelId) : undefined))
    .orderBy(publication.channelId, desc(latest.views), desc(publication.postedAt), desc(publication.id));

  return new Map(rows.map(({ channelId, spec, ...metrics }) => [channelId, {
    ...metrics,
    text: spec.scenes.find((scene) => scene.role === 'hook')?.narration ?? spec.scenes[0]?.narration ?? '',
  }]));
}
