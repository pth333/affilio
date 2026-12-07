import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, type Dirent } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { AwsClient } from 'aws4fetch';
import type { AppConfig } from '#src/config/index.ts';
import { presignS3Url } from '#src/storage/presign.ts';

/**
 * Storage cục bộ: mọi tệp nằm dưới `STORAGE_DIR`, DB chỉ lưu `storage_key` tương đối
 * (xem bảng `asset`). Muốn thêm driver khác (S3/R2) thì mở rộng `STORAGE_DRIVER` rồi
 * rẽ nhánh trong `createStorage()`.
 */

/** Kết quả ghi một tệp: đủ dữ liệu để tạo dòng `asset` (sha256 dùng để dedupe theo workspace). */
export interface StoredObject {
  /** Khóa tương đối, đã chuẩn hoá. */
  key: string;
  /** Đường dẫn tuyệt đối — cho ffmpeg hoặc tiến trình khác đọc trực tiếp. */
  path: string;
  size: number;
  sha256: string;
}

/** URL PUT tạm thời để client đẩy thẳng tệp lên storage (không qua API). */
export interface PresignedUpload {
  url: string;
  /** Header client phải gửi kèm (hiện chỉ có content-type để R2 lưu đúng mime). */
  headers: Record<string, string>;
  expiresInSec: number;
}

export interface Storage {
  /** Thư mục gốc tuyệt đối. */
  readonly root: string;
  /** Đường dẫn tuyệt đối của một khóa. */
  path(key: string): string;
  /** Ghi đè nội dung; tự tạo thư mục cha. */
  put(key: string, data: Buffer | Uint8Array | string): Promise<StoredObject>;
  /** Đưa một tệp đã có trên đĩa (vd. ffmpeg xuất ra) vào storage. */
  putFile(key: string, sourcePath: string): Promise<StoredObject>;
  /** Đọc toàn bộ nội dung; null nếu chưa có. */
  get(key: string): Promise<Buffer | null>;
  /** Bảo đảm tệp có sẵn trên đĩa (tải từ R2 về cache nếu cần) và trả đường dẫn tuyệt đối. */
  materialize(key: string): Promise<string>;
  exists(key: string): Promise<boolean>;
  /** Xoá; trả false nếu không có tệp. */
  remove(key: string): Promise<boolean>;
  /** Các khóa dưới `prefix` (mặc định cả storage), sắp xếp tăng dần. */
  list(prefix?: string): Promise<string[]>;
  /** URL PUT trực tiếp cho client (chỉ driver R2); null khi driver không hỗ trợ (local). */
  presignPut(key: string, options?: { expiresInSec?: number; contentType?: string }): Promise<PresignedUpload | null>;
  /** Kích thước tệp đã có; null nếu chưa có. */
  head(key: string): Promise<{ size: number } | null>;
}

/** Ký tự cho phép trong khóa: chữ, số, `_`, `-`, `.`, `/`. */
const KEY_PATTERN = /^[\w.-]+(?:\/[\w.-]+)*$/;

/**
 * Chuẩn hoá khóa tương đối trước khi ghép vào đường dẫn đĩa: bỏ `/` đầu cuối, đổi `\` thành `/`,
 * chặn `.`/`..` và đường dẫn tuyệt đối để không ghi ra ngoài `STORAGE_DIR`.
 */
export function normalizeStorageKey(key: string): string {
  const normalized = key.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!normalized) throw new Error('khóa storage rỗng');
  if (normalized.split('/').some((part) => part === '.' || part === '..')) {
    throw new Error(`khóa storage không hợp lệ: ${key}`);
  }
  if (!KEY_PATTERN.test(normalized)) throw new Error(`khóa storage không hợp lệ: ${key}`);
  return normalized;
}

function isNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT';
}

/** sha256 theo luồng để không phải nạp cả tệp render vào RAM. */
async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
}

async function describe(key: string, filePath: string): Promise<StoredObject> {
  const [info, sha256] = await Promise.all([stat(filePath), sha256File(filePath)]);
  return { key, path: filePath, size: info.size, sha256 };
}

/** Ghi ra tệp tạm cùng thư mục rồi đổi tên — không bao giờ để lại tệp dở dang. */
async function writeAtomic(target: string, write: (tmpPath: string) => Promise<void>): Promise<void> {
  const tmpPath = `${target}.${randomUUID()}.tmp`;
  try {
    await mkdir(dirname(target), { recursive: true });
    await write(tmpPath);
    await rename(tmpPath, target);
  } catch (err) {
    await rm(tmpPath, { force: true });
    throw err;
  }
}

