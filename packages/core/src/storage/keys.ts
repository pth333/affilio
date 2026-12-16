/**
 * Quy ước khóa tệp trong Storage — một chỗ duy nhất để mọi nơi ghi tệp dùng chung.
 *
 * Layout: `<loại>/<workspace>/…`, loại đứng trước để trên R2 thấy ngay đâu là ảnh, đâu là video
 * (`images/` chỉ chứa ảnh, `videos/` chỉ chứa video, sau này `audio/` cho TTS/nhạc).
 * Workspace nằm ở segment thứ hai nên vẫn chặn được truy cập chéo workspace ở `/api/media`.
 */
export const MEDIA_ROOTS = ['images', 'videos', 'audio'] as const;
export type MediaRoot = (typeof MEDIA_ROOTS)[number];

/** Ghép segment, bỏ dấu `/` thừa ở hai đầu để khóa luôn ở dạng chuẩn. */
function joinKey(...segments: readonly string[]): string {
  return segments
    .map((segment) => segment.replace(/^\/+|\/+$/g, ''))
    .filter((segment) => segment.length > 0)
    .join('/');
}

/** Ảnh AI của một cảnh: `images/<ws>/ai/<cacheKey>.<ext>`. */
export function aiImageKey(workspaceId: string, fileName: string): string {
  return joinKey('images', workspaceId, 'ai', fileName);
}

/** Ảnh sản phẩm: `images/<ws>/products/<productId>/<file>`. */
export function productImageKey(workspaceId: string, productId: string, fileName: string): string {
  return joinKey('images', workspaceId, 'products', productId, fileName);
}

/** Ảnh thật người dùng upload cho một cảnh: `images/<ws>/scenes/<videoId>/<file>`. */
export function sceneImageKey(workspaceId: string, videoId: string, fileName: string): string {
  return joinKey('images', workspaceId, 'scenes', videoId, fileName);
}

/** Clip người dùng tải lên cho một cảnh (hoặc clip AI đã có asset): `videos/<ws>/scenes/<videoId>/<file>`. */
export function sceneVideoKey(workspaceId: string, videoId: string, fileName: string): string {
  return joinKey('videos', workspaceId, 'scenes', videoId, fileName);
}

/** Bản render (preview/final): `videos/<ws>/renders/<videoId>/<file>.mp4`. */
export function renderVideoKey(workspaceId: string, videoId: string, fileName: string): string {
  return joinKey('videos', workspaceId, 'renders', videoId, fileName);
}

/** Lời thoại người dùng thu riêng cho video. */
export function recordedNarrationKey(workspaceId: string, fileName: string): string {
  return joinKey('audio', workspaceId, 'recorded-narration', fileName);
}

/**
 * Khóa layout cũ (`ws/<ws>/ai-images/…`, `ws/<ws>/renders/…`) → khóa layout mới.
 * Dùng cho `pnpm cli storage:push` khi chuyển dữ liệu cũ sang `images/` – `videos/`.
 * Trả `null` khi khóa đã ở layout mới hoặc không nhận dạng được.
 */
export function remapLegacyStorageKey(key: string): string | null {
  const parts = key.split('/').filter((part) => part.length > 0);
  if (parts[0] !== 'ws' || parts.length < 4) return null;
  const [, workspaceId, kind, ...rest] = parts;
  if (!workspaceId || !kind) return null;

  switch (kind) {
    case 'ai-images':
      return rest.length === 1 ? aiImageKey(workspaceId, rest[0] ?? '') : null;
    case 'products':
      return rest.length >= 2 ? productImageKey(workspaceId, rest[0] ?? '', rest.slice(1).join('/')) : null;
    case 'videos':
      // Ảnh upload cho cảnh nằm trong thư mục tên `videos` ở layout cũ; nay phải về `images/scenes`.
      return rest.length >= 3 && rest[1] === 'scenes'
        ? sceneImageKey(workspaceId, rest[0] ?? '', rest.slice(2).join('/'))
        : null;
    case 'renders':
      return rest.length >= 2 ? renderVideoKey(workspaceId, rest[0] ?? '', rest.slice(1).join('/')) : null;
    default:
      return null;
  }
}

/**
 * Khóa đã nằm trong layout `images/` – `videos/` – `audio/` chưa (không cần đổi tên khi đẩy lên R2).
 * Dùng cho `storage:push`: tệp do app ghi sau khi đổi layout vẫn phải được đẩy lên bucket.
 */
export function isMediaLayoutKey(key: string): boolean {
  const root = key.split('/')[0];
  return root !== undefined && (MEDIA_ROOTS as readonly string[]).includes(root);
}

/**
 * Khóa có phải tệp media của đúng workspace này không — dùng cho endpoint `/api/media`.
 * Vẫn chấp nhận layout cũ `ws/<ws>/…` trong giai đoạn chuyển tiếp cho tới khi `storage:push` xong.
 */
export function isWorkspaceMediaKey(key: string, workspaceId: string): boolean {
  const parts = key.split('/').filter((part) => part.length > 0);
  if (parts.length < 3) return false;
  const [root, keyWorkspace] = parts;
  if (keyWorkspace !== workspaceId) return false;
  if (root !== undefined && (MEDIA_ROOTS as readonly string[]).includes(root)) return true;
  return root === 'ws';
}
