import {
  addMetricSnapshot,
  buildFacebookOAuthUrl,
  confirmPublication as confirmPublicationRecord,
  createChannel,
  createPublication as createPublicationRecord,
  countChannelTabs,
  countPublications,
  countPublishQueue,
  deleteChannel,
  encryptCredentials,
  exchangeFacebookCode,
  FB_DEFAULT_SCOPES,
  fetchFacebookVideoPage,
  findChannel,
  listChannelPage,
  listChannelStats,
  listChannelTopHooks,
  listChannels,
  listFacebookPages,
  listPublicationMetrics,
  listPublications,
  metricsSummary,
  pageBounds,
  decryptCredentials,
  parseCredentialsKey,
  publishQueue,
  signOAuthState,
  summarizePublicationMetrics,
  startPublishWorkflow,
  updateChannel,
  verifyOAuthState,
  videoUrlFor,
  type AddMetricInput,
  type AppConfig,
  type ChannelRow,
  type MetricsSummary,
  type Pagination,
  type Db,
  type FacebookOAuthReturnPath,
  type PublicationFailure,
  type PublicationListItem,
  type PublicationMetricRow,
  type PublishQueueItem,
  type TemporalClient,
} from '@affilio/core';
import type { ConnectChannelInput, CreatePublicationInput, FacebookVideosQuery, NumberedPageQuery, UpdateChannelInput } from '#src/schemas.ts';
import { badRequest, conflict, notFound } from '#src/shared.ts';

/**
 * Tầng nghiệp vụ xuất bản: kênh đã nối, hàng đợi video đã render xong, bản ghi đăng.
 * Không biết gì về HTTP — controller đổi lỗi thành mã trạng thái.
 */

/** Kênh trả ra client: KHÔNG bao giờ kèm credentials (token nền tảng). */
export type ChannelView = Omit<ChannelRow, 'workspaceId' | 'credentials'>;

function toChannelView(row: ChannelRow): ChannelView {
  return {
    id: row.id,
    platform: row.platform,
    name: row.name,
    account: row.account,
    mode: row.mode,
    status: row.status,
    category: row.category,
    series: row.series,
    tone: row.tone,
    followers: row.followers,
    archivedAt: row.archivedAt,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  };
}

export async function getChannels(db: Db, workspaceId: string): Promise<ChannelView[]> {
  return (await listChannels(db, workspaceId)).map(toChannelView);
}

export async function getChannelPage(db: Db, workspaceId: string, options: Parameters<typeof listChannelPage>[2]) {
  const result = await listChannelPage(db, workspaceId, options);
  return { ...result, items: result.items.map(toChannelView) };
}

export async function getChannelOverview(
  db: Db, workspaceId: string, { days, page, limit, channelId, tab }:
  NumberedPageQuery & { days?: number | undefined; channelId?: string | undefined; tab?: 'active' | 'archived' | undefined },
) {
  const since = days === undefined ? undefined : new Date(Date.now() - days * 86_400_000);
  const [result, { posts, videos }, hooks, counts] = await Promise.all([
    page === undefined ? getChannels(db, workspaceId).then((items) => ({ items, pagination: undefined }))
      : getChannelPage(db, workspaceId, { page, limit, channelId, tab }),
    listChannelStats(db, workspaceId, since),
    since ? listChannelTopHooks(db, workspaceId, since, tab === 'active', channelId) : undefined,
    tab && !since ? countChannelTabs(db, workspaceId) : undefined,
  ]);
  const items = result.items.map((row) => {
    const stats = posts.get(row.id);
    return {
      ...row,
      pending: videos.get(row.id)?.pending ?? 0,
      ready: videos.get(row.id)?.ready ?? 0,
      published: stats?.published ?? 0,
      measured: stats?.measured ?? 0,
      views: stats?.views ?? 0,
      clicks: stats?.clicks ?? 0,
      orders: stats?.orders ?? 0,
      revenue: stats?.revenue ?? 0,
      lastPostedAt: stats?.lastPostedAt ?? null,
      topHook: hooks?.get(row.id) ?? null,
    };
  });
  const bestHook = [...(hooks?.values() ?? [])].reduce<NonNullable<typeof items[number]['topHook']> | null>(
    (best, hook) => hook.text && hook.views > (best?.views ?? -1) ? hook : best, null,
  );
  return {
    items,
    pagination: result.pagination,
    counts,
    bestHook,
    summary: {
      ready: [...videos.values()].reduce((sum, row) => sum + row.ready, 0),
      published: [...posts.values()].reduce((sum, row) => sum + row.published, 0),
    },
  };
}

export async function editChannel(db: Db, workspaceId: string, id: string, input: UpdateChannelInput): Promise<ChannelView> {
  const row = await updateChannel(db, workspaceId, id, input);
  if (!row) throw notFound('Không tìm thấy kênh');
  return toChannelView(row);
}

export async function requireActiveChannel(db: Db, workspaceId: string, id?: string): Promise<void> {
  if (!id) return;
  const row = await findChannel(db, workspaceId, id);
  if (!row) throw notFound('Không tìm thấy kênh');
  if (row.archivedAt) throw conflict('Kênh đã lưu trữ');
}

