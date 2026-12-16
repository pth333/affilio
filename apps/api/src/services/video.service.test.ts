import { aiImageSize, CloudflareImageGen, imageKey, primaryProductImage, type Db } from '@affilio/core';
import { expect, it, vi } from 'vitest';
import { listAssetMediaByCacheKeys } from '#src/repositories/asset.repository.ts';
import type * as videoRepository from '#src/repositories/video.repository.ts';
import { getVersionDetail } from '#src/services/video.service.ts';

vi.mock(import('@affilio/core'), async (importOriginal) => ({
  ...await importOriginal(),
  primaryProductImage: vi.fn(),
}));

vi.mock(import('#src/repositories/asset.repository.ts'), async (importOriginal) => ({
  ...await importOriginal(),
  listAssetMediaByCacheKeys: vi.fn(),
}));

vi.mock('#src/repositories/video.repository.ts', async (importOriginal) => ({
  ...await importOriginal<typeof videoRepository>(),
  findVideoWithProduct: async () => ({ video: { currentVersionId: 'version-1' } }),
  findVideoVersion: async () => ({
    id: 'version-1',
    spec: {
      product_id: 'product-1',
      scenes: [{ id: 's1', visual: { type: 'ai_image', prompt: 'A lamp' } }],
    },
  }),
  findVersionBundle: async () => ({ check: null }),
}));

it.each([true, false])('trả URL ảnh AI từ cache khi có ảnh tham chiếu = %s', async (hasReference) => {
  const imageProvider = new CloudflareImageGen({
    apiToken: 'test-token',
    model: '@cf/black-forest-labs/flux-1-schnell',
    i2iModel: '@cf/black-forest-labs/flux-2-dev',
  });
  const reference = { assetId: 'asset-1', storageKey: 'product.png', mime: 'image/png' };
  vi.mocked(primaryProductImage).mockResolvedValue(hasReference ? reference : null);

  const cacheKey = imageKey({
    ...aiImageSize(),
    model: imageProvider.modelFor(hasReference),
    prompt: 'A lamp',
    ...(hasReference ? { reference: reference.assetId } : {}),
  });
  const storageKey = 'scene.png';
  vi.mocked(listAssetMediaByCacheKeys).mockImplementation(async (_db, { cacheKeys }) =>
    cacheKeys.includes(cacheKey) ? [{ id: 'asset-2', storageKey, cacheKey }] : [],
  );

  const result = await getVersionDetail({} as Db, {
    workspaceId: 'workspace-1', videoId: 'video-1', versionId: 'version-1', imageProvider,
  });

  expect(result.sceneImages).toEqual({ s1: `/api/media/${storageKey}` });
});
