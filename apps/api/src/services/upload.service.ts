import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { isMediaLayoutKey, normalizeStorageKey, type Storage } from '@affilio/core';
import { badRequest } from '#src/shared.ts';

/**
 * Presign upload: server cấp URL PUT tạm thời để browser đẩy bytes thẳng lên R2,
 * rồi xác nhận ở endpoint `confirm`. Driver local không presign được → trả `relay`
 * để client quay lại đường base64 cũ.
 */

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 25 * 1024 * 1024;

/** MIME ⇄ đuôi tệp cho các loại upload của dự án. */
export const UPLOAD_MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

const EXT_MIME = Object.fromEntries(Object.entries(UPLOAD_MIME_EXT).map(([mime, ext]) => [ext, mime])) as Record<string, string>;

export const IMAGE_EXTS = ['png', 'jpg', 'webp'] as const;
export const VIDEO_EXTS = ['mp4', 'webm', 'mov'] as const;

/** Đuôi tệp cho MIME client khai báo; null nếu không hỗ trợ. */
export function extForUploadMime(mime: string): string | null {
  return UPLOAD_MIME_EXT[mime] ?? null;
}

/** MIME từ đuôi key do server cấp. */
export function mimeForUploadKey(key: string): string | null {
  const ext = key.split('.').pop()?.toLowerCase() ?? '';
  return EXT_MIME[ext] ?? null;
}

export type PresignResponse =
  | { mode: 'put'; key: string; url: string; headers: Record<string, string>; expiresInSec: number }
  | { mode: 'relay' };

/** Cấp URL PUT nếu driver hỗ trợ; ngược lại báo client dùng relay base64. */
export async function presignUpload(storage: Storage, key: string, contentType: string): Promise<PresignResponse> {
  const presigned = await storage.presignPut(key, { contentType });
  if (!presigned) return { mode: 'relay' };
  return { mode: 'put', key: normalizeStorageKey(key), ...presigned };
}

/**
 * Kiểm key client gửi ở bước confirm: đúng layout media, đúng tiền tố tài nguyên và
 * đuôi tệp cho phép. Chặn việc gắn object lạ vào sản phẩm/cảnh.
 */
export function assertUploadKey(key: string, prefix: string, allowedExts: readonly string[]): string {
  let normalized: string;
  try {
    normalized = normalizeStorageKey(key);
  } catch {
    throw badRequest('Key tệp không hợp lệ');
  }
  if (!isMediaLayoutKey(normalized) || !normalized.startsWith(prefix)) {
    throw badRequest('Tệp không thuộc tài nguyên này');
  }
  const rest = normalized.slice(prefix.length);
  // Chỉ nhận đúng một tệp con do presign cấp: `<uuid>.<ext>`.
  if (!/^[0-9a-f-]{36}\.[a-z0-9]+$/i.test(rest)) throw badRequest('Key tệp không hợp lệ');
  const ext = rest.split('.').pop()?.toLowerCase() ?? '';
  if (!allowedExts.includes(ext)) throw badRequest(`Định dạng tệp chưa hỗ trợ: .${ext}`);
  return normalized;
}

/** Đọc bytes object đã upload (dùng cho confirm ảnh ≤5MB). */
export async function readUploadedBytes(storage: Storage, key: string): Promise<Buffer> {
  const bytes = await storage.get(key);
  if (!bytes || bytes.byteLength === 0) throw badRequest('Chưa thấy tệp tải lên — thử lại');
  return bytes;
}

/** Dựng lại data URL base64 để tái dùng nguyên luồng lưu ảnh cũ. */
export function toDataUrl(bytes: Buffer, mime: string): string {
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

/** Kích thước object đã upload; báo lỗi nếu chưa có hoặc vượt hạn mức. */
export async function uploadedSize(storage: Storage, key: string, maxBytes: number): Promise<number> {
  const head = await storage.head(key);
  if (!head) throw badRequest('Chưa thấy tệp tải lên — thử lại');
  if (head.size <= 0) throw badRequest('Tệp rỗng');
  if (head.size > maxBytes) throw badRequest(`Tệp tối đa ${Math.round(maxBytes / (1024 * 1024))} MB`);
  return head.size;
}

/** Tải object về cache (để ffprobe đọc) và tính sha256 theo luồng. */
export async function digestUploadedFile(storage: Storage, key: string): Promise<{ path: string; size: number; sha256: string }> {
  const path = await storage.materialize(key);
  const info = await stat(path);
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return { path, size: info.size, sha256: hash.digest('hex') };
}
