import { fileURLToPath } from 'node:url';
import {
  awaitPublicationConfirmation, claimPublication, completePublication, createLogger, createPublisher,
  deferPublicationFinish, extendPageCooldown, getPageCooldown, failPublication, loadConfig, loadPublicationForWorker, type PublicationForWorker, resumePublicationFinish,
} from '@affilio/core';
import type * as Core from '@affilio/core';
import { MockActivityEnvironment } from '@temporalio/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createActivities } from '#src/activities.ts';
import type { WorkerDeps } from '#src/types.ts';

vi.mock('@affilio/core', async (importOriginal) => {
  const core = await importOriginal<typeof Core>();
  return {
    ...core,
    createPublisher: vi.fn(core.createPublisher),
    awaitPublicationConfirmation: vi.fn(),
    claimPublication: vi.fn(),
    completePublication: vi.fn(),
    deferPublicationFinish: vi.fn(),
    getPageCooldown: vi.fn(async () => 0),
    extendPageCooldown: vi.fn(),
    failPublication: vi.fn(),
    loadPublicationForWorker: vi.fn(),
    resumePublicationFinish: vi.fn(),
  };
});

const input = { workspaceId: 'ws_1', publicationId: 'pub_1' };

function setup(status: PublicationForWorker['publication']['status'] = 'queued') {
  const loaded: PublicationForWorker = {
    publication: {
      id: input.publicationId, workspaceId: input.workspaceId, videoId: 'vid_1', videoVersionId: 'vv_1', channelId: 'chn_1',
      platform: 'facebook', status, externalId: null, uploadSessionId: null, finishRetryPending: false,
      aiLabelOn: false, caption: null, account: 'page_1',
      createdAt: new Date(), postedAt: null, error: null, url: null,
    },
    channel: {
      id: 'chn_1', workspaceId: input.workspaceId, name: 'Page', platform: 'facebook', status: 'connected', archivedAt: null,
      credentials: { pageId: 'page_1', accessToken: 'test-token' }, account: 'page_1', category: null, series: null, tone: null,
      followers: null, lastUsedAt: null, createdAt: new Date(),
    },
    videoStorageKey: 'video.mp4',
    affiliateUrl: null,
  };
  const materialize = vi.fn().mockResolvedValue(fileURLToPath(import.meta.url));
  const activity = createActivities({
    db: {} as WorkerDeps['db'],
    config: loadConfig({ DATABASE_URL: 'postgres://localhost/test' }),
    providers: {} as WorkerDeps['providers'],
    storage: { materialize } as unknown as WorkerDeps['storage'],
    logger: createLogger({ name: 'publish-test', level: 'silent' }),
  }).publishVideo;
  vi.mocked(loadPublicationForWorker).mockResolvedValue(loaded);
  vi.mocked(claimPublication).mockImplementation(async (_db, _id, externalId, uploadSessionId) => {
    loaded.publication.externalId = externalId;
    loaded.publication.uploadSessionId = uploadSessionId;
    loaded.publication.status = 'uploading';
    return loaded.publication;
  });
  vi.mocked(deferPublicationFinish).mockImplementation(async () => {
    loaded.publication.finishRetryPending = true;
  });
  vi.mocked(resumePublicationFinish).mockImplementation(async () => {
    loaded.publication.finishRetryPending = false;
    return loaded.publication;
  });
  vi.mocked(awaitPublicationConfirmation).mockImplementation(async () => {
    loaded.publication.status = 'needs_confirmation';
  });
  vi.mocked(completePublication).mockResolvedValue(loaded.publication);
  return { loaded, materialize, run: () => new MockActivityEnvironment().run(activity, input) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('adapter chỉ hỗ trợ đăng video', () => {
  it('lưu ID dù không có phiên upload và bỏ qua bình luận', async () => {
    const { run, loaded } = setup();
    loaded.affiliateUrl = 'https://shop.example/item';
    vi.mocked(createPublisher).mockReturnValueOnce({
      async publish({ beforeFinish }) {
        if (!await beforeFinish('clip_1')) return null;
        return { externalId: 'clip_1', url: 'https://example.org/clip_1' };
      },
    });
    await expect(run()).resolves.toEqual({ kind: 'published' });
    expect(loaded.publication.externalId).toBe('clip_1');
    expect(loaded.publication.uploadSessionId).toBeNull();
    expect(completePublication).toHaveBeenCalledOnce();
  });

  it('chờ đối chiếu nếu đã có ID và adapter không thể kiểm tra trạng thái', async () => {
    const { run, loaded } = setup('uploading');
    loaded.publication.externalId = 'clip_1';
    const publish = vi.fn();
    vi.mocked(createPublisher).mockReturnValueOnce({ publish });
    await expect(run()).resolves.toEqual({ kind: 'pending' });
    expect(awaitPublicationConfirmation).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('xử lý giới hạn Graph API khi đăng Facebook', () => {
  it('lượt đăng mới chờ cooldown của Page trước khi đọc file hoặc gọi Graph API', async () => {
    const { run, materialize } = setup();
    vi.mocked(getPageCooldown).mockResolvedValueOnce(90_000);
    const fetchImpl = vi.fn();
    vi.stubGlobal('fetch', fetchImpl);
    await expect(run()).resolves.toEqual({ kind: 'page_cooldown', retryAfterMs: 90_000 });
    expect(getPageCooldown).toHaveBeenCalledWith(expect.anything(), 'page_1');
    expect(materialize).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('dùng mục pages theo khóa business nếu header không có ID Page', async () => {
    const { run, loaded } = setup();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ error: { code: 80001 } }, {
      status: 400,
      headers: { 'X-Business-Use-Case-Usage': JSON.stringify({
        business_1: [{ type: 'pages', estimated_time_to_regain_access: 3 }, { type: 'ads_management', estimated_time_to_regain_access: 90 }],
      }) },
    }));
    vi.stubGlobal('fetch', fetchImpl);

    await expect(run()).resolves.toEqual({ kind: 'page_cooldown', retryAfterMs: 180_000 });
    expect(extendPageCooldown).toHaveBeenCalledWith(expect.anything(), 'page_1', 180_000);
    expect(loaded.publication.status).toBe('queued');
    expect(claimPublication).not.toHaveBeenCalled();
  });

  it('sau mã 80001 ở finish, chờ đủ số phút từ header rồi dùng lại đúng phiên upload', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = new Date('2026-12-17T12:00:00Z');
    vi.setSystemTime(now);
    const { run, loaded, materialize } = setup();
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ video_id: '1234567890', upload_session_id: 'session_1', skip_upload: true }))
      .mockResolvedValueOnce(Response.json({ error: { code: 80001, message: 'Page throttled' } }, {
        status: 400,
        headers: { 'X-Business-Use-Case-Usage': JSON.stringify({
          page_1: [{ type: 'pages', estimated_time_to_regain_access: 19 }, { type: 'ads_insights', estimated_time_to_regain_access: 90 }],
          page_2: [{ type: 'pages', estimated_time_to_regain_access: 60 }],
        }) },
      }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    vi.stubGlobal('fetch', fetchImpl);

    const delay = 19 * 60_000;
    await expect(run()).resolves.toEqual({ kind: 'page_cooldown', retryAfterMs: delay });
    expect(loaded.publication.finishRetryPending).toBe(true);
    vi.mocked(getPageCooldown).mockResolvedValueOnce(1000);
    vi.setSystemTime(now.getTime() + delay - 1000);
    await expect(run()).resolves.toEqual({ kind: 'page_cooldown', retryAfterMs: 1000 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    vi.setSystemTime(now.getTime() + delay);
    await expect(run()).resolves.toEqual({ kind: 'published' });
    expect(materialize).toHaveBeenCalledOnce();
    const forms = fetchImpl.mock.calls.map(([, init]) => init?.body as FormData);
    expect(forms.map((form) => form.get('upload_phase'))).toEqual(['start', 'finish', 'finish']);
    expect(forms[2]?.get('upload_session_id')).toBe('session_1');
  });

  it('dùng Retry-After khi kiểm tra video bị giới hạn và chỉ gửi GET', async () => {
    const { run, loaded } = setup('needs_confirmation');
    loaded.publication.externalId = '1234567890';
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ error: { code: 80001 } }, {
      status: 429, headers: { 'X-Business-Use-Case-Usage': '{invalid', 'Retry-After': '45' },
    }));
    vi.stubGlobal('fetch', fetchImpl);

    await expect(run()).resolves.toEqual({ kind: 'page_cooldown', retryAfterMs: 45_000 });
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBeUndefined();
    expect(deferPublicationFinish).not.toHaveBeenCalled();
    expect(claimPublication).not.toHaveBeenCalled();
  });

  it('giữ cơ chế xác minh khi finish trả 429 mà Meta không xác nhận mã từ chối 80001', async () => {
    const { run } = setup();
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ video_id: '1234567890', upload_session_id: 'session_1', skip_upload: true }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ id: '1234567890', published: true, status: { video_status: 'ready' } }));
    vi.stubGlobal('fetch', fetchImpl);

    await expect(run()).resolves.toEqual({ kind: 'page_cooldown', retryAfterMs: 30_000 });
    await expect(run()).resolves.toEqual({ kind: 'published' });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['POST', 'POST', 'GET']);
    expect(deferPublicationFinish).not.toHaveBeenCalled();
  });
});