export async function connectChannel(
  db: Db,
  workspaceId: string,
  input: ConnectChannelInput,
  options: { credentialsKey?: string | undefined } = {},
): Promise<ChannelView> {
  const credentials: Record<string, unknown> = {};
  if (input.accessToken) credentials.accessToken = input.accessToken;
  if (input.refreshToken) credentials.refreshToken = input.refreshToken;
  const key = parseCredentialsKey(options.credentialsKey);
  const row = await createChannel(db, {
    workspaceId,
    platform: input.platform,
    name: input.name,
    account: input.account ?? null,
    // Có token nghĩa là người dùng đã có app OAuth; chưa có thì tạo kênh stub để chạy thử luồng đăng.
    mode: input.accessToken ? 'oauth' : 'stub',
    // Token nền tảng phải mã hoá khi có CREDENTIALS_KEY (khuyến nghị bật ở production).
    credentials: key && input.accessToken ? { ...encryptCredentials(credentials, key) } : credentials,
  });
  return toChannelView(row);
}

// ───────────────────────── Facebook OAuth ─────────────────────────

export interface FacebookOAuthStartView {
  url: string;
}

/** URL đăng nhập Facebook kèm `state` ký theo workspace — user không phải dán token tay. */
export function facebookOAuthStart(
  config: Pick<AppConfig, 'FB_APP_ID' | 'FB_APP_SECRET' | 'FB_OAUTH_REDIRECT' | 'FB_OAUTH_SCOPES' | 'FB_GRAPH_VERSION'>,
  session: { workspaceId: string; userId: string },
  returnTo: FacebookOAuthReturnPath = '/channels',
): FacebookOAuthStartView {
  if (!config.FB_APP_ID || !config.FB_APP_SECRET) {
    throw conflict('Chưa cấu hình Facebook App: thiếu FB_APP_ID / FB_APP_SECRET');
  }
  const state = signOAuthState(
    { workspaceId: session.workspaceId, userId: session.userId, issuedAt: Date.now(), returnTo },
    config.FB_APP_SECRET,
  );
  const scopes = config.FB_OAUTH_SCOPES.split(',').map((scope) => scope.trim()).filter(Boolean);
  const url = buildFacebookOAuthUrl({
    appId: config.FB_APP_ID,
    redirectUri: config.FB_OAUTH_REDIRECT,
    state,
    scopes: scopes.length > 0 ? scopes : FB_DEFAULT_SCOPES,
    graphVersion: config.FB_GRAPH_VERSION,
  });
  return { url };
}

export interface FacebookOAuthCallbackResult {
  redirectUrl: string;
  pages: number;
  failure?: { reason: FacebookOAuthFailure; databaseCode?: string | undefined };
}

type FacebookOAuthFailure = 'not_configured' | 'invalid_state' | 'exchange_failed' | 'pages_failed' | 'save_failed';

function facebookReturnUrl(config: Pick<AppConfig, 'WEB_APP_URL'>, returnTo: FacebookOAuthReturnPath, query: Record<string, string>): string {
  const url = new URL(returnTo, config.WEB_APP_URL);
  url.search = new URLSearchParams(query).toString();
  return url.href;
}

export function facebookOAuthCancel(
  config: Pick<AppConfig, 'FB_APP_SECRET' | 'WEB_APP_URL'>,
  state: string,
): string {
  const signedState = config.FB_APP_SECRET ? verifyOAuthState(state, config.FB_APP_SECRET) : null;
  return facebookReturnUrl(config, signedState?.returnTo ?? '/channels', {
    facebook: 'error', reason: 'cancelled',
  });
}

/**
 * Callback Facebook trả về: verify state → đổi code lấy user token → lấy Page + Page token
 * → lưu mỗi Page thành một kênh → chuyển về trang đã mở kết nối.
 */
