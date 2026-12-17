import { afterEach, describe, expect, it, vi } from 'vitest';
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
    credentials: {},
    status: 'connected',
    archivedAt: null,
    category: null,
    series: null,
    tone: null,
    followers: null,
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
  it('chặn đăng qua kênh Facebook đã tắt dù kênh còn token', () => {
    const channel = channelRow({
      platform: 'facebook',
      status: 'disabled',
      credentials: { pageId: 'page_1', accessToken: 'tok_1' },
    });
    expect(() => createPublisher(channel)).toThrow('không còn khả dụng để đăng trực tiếp');
  });

  it.each(['tiktok', 'youtube', 'shopee'] as const)('báo rõ chưa hỗ trợ đăng trực tiếp lên %s', (platform) => {
    expect(() => createPublisher(channelRow({ platform }))).toThrow(
      `đăng trực tiếp lên ${platform} chưa hỗ trợ`,
    );
  });

  it('facebook thiếu pageId/accessToken thì báo thiếu credential', () => {
    expect(() => createPublisher(channelRow({ platform: 'facebook' }))).toThrow(
      /thiếu credential/,
    );
  });

  it('facebook có credential thì gọi Graph API và trả id/url bài đăng', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ id: '1234567890' }) };
    });

    const channel = channelRow({
      platform: 'facebook',
      account: null,
      credentials: { pageId: 'page_1', accessToken: 'tok_1' },
    });
    const result = await createPublisher(channel).publish({
      platform: 'facebook',
      channel,
      fileName: 'vid_1.mp4',
      bytes: Buffer.from('video-bytes'),
      caption: 'caption thử',
    });

    expect(result).toEqual({ externalId: '1234567890', url: 'https://www.facebook.com/1234567890' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('graph-video.facebook.com');
    expect(calls[0]?.url).toContain('/page_1/videos');
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer tok_1');
    const body = calls[0]?.init.body as FormData;
    expect(body.get('source')).toBeInstanceOf(File);
    expect(body.get('description')).toBe('caption thử');
    vi.unstubAllGlobals();
  });

  it('dùng token của Page để bình luận link vào đúng video Facebook', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'comment_1' }));
    vi.stubGlobal('fetch', fetchImpl);
    const publisher = createPublisher(channelRow({
      platform: 'facebook',
      credentials: { pageId: 'page_1', accessToken: 'tok_1', graphVersion: 'v26.0' },
    }));
    const link = 'https://shop.example/item?affiliate=test&id=123';
    const signal = new AbortController().signal;

    expect(publisher.comment).toBeDefined();
    await expect(publisher.comment?.({ externalId: 'video_1', message: link, signal })).resolves.toBe('comment_1');

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('https://graph.facebook.com/v26.0/video_1/comments');
    expect(init).toMatchObject({ method: 'POST', headers: { authorization: 'Bearer tok_1' }, signal });
    expect((init?.body as URLSearchParams).get('message')).toBe(link);
  });

  it('báo lỗi của Facebook khi Page không đăng được bình luận', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({ error: { message: 'Requires pages_manage_engagement' } }, { status: 403 }),
    ));
    const publisher = createPublisher(channelRow({
      platform: 'facebook',
      credentials: { pageId: 'page_1', accessToken: 'tok_1' },
    }));

    await expect(publisher.comment?.({ externalId: 'video_1', message: 'https://shop.example/item' }))
      .rejects.toThrow('Requires pages_manage_engagement');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
});

describe('videoUrlFor', () => {
  it('null khi chưa có tệp, còn lại là URL media của API', () => {
    expect(videoUrlFor(null)).toBeNull();
    expect(videoUrlFor('videos/ws_1/renders/vid_1/vv_1-final.mp4')).toBe('/api/media/videos/ws_1/renders/vid_1/vv_1-final.mp4');
  });
});
