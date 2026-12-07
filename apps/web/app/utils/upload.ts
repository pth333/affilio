/**
 * Upload qua presigned URL: browser đẩy bytes trực tiếp lên storage (R2),
 * API chỉ nhận request presign/confirm nhỏ. Driver local trả `relay` để dùng base64 cũ.
 */

export type PresignResponse =
  | { mode: 'put'; key: string; url: string; headers: Record<string, string>; expiresInSec: number }
  | { mode: 'relay' };

/** MIME khai báo trong data URL (`data:video/mp4;base64,...` → `video/mp4`). */
export function dataUrlMime(dataUrl: string): string {
  return /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'application/octet-stream';
}

/** Kích thước xấp xỉ của data URL (base64 dài gấp 4/3 bytes thật). */
export function dataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Math.floor((base64.length * 3) / 4);
}

/** PUT nội dung data URL lên presigned URL; ném lỗi để caller fallback về relay. */
export async function putDataUrlToPresigned(dataUrl: string, presign: Extract<PresignResponse, { mode: 'put' }>): Promise<void> {
  const blob = await (await fetch(dataUrl)).blob();
  const res = await fetch(presign.url, {
    method: 'PUT',
    headers: { ...presign.headers, 'content-type': blob.type || dataUrlMime(dataUrl) },
    body: blob,
  });
  if (!res.ok) throw new Error(`PUT tệp lên storage lỗi ${res.status}`);
}

/**
 * Thử presign trước; lỗi mạng/không hỗ trợ → trả false để caller dùng relay.
 * PUT lỗi cũng fallback relay (chưa có gì được ghi vào DB nên không sợ trùng).
 */
export async function tryPresignUpload(
  dataUrl: string,
  presign: () => Promise<PresignResponse>,
  confirm: (presign: Extract<PresignResponse, { mode: 'put' }>) => Promise<void>,
): Promise<boolean> {
  let result: PresignResponse;
  try {
    result = await presign();
  } catch {
    return false;
  }
  if (result.mode !== 'put') return false;
  try {
    await putDataUrlToPresigned(dataUrl, result);
  } catch {
    return false;
  }
  await confirm(result);
  return true;
}
