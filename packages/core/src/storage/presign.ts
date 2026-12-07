import { createHash, createHmac } from 'node:crypto';

/**
 * Presigned URL cho S3-compatible (Cloudflare R2) — ký SigV4 ngay trong query string để
 * browser PUT/GET trực tiếp lên bucket, không đẩy bytes qua API.
 *
 * Chỉ dùng cho driver R2; driver local không có endpoint công khai nên trả null ở lớp storage.
 */

export interface PresignS3Options {
  /** Endpoint S3 dạng domain, KHÔNG kèm bucket (vd. https://<account>.r2.cloudflarestorage.com). */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Khóa object trong bucket, vd. `videos/ws_.../scenes/vid_.../abc.mp4`. */
  key: string;
  method: 'PUT' | 'GET';
  /** Thời hạn URL; mặc định 10 phút, tối đa 7 ngày theo giới hạn SigV4. */
  expiresInSec?: number;
  /** Mốc thời gian ký (test/ổn định); mặc định now. */
  now?: Date;
}

const ALGORITHM = 'AWS4-HMAC-SHA256';
const REGION = 'auto';
const SERVICE = 's3';

/** RFC3986 encode: mọi thứ trừ A-Z a-z 0-9 - _ . ~ đều phải encode. */
function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

/** `20261207T120000Z` và `20261207`. */
function timestamps(now: Date): { amzDate: string; dateStamp: string } {
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

/**
 * Trả URL presigned đầy đủ. Payload được ký `UNSIGNED-PAYLOAD` như chuẩn presigned URL của S3,
 * nên browser PUT được bất kỳ nội dung nào; API vẫn kiểm tra lại kích thước/định dạng ở bước confirm.
 */
export function presignS3Url(options: PresignS3Options): string {
  const endpoint = new URL(options.endpoint);
  const host = endpoint.host;
  const expiresInSec = Math.min(7 * 24 * 3600, Math.max(60, options.expiresInSec ?? 600));
  const { amzDate, dateStamp } = timestamps(options.now ?? new Date());
  const credentialScope = `${dateStamp}/${REGION}/${SERVICE}/aws4_request`;
  const canonicalUri = `/${[options.bucket, ...options.key.split('/')].map(encodeRfc3986).join('/')}`;

  const query: Array<[string, string]> = [
    ['X-Amz-Algorithm', ALGORITHM],
    ['X-Amz-Content-Sha256', 'UNSIGNED-PAYLOAD'],
    ['X-Amz-Credential', `${options.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresInSec)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  const canonicalQuery = query
    .map(([name, value]) => [encodeRfc3986(name), encodeRfc3986(value)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');

  const canonicalRequest = [
    options.method,
    canonicalUri,
    canonicalQuery,
    `host:${host}`,
    '',
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [ALGORITHM, amzDate, credentialScope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n');

  const signingKey = hmac(hmac(hmac(hmac(`AWS4${options.secretAccessKey}`, dateStamp), REGION), SERVICE), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return `${endpoint.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
