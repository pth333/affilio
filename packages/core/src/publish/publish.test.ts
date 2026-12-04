import { describe, expect, it } from 'vitest';
import { buildPublishDraft, createPublisher, videoUrlFor, type ChannelRow } from '#src/publish/index.ts';
import { validSpec } from '#src/test/fixtures.ts';

/** Kênh tối thiểu để test publisher — các trường khác không ảnh hưởng logic chọn adapter. */
function channelRow(overrides: Partial<ChannelRow>): ChannelRow {
  return {
    id: 'chn_1',
    workspaceId: 'ws_1',
    platform: 'tiktok',
    name: 'TikTok chính',
    account: '@shop',
    mode: 'stub',
    credentials: {},
    status: 'connected',
    lastUsedAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

describe('buildPublishDraft', () => {
  it('caption = hook + cta, hashtag lấy từ danh mục/tên sản phẩm, bỏ dấu', () => {
    const draft = buildPublishDraft(validSpec(), { productName: 'Bình giữ nhiệt 24h', category: 'Đồ gia dụng' });
    expect(draft.caption).toContain('Bạn có biết chiếc bình giữ nhiệt này');
    expect(draft.caption).toContain('Link mua mình để ở dưới video nhé');
    expect(draft.hashtags).toEqual(['#dogiadung', '#binhgiunhiet24h', '#review']);
  });

  it('không có danh mục thì chỉ còn hashtag sản phẩm + review, không lặp', () => {
    const draft = buildPublishDraft(validSpec(), { productName: 'review', category: null });
    expect(draft.hashtags).toEqual(['#review']);
  });
});

describe('createPublisher', () => {
  it('kênh stub chạy được và trả URL giả lập', async () => {
    const publisher = createPublisher(channelRow({ mode: 'stub' }));
    const result = await publisher.publish({
      platform: 'tiktok',
      channel: channelRow({ mode: 'stub' }),
      fileName: 'vid_1.mp4',
      bytes: Buffer.from('x'),
      caption: 'xin chào',
    });
    expect(result.externalId).toMatch(/^stub_/);
    expect(result.url).toContain('/tiktok/');
  });

  it('kênh oauth báo rõ chưa có adapter thật thay vì đăng sai', () => {
    expect(() => createPublisher(channelRow({ mode: 'oauth' }))).toThrow(/chưa hỗ trợ/);
  });
});

describe('videoUrlFor', () => {
  it('null khi chưa có tệp, còn lại là URL media của API', () => {
    expect(videoUrlFor(null)).toBeNull();
    expect(videoUrlFor('videos/ws_1/renders/vid_1/vv_1-final.mp4')).toBe('/api/media/videos/ws_1/renders/vid_1/vv_1-final.mp4');
  });
});
