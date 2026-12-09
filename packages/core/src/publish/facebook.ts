import type { ChannelRow } from '#src/publish/index.ts';
import type { Publisher } from '#src/publish/publisher.ts';

/**
 * Facebook: đăng video lên Page qua Meta Graph API.
 * Credential trong `channel.credentials`: `pageId` (hoặc dùng `channel.account`) + `accessToken`
 * (Page access token có quyền `pages_manage_posts`/`publish_video`), tuỳ chọn `graphVersion`.
 */
export const FB_GRAPH_VERSION = 'v23.0';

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
