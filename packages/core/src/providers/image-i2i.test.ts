import { describe, expect, it } from 'vitest';
import { CloudflareImageGen } from '#src/providers/index.ts';

describe('ưu tiên image-to-image cho ảnh AI', () => {
  it('có model i2i thì dùng khi có ảnh tham chiếu, không có thì fallback text-to-image', () => {
    const gen = new CloudflareImageGen({
      apiToken: 'token',
      model: '@cf/black-forest-labs/flux-1-schnell',
      i2iModel: '@cf/black-forest-labs/flux-2-dev',
    });
    expect(gen.modelFor(true)).toBe('@cf/black-forest-labs/flux-2-dev');
    expect(gen.modelFor(false)).toBe('@cf/black-forest-labs/flux-1-schnell');
    expect(gen.supportsReference()).toBe(true);
  });

  it('model chính là flux-2 thì tự hỗ trợ reference dù không cấu hình i2i', () => {
    const gen = new CloudflareImageGen({ apiToken: 'token', model: '@cf/black-forest-labs/flux-2-dev' });
    expect(gen.modelFor(true)).toBe('@cf/black-forest-labs/flux-2-dev');
    expect(gen.supportsReference()).toBe(true);
  });

  it('model text-to-image thuần thì không hỗ trợ reference', () => {
    const gen = new CloudflareImageGen({ apiToken: 'token', model: '@cf/black-forest-labs/flux-1-schnell' });
    expect(gen.supportsReference()).toBe(false);
    expect(gen.modelFor(true)).toBe('@cf/black-forest-labs/flux-1-schnell');
  });

  it('i2iModel không phải dòng flux-2 thì bỏ qua (fallback text-to-image), không gửi ảnh sai', () => {
    const gen = new CloudflareImageGen({
      apiToken: 'token',
      model: '@cf/black-forest-labs/flux-1-schnell',
      i2iModel: '@cf/stabilityai/stable-diffusion-xl-base-1.0',
    });
    expect(gen.supportsReference()).toBe(false);
    expect(gen.modelFor(true)).toBe('@cf/black-forest-labs/flux-1-schnell');
  });
});
