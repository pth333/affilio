import { FB_GRAPH_VERSION } from '#src/config/index.ts';
import { PublishRateLimitError, PublishRejectedError, type ChannelRow, type Publisher, type PublishResult } from '#src/publish/publisher.ts';

export interface FacebookCredentials {
  pageId?: string;
  accessToken?: string;
  graphVersion?: string;
}

function readFacebookPageCredentials(channel: ChannelRow) {
  const credentials = channel.credentials as FacebookCredentials;
  return {
    pageId: (credentials.pageId ?? channel.account ?? '').trim(),
    accessToken: (credentials.accessToken ?? '').trim(),
    graphVersion: credentials.graphVersion,
  };
}

interface UploadResponse {
  video_id?: string;
  upload_session_id?: string;
  start_offset?: string;
  end_offset?: string;
  skip_upload?: boolean;
  success?: boolean;
  error?: { code?: number; message?: string };
}

const REJECTED_UPLOAD_CODES = new Set([100, 190, 200, 368, 382, 389, 6000]);

function readOffsets(response: UploadResponse, size: number) {
  const start = Number(response.start_offset ?? NaN);
  const end = Number(response.end_offset ?? NaN);
  if (!response.start_offset || !response.end_offset || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
    || start < 0 || start > end || end > size || (start === end && end !== size)) {
    throw new Error('Facebook trả về offset upload không hợp lệ');
  }
  return { start, end };
}

export function createFacebookPublisher(channel: ChannelRow): Publisher {
  const { pageId, accessToken, graphVersion } = readFacebookPageCredentials(channel);
  if (!pageId || !accessToken) {
    throw new Error(
      `kênh Facebook "${channel.name}" thiếu credential: cần Page ID (pageId) và Page access token trong channel.credentials`,
    );
  }
  const version = (graphVersion ?? FB_GRAPH_VERSION).trim();
  const url = `https://graph-video.facebook.com/${version}/${encodeURIComponent(pageId)}/videos`;

  async function postPhase(form: FormData, signal?: AbortSignal): Promise<UploadResponse> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}` },
      body: form,
      ...(signal ? { signal } : {}),
    });
    const data = (await res.json().catch(() => null)) as UploadResponse | null;
    if (!res.ok || !data || data.error) {
      const phase = form.get('upload_phase');
      const message = `Facebook lỗi ${res.status} ở bước ${phase}: ${data?.error?.message ?? 'phản hồi không hợp lệ'}`;
      const rateLimit = readFacebookRateLimit(res, pageId, data?.error?.code, message, phase === 'finish');
      if (rateLimit) throw rateLimit;
      if (res.status >= 400 && res.status < 500 && data?.error?.code && REJECTED_UPLOAD_CODES.has(data.error.code)) {
        throw new PublishRejectedError(message);
      }
      throw new Error(message);
    }
    return data;
  }

  const finishUpload: Publisher['finishUpload'] = async ({ externalId, uploadSessionId, caption, signal }) => {
    signal?.throwIfAborted();
    const finish = new FormData();
    finish.set('upload_phase', 'finish');
    finish.set('upload_session_id', uploadSessionId);
    finish.set('published', 'true');
    finish.set('description', caption);
    const deadline = AbortSignal.timeout(60_000);
    const response = await postPhase(finish, signal ? AbortSignal.any([signal, deadline]) : deadline);
    if (response.success !== true) throw new Error('Facebook chưa xác nhận kết quả đăng video');
    return { externalId, url: `https://www.facebook.com/${externalId}` };
  };

  const publish: Publisher['publish'] = async ({ bytes, fileName, caption, beforeFinish, signal }) => {
    const start = new FormData();
    start.set('upload_phase', 'start');
    start.set('file_size', String(bytes.length));
    const session = await postPhase(start, signal);
    const { video_id: videoId, upload_session_id: sessionId } = session;
    if (!videoId || !sessionId) throw new Error('Facebook không trả về ID video và phiên upload');

    if (!session.skip_upload) {
      let offsets = readOffsets(session, bytes.length);
      while (offsets.start !== offsets.end) {
        const transfer = new FormData();
        transfer.set('upload_phase', 'transfer');
        transfer.set('upload_session_id', sessionId);
        transfer.set('start_offset', String(offsets.start));
        const chunk = new Uint8Array(bytes.subarray(offsets.start, offsets.end));
        transfer.set('video_file_chunk', new Blob([chunk], { type: 'video/mp4' }), fileName);
        const next = readOffsets(await postPhase(transfer, signal), bytes.length);
        if (next.start <= offsets.start) throw new Error('Facebook không xác nhận đã nhận thêm dữ liệu video');
        offsets = next;
      }
    }

    signal?.throwIfAborted();
    if (!(await beforeFinish(videoId, sessionId))) return null;
    return finishUpload({ externalId: videoId, uploadSessionId: sessionId, caption, signal });
  };
  return {
    facebookPageId: pageId,
    publish,
    finishUpload,
    checkPublished(externalId, signal) {
      return checkFacebookVideoPublished(externalId, { pageId, accessToken, version, signal });
    },
    comment({ externalId, message, signal }) {
      return postFacebookVideoComment({ videoId: externalId, pageId, message, accessToken, version, signal });
    },
  };
}

