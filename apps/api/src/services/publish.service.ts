import {
  addMetricSnapshot,
  confirmPublication as confirmPublicationRecord,
  createChannel,
  createPublication as createPublicationRecord,
  deleteChannel,
  listChannels,
  listPublicationMetrics,
  listPublications,
  metricsSummary,
  publishQueue,
  startPublishWorkflow,
  videoUrlFor,
  type AddMetricInput,
  type ChannelRow,
  type MetricsSummary,
  type Db,
  type PublicationFailure,
  type PublicationListItem,
  type PublicationMetricRow,
  type PublishQueueItem,
  type TemporalClient,
} from '@affilio/core';
import type { ConnectChannelInput, CreatePublicationInput } from '#src/schemas.ts';
import { badRequest, conflict, notFound } from '#src/shared.ts';

/**
 * Tầng nghiệp vụ xuất bản: kênh đã nối, hàng đợi video đã render xong, bản ghi đăng.
 * Không biết gì về HTTP — controller đổi lỗi thành mã trạng thái.
 */

/** Kênh trả ra client: KHÔNG bao giờ kèm credentials (token nền tảng). */
export interface ChannelView {
  id: string;
  platform: string;
  name: string;
  account: string | null;
  mode: 'stub' | 'oauth';
  status: string;
  lastUsedAt: Date | null;
  createdAt: Date;
}

function toChannelView(row: ChannelRow): ChannelView {
  return {
    id: row.id,
    platform: row.platform,
    name: row.name,
    account: row.account,
    mode: row.mode,
    status: row.status,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  };
}

export async function getChannels(db: Db, workspaceId: string): Promise<ChannelView[]> {
  return (await listChannels(db, workspaceId)).map(toChannelView);
}

export async function connectChannel(db: Db, workspaceId: string, input: ConnectChannelInput): Promise<ChannelView> {
  const credentials: Record<string, unknown> = {};
  if (input.accessToken) credentials.accessToken = input.accessToken;
  if (input.refreshToken) credentials.refreshToken = input.refreshToken;
  const row = await createChannel(db, {
    workspaceId,
    platform: input.platform,
    name: input.name,
    account: input.account ?? null,
    // Có token nghĩa là người dùng đã có app OAuth; chưa có thì tạo kênh stub để chạy thử luồng đăng.
    mode: input.accessToken ? 'oauth' : 'stub',
    credentials,
  });
  return toChannelView(row);
}

export async function disconnectChannel(db: Db, workspaceId: string, channelId: string): Promise<void> {
  const removed = await deleteChannel(db, { workspaceId, channelId });
  if (!removed) throw notFound('Không tìm thấy kênh');
}

export interface PublishQueueView extends PublishQueueItem {
  /** URL mp4 final để UI phát/tải trực tiếp. */
  videoUrl: string | null;
}

export async function getPublishQueue(db: Db, workspaceId: string): Promise<PublishQueueView[]> {
  const items = await publishQueue(db, { workspaceId });
  return items.map((item) => ({ ...item, videoUrl: videoUrlFor(item.videoStorageKey) }));
}

/** Đổi lý do lõi trả về thành lỗi HTTP tương ứng. */
function throwPublicationError(reason: PublicationFailure, message: string): never {
  switch (reason) {
    case 'not_found':
      throw notFound(message);
    case 'not_ready':
    case 'no_render':
      throw conflict(message);
    default:
      throw badRequest(message);
  }
}

export interface PublishNowResult {
  publicationId: string;
  workflowId: string;
  runId: string | null;
}

/** Tạo bản ghi đăng rồi giao worker upload (Temporal giữ retry, API trả ngay). */
export async function publishNow(
  db: Db,
  temporal: TemporalClient,
  workspaceId: string,
  input: CreatePublicationInput,
): Promise<PublishNowResult> {
  const created = await createPublicationRecord(db, {
    workspaceId,
    videoId: input.videoId,
    channelId: input.channelId ?? null,
    platform: input.platform,
    caption: input.caption ?? null,
  });
  if (!created.ok) throwPublicationError(created.reason, created.message);
  const started = await startPublishWorkflow(temporal, { workspaceId, publicationId: created.publication.id });
  return { publicationId: created.publication.id, workflowId: started.workflowId, runId: started.runId };
}

/** Người dùng đăng tay ngoài hệ thống rồi dán link: ghi nhận đã đăng + video sang published. */
export async function confirmPublished(
  db: Db,
  workspaceId: string,
  publicationId: string,
  url: string,
): Promise<{ id: string; status: string; url: string | null; postedAt: Date | null }> {
  const result = await confirmPublicationRecord(db, { workspaceId, publicationId, url });
  if (!result.ok) throwPublicationError(result.reason, result.message);
  return { id: result.publication.id, status: result.publication.status, url: result.publication.url, postedAt: result.publication.postedAt };
}

export async function getPublications(db: Db, workspaceId: string): Promise<PublicationListItem[]> {
  return listPublications(db, { workspaceId });
}
export interface MetricsOverview {
  summary: MetricsSummary;
  publications: PublicationMetricRow[];
}

/** Nhập số liệu hiệu quả cho một lần đăng; 404 nếu không thuộc workspace. */
export async function addMetrics(db: Db, workspaceId: string, publicationId: string, input: AddMetricInput) {
  const snapshot = await addMetricSnapshot(db, { workspaceId, publicationId, input });
  if (!snapshot) throw notFound('Không tìm thấy lần đăng');
  return snapshot;
}

/** Tổng hợp + bảng hiệu quả theo lần đo mới nhất của từng lần đăng. */
export async function getMetrics(db: Db, workspaceId: string, limit: number): Promise<MetricsOverview> {
  return {
    summary: await metricsSummary(db, { workspaceId, limit }),
    publications: await listPublicationMetrics(db, { workspaceId, limit }),
  };
}