export async function postFacebookVideoComment({
  videoId, message, accessToken, version, signal,
}: {
  videoId: string;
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
  const json = (await res.json().catch(() => null)) as { id?: string; error?: { message?: string } } | null;
  if (!res.ok || !json?.id) {
    throw new Error(`Facebook lỗi ${res.status} khi đăng bình luận: ${json?.error?.message ?? 'không nhận được ID bình luận'}`);
  }
  return json.id;
}
