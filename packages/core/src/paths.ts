import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Gốc monorepo (file này ở `packages/core/src` → lên 4 cấp). */
export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** Đường dẫn cấu hình tương đối luôn tính từ gốc repo, để api/worker/cli trỏ cùng một chỗ. */
export function resolveFromRepo(path: string): string {
  return isAbsolute(path) ? path : resolve(REPO_ROOT, path);
}
