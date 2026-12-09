import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Credential nền tảng (Page access token…) phải mã hoá trước khi lưu vào `channel.credentials`.
 * AES-256-GCM: cùng một key từ env `CREDENTIALS_KEY` (base64 32 byte), IV ngẫu nhiên mỗi lần.
 */

export interface EncryptedCredentials {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

/** Đọc `CREDENTIALS_KEY`: base64 hoặc hex, phải đúng 32 byte. */
export function parseCredentialsKey(raw: string | undefined): Buffer | null {
  if (!raw || raw.trim() === '') return null;
  const value = raw.trim();
  const buffer = /^[0-9a-fA-F]{64}$/.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64');
  if (buffer.byteLength !== 32) {
    throw new Error('CREDENTIALS_KEY phải là 32 byte (base64 hoặc hex 64 ký tự)');
  }
  return buffer;
}

/** Sinh key ngẫu nhiên dạng base64 để dán vào `.env`. */
export function generateCredentialsKey(): string {
  return randomBytes(32).toString('base64');
}

export function isEncryptedCredentials(value: unknown): value is EncryptedCredentials {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { v?: unknown }).v === 1 &&
    typeof (value as { iv?: unknown }).iv === 'string' &&
    typeof (value as { tag?: unknown }).tag === 'string' &&
    typeof (value as { data?: unknown }).data === 'string'
  );
}

export function encryptCredentials(plain: Record<string, unknown>, key: Buffer): EncryptedCredentials {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(plain), 'utf8'), cipher.final()]);
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

/**
 * Giải mã credential; dữ liệu cũ lưu plaintext (trước khi có mã hoá) vẫn đọc được.
 * Credential đã mã hoá mà thiếu/sai key → ném lỗi rõ ràng (không âm thầm bỏ qua).
 */
export function decryptCredentials(stored: unknown, key: Buffer | null): Record<string, unknown> {
  if (stored === null || stored === undefined) return {};
  if (!isEncryptedCredentials(stored)) {
    return typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  }
  if (!key) throw new Error('credential đang mã hoá nhưng thiếu CREDENTIALS_KEY để giải mã');
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(stored.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(stored.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(stored.data, 'base64')), decipher.final()]).toString('utf8');
  return JSON.parse(plain) as Record<string, unknown>;
}
