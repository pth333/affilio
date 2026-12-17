import { postFacebookVideoComment } from '#src/publish/platforms/facebook/comments.ts';
import { FB_GRAPH_VERSION } from '#src/publish/platforms/facebook/constants.ts';
import { readFacebookPageCredentials } from '#src/publish/platforms/facebook/credentials.ts';
import type { ChannelRow, Publisher } from '#src/publish/types.ts';

export function createFacebookPublisher(channel: ChannelRow): Publisher {
  const { pageId, accessToken, graphVersion } = readFacebookPageCredentials(channel);
  if (!pageId || !accessToken) {
    throw new Error(
      `kênh Facebook "${channel.name}" thiếu credential: cần Page ID (pageId) và Page access token trong channel.credentials`,
    );
  }
  const version = (graphVersion ?? FB_GRAPH_VERSION).trim();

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
    comment({ externalId, message, signal }) {
      return postFacebookVideoComment({ videoId: externalId, message, accessToken, version, signal });
    },
  };
}
