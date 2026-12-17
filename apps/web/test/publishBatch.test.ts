import { describe, expect, it, vi } from 'vitest';
import type { PublishQueueItem } from '~/types';
import { buildPublishTargets, enqueuePublishTargets } from '~/utils/publishBatch';

function video(id: string, videoUrl: string | null = `/api/media/${id}.mp4`): PublishQueueItem {
  return {
    videoId: id, versionId: `version-${id}`, productId: `product-${id}`, productName: `Video ${id}`,
    channelId: null, channelName: null, affiliateUrl: '', caption: `Caption ${id}`, hashtags: ['#review'],
    videoUrl, postedCount: 0, updatedAt: '2026-12-17T00:00:00Z',
  };
}

const channels = [{ id: 'page-1', name: 'Page 1' }, { id: 'page-2', name: 'Page 2' }];

describe('gửi video đã chọn vào hàng đợi đăng', () => {
  it('gửi mỗi video lên từng kênh đã chọn với caption riêng và bỏ qua video thiếu MP4', () => {
    const drafts = new Map([['version-a', { caption: 'Caption đã sửa', hashtags: 'sanpham #review' }]]);
    const targets = buildPublishTargets([video('a'), video('b'), video('missing', null)], channels, drafts, new Set());

    expect(targets.map(({ body }) => body)).toEqual([
      { videoId: 'a', channelId: 'page-1', caption: 'Caption đã sửa\n\n#sanpham #review' },
      { videoId: 'a', channelId: 'page-2', caption: 'Caption đã sửa\n\n#sanpham #review' },
      { videoId: 'b', channelId: 'page-1', caption: 'Caption b\n\n#review' },
      { videoId: 'b', channelId: 'page-2', caption: 'Caption b\n\n#review' },
    ]);
  });

  it('tiếp tục gửi sau lỗi và chỉ thử lại các cặp video–kênh chưa được nhận', async () => {
    const videos = [video('a'), video('b')];
    const drafts = new Map();
    const targets = buildPublishTargets(videos, channels, drafts, new Set());
    const enqueue = vi.fn().mockResolvedValue(undefined).mockRejectedValueOnce(new Error('Page 1 tạm thời không nhận được'));

    const { sent, failed } = await enqueuePublishTargets(targets, enqueue);

    expect(enqueue).toHaveBeenCalledTimes(4);
    expect(sent).toHaveLength(3);
    expect(failed).toEqual([{ target: targets[0], error: expect.any(Error) }]);
    expect(buildPublishTargets(videos, channels, drafts, new Set(sent.map(({ key }) => key)))).toEqual([targets[0]]);
  });
});
