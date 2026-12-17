import { FB_GRAPH_VERSION } from '#src/publish/platforms/facebook/constants.ts';
import { readFacebookPageCredentials } from '#src/publish/platforms/facebook/credentials.ts';
import type { ChannelRow } from '#src/publish/types.ts';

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