/** Duyệt đệ quy, trả về khóa dạng `a/b/c.mp4`. */
async function collectKeys(dir: string, prefix = ''): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (isNotFound(err)) return [];
    throw err;
  }
  const keys: string[] = [];
  for (const entry of entries) {
    const key = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) keys.push(...(await collectKeys(join(dir, entry.name), key)));
    else if (entry.isFile()) keys.push(key);
  }
  return keys;
}

export function createLocalStorage(dir: string): Storage {
  const root = resolve(dir);

  const targetOf = (key: string): { key: string; target: string } => {
    const normalized = normalizeStorageKey(key);
    return { key: normalized, target: join(root, ...normalized.split('/')) };
  };

  const existsAt = async (target: string): Promise<boolean> => {
    try {
      await stat(target);
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  };

  return {
    root,

    path(key) {
      return targetOf(key).target;
    },

    async put(key, data) {
      const { key: normalized, target } = targetOf(key);
      await writeAtomic(target, (tmpPath) => writeFile(tmpPath, data));
      return describe(normalized, target);
    },

    async putFile(key, sourcePath) {
      const { key: normalized, target } = targetOf(key);
      await writeAtomic(target, (tmpPath) => copyFile(sourcePath, tmpPath));
      return describe(normalized, target);
    },

    async get(key) {
      try {
        return await readFile(targetOf(key).target);
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },

    async materialize(key) {
      const { key: normalized, target } = targetOf(key);
      if (!(await existsAt(target))) throw new StorageObjectNotFoundError(normalized);
      return target;
    },

    async exists(key) {
      return existsAt(targetOf(key).target);
    },

    async presignPut() {
      // Local không có URL công khai: client dùng đường relay base64 như cũ.
      return null;
    },

    async head(key) {
      const { target } = targetOf(key);
      try {
        const info = await stat(target);
        return { size: info.size };
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },

    async remove(key) {
      const { target } = targetOf(key);
      if (!(await existsAt(target))) return false;
      await rm(target);
      return true;
    },

    async list(prefix) {
      const wanted = prefix ? normalizeStorageKey(prefix) : '';
      const keys = await collectKeys(root);
      return keys.filter((key) => (wanted ? key === wanted || key.startsWith(`${wanted}/`) : true)).sort();
    },
  };
}

/** Gốc monorepo (packages/core/src/storage → ../../../..) để mọi tiến trình dùng chung một STORAGE_DIR. */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * Tệp không còn trong storage (đổi driver, đổi bucket, xoá tay…). Khác với lỗi mạng/quyền:
 * tầng trên có thể tự sửa (vd. sinh lại ảnh AI) thay vì để cả lần render chết.
 */
export class StorageObjectNotFoundError extends Error {
  constructor(readonly key: string) {
    super(`không tìm thấy tệp trong storage: ${key}`);
    this.name = 'StorageObjectNotFoundError';
  }
}

/** Lỗi ném ra là "tệp đã mất" chứ không phải storage hỏng. */
export function isStorageObjectMissing(err: unknown): err is StorageObjectNotFoundError {
  return err instanceof StorageObjectNotFoundError;
}

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
};

function contentTypeForKey(key: string): string {
  return CONTENT_TYPE_BY_EXT[key.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

function sha256Buffer(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function decodeXml(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'");
}

export interface R2StorageOptions {
  endpoint: string | undefined;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  cacheDir: string;
}

/**
 * Cloudflare R2 (S3-compatible) là nơi lưu chính; giữ một cache local để ffmpeg/tiến trình khác
 * đọc trực tiếp. Ghi xong lên R2 mới ghi cache; đọc cache trước, thiếu thì tải từ R2.
 */
export function createR2Storage(options: R2StorageOptions): Storage {
  const root = resolve(options.cacheDir);
  const endpoint = options.endpoint;
  if (!endpoint) throw new Error('R2 endpoint chưa cấu hình');
  // Endpoint S3 là domain, code tự thêm `/${bucket}`. Dán kèm bucket vào đây sẽ ra URL lặp bucket
  // và mọi GET/PUT đều 404 — báo lỗi rõ ngay lúc khởi động thay vì "không tìm thấy tệp trên R2".
  const endpointHost = endpoint.replace(/\/+$/, '');
  if (endpointHost.endsWith(`/${options.bucket}`)) {
    throw new Error(`R2_ENDPOINT không được chứa bucket: bỏ "/${options.bucket}" khỏi ${endpoint}`);
  }
  const bucketBase = `${endpointHost}/${encodeURIComponent(options.bucket)}`;
  const client = new AwsClient({
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    service: 's3',
    region: 'auto',
  });

  const targetOf = (key: string): { key: string; target: string } => {
    const normalized = normalizeStorageKey(key);
    return { key: normalized, target: join(root, ...normalized.split('/')) };
  };

  const objectUrl = (key: string): string => `${bucketBase}/${key.split('/').map(encodeURIComponent).join('/')}`;

  const readCache = async (target: string): Promise<Buffer | null> => {
    try {
      return await readFile(target);
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  };

  const writeCache = async (target: string, bytes: Buffer): Promise<void> => {
    await writeAtomic(target, (tmpPath) => writeFile(tmpPath, bytes));
  };

  const getObject = async (key: string): Promise<Buffer | null> => {
    const { key: normalized, target } = targetOf(key);
    const cached = await readCache(target);
    if (cached) return cached;

    const res = await client.fetch(objectUrl(normalized), { method: 'GET' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`R2 GET ${normalized} lỗi ${res.status}: ${await res.text()}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    await writeCache(target, bytes);
    return bytes;
  };

  const putObject = async (key: string, data: Buffer | Uint8Array | string): Promise<StoredObject> => {
    const { key: normalized, target } = targetOf(key);
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const res = await client.fetch(objectUrl(normalized), {
      method: 'PUT',
      body: new Uint8Array(bytes),
      headers: { 'content-type': contentTypeForKey(normalized) },
    });
    if (!res.ok) throw new Error(`R2 PUT ${normalized} lỗi ${res.status}: ${await res.text()}`);
    await writeCache(target, bytes);
    return { key: normalized, path: target, size: bytes.byteLength, sha256: sha256Buffer(bytes) };
  };

  return {
    root,

    path(key) {
      return targetOf(key).target;
    },

    put: putObject,

    async putFile(key, sourcePath) {
      return putObject(key, await readFile(sourcePath));
    },

    get: getObject,

    async materialize(key) {
      const data = await getObject(key);
      if (!data) throw new StorageObjectNotFoundError(normalizeStorageKey(key));
      return targetOf(key).target;
    },

    async exists(key) {
      const { key: normalized } = targetOf(key);
      const res = await client.fetch(objectUrl(normalized), { method: 'HEAD' });
      if (res.status === 404) return false;
      if (!res.ok) throw new Error(`R2 HEAD ${normalized} lỗi ${res.status}`);
      return true;
    },

    async presignPut(key, opts = {}) {
      const { key: normalized } = targetOf(key);
      const expiresInSec = opts.expiresInSec ?? 600;
      return {
        url: presignS3Url({
          endpoint: endpointHost,
          bucket: options.bucket,
          accessKeyId: options.accessKeyId,
          secretAccessKey: options.secretAccessKey,
          key: normalized,
          method: 'PUT',
          expiresInSec,
        }),
        headers: {
          ...(opts.contentType ? { 'content-type': opts.contentType } : {}),
        },
        expiresInSec,
      };
    },

    async head(key) {
      const { key: normalized } = targetOf(key);
      const res = await client.fetch(objectUrl(normalized), { method: 'HEAD' });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`R2 HEAD ${normalized} lỗi ${res.status}`);
      const length = Number.parseInt(res.headers.get('content-length') ?? '', 10);
      return { size: Number.isFinite(length) ? length : 0 };
    },

    async remove(key) {
      const { key: normalized, target } = targetOf(key);
      const res = await client.fetch(objectUrl(normalized), { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw new Error(`R2 DELETE ${normalized} lỗi ${res.status}`);
      const existed = Boolean(await readCache(target));
      await rm(target, { force: true });
      return existed || res.ok;
    },

    async list(prefix) {
      const wanted = prefix ? normalizeStorageKey(prefix) : '';
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const params = new URLSearchParams({ 'list-type': '2' });
        if (wanted) params.set('prefix', wanted);
        if (token) params.set('continuation-token', token);
        const res = await client.fetch(`${bucketBase}?${params.toString()}`, { method: 'GET' });
        if (!res.ok) throw new Error(`R2 LIST lỗi ${res.status}: ${await res.text()}`);
        const xml = await res.text();
        for (const match of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
          const key = decodeXml(match[1] ?? '');
          if (key) keys.push(key);
        }
        const next = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1];
        token = next ? decodeXml(next) : undefined;
      } while (token);
      return keys
        .filter((key) => (wanted ? key === wanted || key.startsWith(`${wanted}/`) : true))
        .sort();
    },
  };
}

export function createStorage(config: AppConfig): Storage {
  switch (config.STORAGE_DRIVER) {
    case 'local':
      return createLocalStorageFromConfig(config);
    case 'r2':
      return createR2StorageFromConfig(config);
    default:
      throw new Error(`storage driver chưa hỗ trợ: ${String(config.STORAGE_DRIVER)}`);
  }
}

/**
 * Storage local theo cấu hình, bất kể `STORAGE_DRIVER` đang bật — dùng khi cần đọc tệp cũ
 * (vd. `pnpm cli storage:push` chuyển dữ liệu sang R2).
 */
export function createLocalStorageFromConfig(config: AppConfig): Storage {
  // `STORAGE_DIR` tương đối phải tính từ gốc repo, không phải cwd: api chạy ở apps/api còn worker ở
  // apps/worker, nếu tính theo cwd thì ảnh worker ghi ra API không đọc được.
  return createLocalStorage(isAbsolute(config.STORAGE_DIR) ? config.STORAGE_DIR : resolve(REPO_ROOT, config.STORAGE_DIR));
}

/** Storage R2 theo cấu hình; ném lỗi nếu thiếu credential/bucket. */
export function createR2StorageFromConfig(config: AppConfig): Storage {
  return createR2Storage(createR2StorageOptions(config));
}

/** Tham số R2 đã chuẩn hoá — dùng lại cho CORS hoặc presign ngoài lớp Storage. */
export function createR2StorageOptions(config: AppConfig): R2StorageOptions {
  if (!config.R2_ACCESS_KEY_ID || !config.R2_SECRET_ACCESS_KEY || !config.R2_BUCKET) {
    throw new Error('thiếu cấu hình R2 (R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET)');
  }
  return {
    endpoint: config.R2_ENDPOINT,
    bucket: config.R2_BUCKET,
    accessKeyId: config.R2_ACCESS_KEY_ID,
    secretAccessKey: config.R2_SECRET_ACCESS_KEY,
    cacheDir: isAbsolute(config.R2_CACHE_DIR) ? config.R2_CACHE_DIR : resolve(REPO_ROOT, config.R2_CACHE_DIR),
  };
}

function encodeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

/**
 * Đặt CORS cho bucket R2 — cần cho presigned PUT từ browser (origin của web phải được phép).
 * Gọi một lần bằng `pnpm cli storage:cors --origins http://localhost:3001`.
 */
export async function putR2BucketCors(
  options: R2StorageOptions,
  cors: { origins: readonly string[]; methods?: readonly string[]; maxAgeSeconds?: number },
): Promise<void> {
  const endpointHost = options.endpoint?.replace(/\/+$/, '');
  if (!endpointHost) throw new Error('R2 endpoint chưa cấu hình');
  if (cors.origins.length === 0) throw new Error('cần ít nhất một origin');
  const methods = cors.methods ?? ['PUT', 'GET', 'HEAD'];
  const maxAgeSeconds = cors.maxAgeSeconds ?? 3600;
  const client = new AwsClient({
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    service: 's3',
    region: 'auto',
  });
  const rules = cors.origins
    .map(
      (origin) =>
        `<CORSRule>${[
          `<AllowedOrigin>${encodeXml(origin)}</AllowedOrigin>`,
          ...methods.map((method) => `<AllowedMethod>${method}</AllowedMethod>`),
          '<AllowedHeader>*</AllowedHeader>',
          '<ExposeHeader>ETag</ExposeHeader>',
          `<MaxAgeSeconds>${maxAgeSeconds}</MaxAgeSeconds>`,
        ].join('')}</CORSRule>`,
    )
    .join('');
  const body = `<CORSConfiguration>${rules}</CORSConfiguration>`;
  const res = await client.fetch(`${endpointHost}/${encodeURIComponent(options.bucket)}?cors`, {
    method: 'PUT',
    headers: { 'content-type': 'application/xml' },
    body,
  });
  if (!res.ok) throw new Error(`R2 CORS lỗi ${res.status}: ${await res.text()}`);
}