export async function facebookOAuthCallback(
  db: Db,
  config: Pick<
    AppConfig,
    'FB_APP_ID' | 'FB_APP_SECRET' | 'FB_OAUTH_REDIRECT' | 'FB_GRAPH_VERSION' | 'CREDENTIALS_KEY' | 'WEB_APP_URL'
  >,
  params: { code: string; state: string },
): Promise<FacebookOAuthCallbackResult> {
  const state = config.FB_APP_SECRET ? verifyOAuthState(params.state, config.FB_APP_SECRET) : null;
  const returnTo = state?.returnTo ?? '/channels';
  const failed = (reason: FacebookOAuthFailure, databaseCode?: string): FacebookOAuthCallbackResult => ({
    redirectUrl: facebookReturnUrl(config, returnTo, { facebook: 'error', reason }),
    pages: 0,
    failure: { reason, databaseCode },
  });
  if (!config.FB_APP_ID || !config.FB_APP_SECRET) return failed('not_configured');

  if (!state) return failed('invalid_state');

  const oauth = {
    appId: config.FB_APP_ID,
    appSecret: config.FB_APP_SECRET,
    redirectUri: config.FB_OAUTH_REDIRECT,
    graphVersion: config.FB_GRAPH_VERSION,
  };
  let failure: FacebookOAuthFailure = 'exchange_failed';
  try {
    const token = await exchangeFacebookCode(oauth, params.code);
    failure = 'pages_failed';
    const pages = await listFacebookPages(oauth, token.accessToken);
    if (pages.length === 0) {
      return { redirectUrl: facebookReturnUrl(config, returnTo, { facebook: 'no_pages' }), pages: 0 };
    }
    failure = 'save_failed';
    const key = parseCredentialsKey(config.CREDENTIALS_KEY);
    for (const page of pages) {
      const credentials: Record<string, unknown> = { pageId: page.id, accessToken: page.accessToken };
      await createChannel(db, {
        workspaceId: state.workspaceId,
        platform: 'facebook',
        name: page.name,
        account: page.id,
        mode: 'oauth',
        credentials: key ? { ...encryptCredentials(credentials, key) } : credentials,
      });
    }
    return {
      redirectUrl: facebookReturnUrl(config, returnTo, { facebook: 'connected', pages: String(pages.length) }),
      pages: pages.length,
    };
  } catch (err) {
    const cause: unknown = err instanceof Error ? (err.cause ?? err) : err;
    const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
    // Lỗi Drizzle có thể chứa cả tham số SQL, bao gồm token của Page.
    return failed(failure, failure === 'save_failed' && typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code) ? code : undefined);
  }
}

export async function disconnectChannel(db: Db, workspaceId: string, channelId: string): Promise<void> {
  const removed = await deleteChannel(db, { workspaceId, channelId });
  if (!removed) throw notFound('Không tìm thấy kênh');
}

export interface PublishQueueView extends PublishQueueItem {
  /** URL mp4 final để UI phát/tải trực tiếp. */
  videoUrl: string | null;
}

export async function getPublishQueue(db: Db, workspaceId: string, options?: Omit<Parameters<typeof publishQueue>[1], 'workspaceId'>): Promise<PublishQueueView[]> {
  const items = await publishQueue(db, { ...options, workspaceId });
  return items.map((item) => ({ ...item, videoUrl: videoUrlFor(item.videoStorageKey) }));
}

export async function getPublishQueuePage(db: Db, workspaceId: string, page: number, limit: number, unposted?: boolean) {
  const { offset, pagination } = pageBounds(page, limit, await countPublishQueue(db, workspaceId, unposted));
  return { items: await getPublishQueue(db, workspaceId, { limit, offset, unposted }), pagination };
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

export async function getPublicationPage(db: Db, workspaceId: string, page: number, limit: number) {
  const { offset, pagination } = pageBounds(page, limit, await countPublications(db, workspaceId));
  return { items: await listPublications(db, { workspaceId, limit, offset }), pagination };
}
export interface MetricsOverview {
  summary: MetricsSummary;
  publications: PublicationMetricRow[];
  pagination?: Pagination;
}

/** Nhập số liệu hiệu quả cho một lần đăng; 404 nếu không thuộc workspace. */
export async function addMetrics(db: Db, workspaceId: string, publicationId: string, input: AddMetricInput) {
  const snapshot = await addMetricSnapshot(db, { workspaceId, publicationId, input });
  if (!snapshot) throw notFound('Không tìm thấy lần đăng');
  return snapshot;
}

/** Tổng hợp + bảng hiệu quả theo lần đo mới nhất của từng lần đăng. */
export async function getMetrics(db: Db, workspaceId: string, { limit, channelId, page }:
  NumberedPageQuery & { channelId?: string | undefined }): Promise<MetricsOverview> {
  if (page === undefined) {
    const publications = await listPublicationMetrics(db, { workspaceId, limit, channelId });
    return { summary: metricsSummary(publications), publications };
  }
  const summary = await summarizePublicationMetrics(db, workspaceId, channelId);
  const { offset, pagination } = pageBounds(page, limit, summary.publications);
  const publications = await listPublicationMetrics(db, { workspaceId, limit, channelId, offset });
  return { summary, publications, pagination };
}
/** Video đã đăng trên Page Facebook của một kênh (OAuth) — dùng cho tab "Đã đăng". */
export async function getFacebookPageVideos(
  db: Db,
  config: Pick<AppConfig, 'CREDENTIALS_KEY' | 'FB_GRAPH_VERSION'>,
  params: FacebookVideosQuery & { workspaceId: string; channelId: string },
) {
  const channel = await findChannel(db, params.workspaceId, params.channelId);
  if (!channel) throw notFound('Không tìm thấy kênh');
  if (channel.platform !== 'facebook') throw badRequest('Chỉ kênh Facebook mới có danh sách video trên Page');
  if (channel.mode !== 'oauth') throw conflict('Kênh Facebook chưa kết nối OAuth nên không đọc được video trên Page');
  const decrypted = {
    ...channel,
    credentials: decryptCredentials(channel.credentials, parseCredentialsKey(config.CREDENTIALS_KEY)),
  };
  return fetchFacebookVideoPage(decrypted, {
    limit: params.limit, after: params.after, before: params.before, graphVersion: config.FB_GRAPH_VERSION,
  });
}