/** URL Facebook luôn tuyệt đối: Graph đôi khi trả permalink dạng /reel/<id>/ → thiếu host thành link localhost. */
export function toFacebookUrl(value: string | null | undefined, fallbackId?: string): string {
  const raw = (value ?? '').trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/')) return `https://www.facebook.com${raw}`;
  const fallback = fallbackId ? `https://www.facebook.com/${fallbackId}` : '';
  return raw ? `https://www.facebook.com/${raw}` : fallback;
}

export interface FacebookPageVideo {
  id: string;
  description: string | null;
  createdAt: string | null;
  url: string;
}

export interface FacebookPageVideoOptions {
  limit?: number;
  after?: string | undefined;
  before?: string | undefined;
  graphVersion?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Video đã đăng trên Page (Graph API `/{page-id}/videos`) để hiện trong tab "Đã đăng".
 * Dùng Page access token đã giải mã; lỗi token/quyền sẽ trả message của Facebook.
 */
export async function fetchFacebookVideoPage(
  channel: ChannelRow,
  options: FacebookPageVideoOptions = {},
) {
  const { pageId, accessToken, graphVersion } = readFacebookPageCredentials(channel);
  if (!pageId || !accessToken) {
    throw new Error(`kênh Facebook "${channel.name}" thiếu credential để đọc video trên Page`);
  }
  const version = (options.graphVersion ?? graphVersion ?? FB_GRAPH_VERSION).trim();
  const limit = Math.min(100, Math.max(1, options.limit ?? 25));
  const params = new URLSearchParams({ fields: 'id,description,created_time,permalink_url', limit: String(limit) });
  if (options.after) params.set('after', options.after);
  if (options.before) params.set('before', options.before);
  const res = await (options.fetchImpl ?? fetch)(
    `https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}/videos?${params.toString()}`,
    { headers: { authorization: `Bearer ${accessToken}` } },
  );
  const json = (await res.json().catch(() => null)) as
    | {
        data?: { id?: string; description?: string; created_time?: string; permalink_url?: string }[];
        error?: { message?: string };
        paging?: { next?: string; previous?: string; cursors?: { after?: string; before?: string } };
      }
    | null;
  if (!res.ok || !json?.data) {
    throw new Error(`Facebook lỗi ${res.status}: ${json?.error?.message ?? 'không lấy được video của Page'}`);
  }
  const items: FacebookPageVideo[] = json.data
    .filter((video): video is { id: string; description?: string; created_time?: string; permalink_url?: string } =>
      Boolean(video.id),
    )
    .map((video) => ({
      id: video.id,
      description: video.description ?? null,
      createdAt: video.created_time ?? null,
      url: toFacebookUrl(video.permalink_url, video.id),
    }));
  return {
    items,
    nextCursor: json.paging?.next ? json.paging.cursors?.after ?? null : null,
    previousCursor: json.paging?.previous ? json.paging.cursors?.before ?? null : null,
  };
}

export async function listFacebookPageVideos(channel: ChannelRow, options?: FacebookPageVideoOptions): Promise<FacebookPageVideo[]> {
  return (await fetchFacebookVideoPage(channel, options)).items;
}

export async function checkFacebookVideoPublished(
  videoId: string,
  { pageId, accessToken, version, signal }: { pageId: string; accessToken: string; version: string; signal?: AbortSignal | undefined },
): Promise<PublishResult | null> {
  const fields = new URLSearchParams({ fields: 'id,published,status,permalink_url' });
  const deadline = AbortSignal.timeout(20_000);
  const res = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(videoId)}?${fields}`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  const video = (await res.json().catch(() => null)) as {
    id?: string;
    published?: boolean;
    status?: { video_status?: string; publishing_phase?: { status?: string; publish_status?: string } };
    permalink_url?: string;
    error?: { code?: number; message?: string };
  } | null;
  if (!res.ok || !video || video.error) {
    const message = `Facebook lỗi ${res.status} khi kiểm tra video: ${video?.error?.message ?? 'phản hồi không hợp lệ'}`;
    throw readFacebookRateLimit(res, pageId, video?.error?.code, message) ?? new Error(message);
  }
  if (video.id !== videoId) return null;
  const published = video.status?.publishing_phase?.publish_status === 'published'
    || (video.published === true && video.status?.video_status === 'ready');
  if (published) return { externalId: videoId, url: toFacebookUrl(video.permalink_url, videoId) };
  if (video.status?.video_status === 'error' || video.status?.publishing_phase?.status === 'error') {
    throw new PublishRejectedError('Facebook báo video không đăng được');
  }
  return null;
}

async function postFacebookVideoComment({
  videoId, pageId, message, accessToken, version, signal,
}: {
  videoId: string;
  pageId: string;
  message: string;
  accessToken: string;
  version: string;
  signal?: AbortSignal | undefined;
}): Promise<string> {
  const res = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(videoId)}/comments`, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}` },
    body: new URLSearchParams({ message }),
    ...(signal ? { signal } : {}),
  });
  const json = (await res.json().catch(() => null)) as { id?: string; error?: { message?: string; code?: number } } | null;
  if (!res.ok || !json?.id) {
    const message = `Facebook lỗi ${res.status} khi đăng bình luận: ${json?.error?.message ?? 'không nhận được ID bình luận'}`;
    throw readFacebookRateLimit(res, pageId, json?.error?.code, message) ?? new Error(message);
  }
  return json.id;
}

const PAGE_RATE_LIMIT_CODE = 80001;

function usageDelayMs(header: string | null, pageId: string): number | undefined {
  if (!header) return undefined;
  let usage: unknown;
  try {
    usage = JSON.parse(header);
  } catch {
    return undefined;
  }
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return undefined;

  const pages = Object.entries(usage).flatMap(([id, entries]) => (
    Array.isArray(entries)
      ? entries.flatMap((entry: unknown) => (
        entry && typeof entry === 'object' && 'type' in entry && entry.type === 'pages' ? [{ id, entry }] : []
      ))
      : []
  ));
  const matching = pages.filter(({ id }) => id === pageId);
  // Meta cũng dùng ID business làm khóa. Khi không có khóa Page, dùng thời gian chờ dài nhất của các mục pages.
  const delays = (matching.length ? matching : pages).map(({ entry }) => {
    if (!('estimated_time_to_regain_access' in entry) || typeof entry.estimated_time_to_regain_access !== 'number') return 0;
    const milliseconds = Math.ceil(entry.estimated_time_to_regain_access * 60_000);
    return Number.isSafeInteger(milliseconds) && milliseconds > 0 ? milliseconds : 0;
  });
  return Math.max(0, ...delays) || undefined;
}

function retryAfterMs(header: string | null): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  const milliseconds = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isSafeInteger(milliseconds) && milliseconds > 0 ? milliseconds : undefined;
}

function readFacebookRateLimit(
  response: Response,
  pageId: string,
  code: number | undefined,
  message: string,
  isFinishRequest = false,
): PublishRateLimitError | null {
  if (code !== PAGE_RATE_LIMIT_CODE && response.status !== 429) return null;
  const usageDelay = usageDelayMs(response.headers.get('X-Business-Use-Case-Usage'), pageId);
  const delay = usageDelay ?? retryAfterMs(response.headers.get('Retry-After'));
  const finishRejected = isFinishRequest && (
    (code === PAGE_RATE_LIMIT_CODE && response.status < 500) || (response.status === 429 && usageDelay !== undefined)
  );
  const limitedPageId = code === PAGE_RATE_LIMIT_CODE || usageDelay !== undefined ? pageId : undefined;
  return new PublishRateLimitError(message, delay, finishRejected, limitedPageId);
}
