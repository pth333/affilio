import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '~': fileURLToPath(new URL('./apps/web/app', import.meta.url)),
      '#affilio-state': fileURLToPath(new URL('./packages/core/src/state.ts', import.meta.url)),
    },
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/{api,worker,cli}/src/**/*.test.ts', 'apps/web/test/**/*.test.ts'],
    environment: 'node',
    // Test tích hợp DB dùng schema riêng nên chạy tuần tự từng file cho chắc.
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
