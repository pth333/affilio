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

  it('upload qua nhiều chunk và lưu ID trước khi gọi finish', async () => {
    const videoId = '1234567890';
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ video_id: videoId, upload_session_id: 'session_1', start_offset: '0', end_offset: '5' }))
      .mockResolvedValueOnce(Response.json({ start_offset: '5', end_offset: '11' }))
      .mockResolvedValueOnce(Response.json({ start_offset: '11', end_offset: '11' }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    vi.stubGlobal('fetch', fetchImpl);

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
      beforeFinish: async (id) => {
        expect(id).toBe(videoId);
        expect(fetchImpl).toHaveBeenCalledTimes(3);
        return true;
      },
    });

    expect(result).toEqual({ externalId: '1234567890', url: 'https://www.facebook.com/1234567890' });
    const calls = fetchImpl.mock.calls;
    expect(calls[0]?.[0]).toBe('https://graph-video.facebook.com/v27.0/page_1/videos');
    expect(calls[0]?.[1]?.headers).toEqual({ authorization: 'Bearer tok_1' });
    const forms = calls.map(([, init]) => init?.body as FormData);
    expect(forms.map((form) => form.get('upload_phase'))).toEqual(['start', 'transfer', 'transfer', 'finish']);
    expect(forms[0]?.get('file_size')).toBe('11');
    expect(await (forms[1]?.get('video_file_chunk') as File).text()).toBe('video');
    expect(await (forms[2]?.get('video_file_chunk') as File).text()).toBe('-bytes');
    expect(forms[3]?.get('upload_session_id')).toBe('session_1');
    expect(forms[3]?.get('description')).toBe('caption thử');
  });

  it('bỏ qua finish nếu bản ghi đã giữ một ID Facebook khác', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      video_id: 'video_2', upload_session_id: 'session_2', skip_upload: true,
    }));
    vi.stubGlobal('fetch', fetchImpl);
    const channel = channelRow({ platform: 'facebook', credentials: { pageId: 'page_1', accessToken: 'tok_1' } });
    await expect(createPublisher(channel).publish({
      platform: 'facebook', channel, fileName: 'video.mp4', bytes: Buffer.from('x'), caption: '',
      beforeFinish: async () => false,
    })).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledOnce();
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
