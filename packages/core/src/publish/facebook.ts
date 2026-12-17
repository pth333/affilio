import type { ChannelRow, Publisher } from '#src/publish/index.ts';

export const FB_GRAPH_VERSION = 'v27.0';

export interface FacebookCredentials {
  pageId?: string;
  accessToken?: string;
  graphVersion?: string;
}

export function createFacebookPublisher(channel: ChannelRow): Publisher {
  const credentials = channel.credentials as FacebookCredentials;
  const pageId = (credentials.pageId ?? channel.account ?? '').trim();
  const accessToken = (credentials.accessToken ?? '').trim();
  if (!pageId || !accessToken) {
    throw new Error(
      `kênh Facebook "${channel.name}" thiếu credential: cần Page ID (pageId) và Page access token trong channel.credentials`,
    );
  }
  const version = (credentials.graphVersion ?? FB_GRAPH_VERSION).trim();

  return {
    async publish({ bytes, fileName, caption, signal }) {
      const form = new FormData();
      form.append('source', new Blob([new Uint8Array(bytes)], { type: 'video/mp4' }), fileName);
      form.append('description', caption);
      const res = await fetch(`https://graph-video.facebook.com/${version}/${encodeURIComponent(pageId)}/videos`, {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}` },
        body: form,
        ...(signal ? { signal } : {}),
      });
      const json = (await res.json().catch(() => null)) as { id?: string; error?: { message?: string } } | null;
      if (!res.ok || !json?.id) {
        throw new Error(`Facebook lỗi ${res.status}: ${json?.error?.message ?? 'không rõ lý do'}`);
      }
      return { externalId: json.id, url: `https://www.facebook.com/${json.id}` };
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
  const credentials = channel.credentials as FacebookCredentials;
  const pageId = (credentials.pageId ?? channel.account ?? '').trim();
  const accessToken = (credentials.accessToken ?? '').trim();
  if (!pageId || !accessToken) {
    throw new Error(`kênh Facebook "${channel.name}" thiếu credential để đọc video trên Page`);
  }
  const version = (options.graphVersion ?? credentials.graphVersion ?? FB_GRAPH_VERSION).trim();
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