describe('xử lý timeout khi đăng video Facebook', () => {
  it('gọi finish một lần, rồi xác minh đúng ID đã lưu và ghi nhận video đã đăng', async () => {
    const { loaded, materialize, run } = setup();
    const videoId = '1234567890';
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ video_id: videoId, upload_session_id: 'session_1', skip_upload: true }))
      .mockImplementationOnce(async (_url, init) => {
        expect((init?.body as FormData).get('upload_phase')).toBe('finish');
        expect(loaded.publication.externalId).toBe(videoId);
        throw new DOMException('Request timed out', 'TimeoutError');
      })
      .mockResolvedValueOnce(Response.json({ id: 'wrong-id', published: true, status: { video_status: 'ready' } }))
      .mockResolvedValueOnce(Response.json({ id: videoId, published: false, status: { video_status: 'ready' } }))
      .mockResolvedValueOnce(Response.json({ id: videoId, published: true, status: { video_status: 'ready' }, permalink_url: '/videos/1234567890/' }));
    vi.stubGlobal('fetch', fetchImpl);

    await expect(run()).resolves.toEqual({ kind: 'pending' });
    expect(loaded.publication.status).toBe('needs_confirmation');
    await expect(run()).resolves.toEqual({ kind: 'pending' });
    await expect(run()).resolves.toEqual({ kind: 'pending' });
    expect(completePublication).not.toHaveBeenCalled();
    await expect(run()).resolves.toEqual({ kind: 'published' });

    expect(failPublication).not.toHaveBeenCalled();
    expect(claimPublication).toHaveBeenCalledOnce();
    expect(materialize).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['POST', 'POST', 'GET', 'GET', 'GET']);
    expect(fetchImpl.mock.calls[2]?.[0]).toContain(`graph.facebook.com/v27.0/${videoId}?`);
    expect(completePublication).toHaveBeenCalledWith(expect.anything(), {
      publicationId: input.publicationId, externalId: videoId, url: 'https://www.facebook.com/videos/1234567890/',
    });
  });

  it('lượt đăng cũ đang upload mà mất ID thì chờ xác nhận, không gửi upload mới', async () => {
    const { run, materialize } = setup('uploading');
    const fetchImpl = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchImpl);

    await expect(run()).resolves.toMatchObject({ kind: 'skipped' });
    expect(awaitPublicationConfirmation).toHaveBeenCalledWith(expect.anything(), input.publicationId);
    expect(materialize).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('ghi nhận lại đúng ID khi finish thành công nhưng lỗi ghi DB', async () => {
    const { run, loaded } = setup();
    const videoId = '1234567890';
    vi.mocked(completePublication).mockRejectedValueOnce(new Error('Mất kết nối DB'));
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ video_id: videoId, upload_session_id: 'session_1', skip_upload: true }))
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(Response.json({ id: videoId, status: { publishing_phase: { publish_status: 'published' } } }));
    vi.stubGlobal('fetch', fetchImpl);

    await expect(run()).resolves.toEqual({ kind: 'pending' });
    expect(loaded.publication.externalId).toBe(videoId);
    await expect(run()).resolves.toEqual({ kind: 'published' });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['POST', 'POST', 'GET']);
  });

  it('đánh dấu thất bại khi Meta từ chối finish vì token hết hạn', async () => {
    const { run } = setup();
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ video_id: '1234567890', upload_session_id: 'session_1', skip_upload: true }))
      .mockResolvedValueOnce(Response.json({ error: { code: 190, message: 'Token expired' } }, { status: 400 }));
    vi.stubGlobal('fetch', fetchImpl);

    await expect(run()).resolves.toMatchObject({ kind: 'skipped' });
    expect(failPublication).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ rejectedExternalId: '1234567890' }));
    expect(awaitPublicationConfirmation).not.toHaveBeenCalled();
    expect(completePublication).not.toHaveBeenCalled();
  });
});
