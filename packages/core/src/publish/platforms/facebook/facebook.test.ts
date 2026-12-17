import { describe, expect, it, vi } from 'vitest';
import {
  buildFacebookOAuthUrl,
  exchangeFacebookCode,
  listFacebookPages,
  signOAuthState,
  verifyOAuthState,
} from '#src/publish/platforms/facebook/oauth.ts';
import { fetchFacebookVideoPage, listFacebookPageVideos, toFacebookUrl } from '#src/publish/platforms/facebook/videos.ts';

const config = { appId: 'app_1', appSecret: 'secret_1', redirectUri: 'http://localhost:3100/cb', graphVersion: 'v27.0' };

describe('OAuth state', () => {
  it('ký rồi verify đúng workspace', () => {
    const state = signOAuthState({ workspaceId: 'ws_1', userId: 'u_1', issuedAt: Date.now() }, 'secret_1');
    expect(verifyOAuthState(state, 'secret_1')).toMatchObject({ workspaceId: 'ws_1', userId: 'u_1' });
  });

  it.each(['/channels', '/publishing'] as const)('giữ trang bắt đầu OAuth %s trong state đã ký', (returnTo) => {
    const state = signOAuthState({ workspaceId: 'ws_1', userId: 'u_1', issuedAt: Date.now(), returnTo }, 'secret_1');
    expect(verifyOAuthState(state, 'secret_1')?.returnTo).toBe(returnTo);
  });

  it('sai secret, bị sửa, hoặc quá 10 phút đều bị từ chối', () => {
    const state = signOAuthState({ workspaceId: 'ws_1', userId: 'u_1', issuedAt: Date.now() }, 'secret_1');
    expect(verifyOAuthState(state, 'secret_2')).toBeNull();
    expect(verifyOAuthState(`${state}x`, 'secret_1')).toBeNull();
    expect(verifyOAuthState(state, 'secret_1', Date.now() + 11 * 60 * 1000)).toBeNull();
  });
});

describe('Facebook OAuth API', () => {
  it('dựng URL dialog đúng app/redirect/state/scope', () => {
    const url = buildFacebookOAuthUrl({
      appId: 'app_1',
      redirectUri: 'http://localhost:3100/cb',
      state: 'state_1',
      scopes: ['pages_show_list', 'pages_manage_posts'],
    });
    expect(url).toContain('facebook.com/v27.0/dialog/oauth');
    expect(url).toContain('client_id=app_1');
    expect(url).toContain('state=state_1');
    expect(url).toContain('scope=pages_show_list%2Cpages_manage_posts');
  });

  it('đổi code lấy token rồi lấy Page + Page token', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ access_token: 'user-token', expires_in: 3600 }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'p_1', name: 'Page 1', access_token: 'page-token' }] }),
      }) as unknown as typeof fetch;

    const token = await exchangeFacebookCode({ ...config, fetchImpl }, 'code_1');
    expect(token.accessToken).toBe('user-token');

    const pages = await listFacebookPages({ ...config, fetchImpl }, token.accessToken);
    expect(pages).toEqual([{ id: 'p_1', name: 'Page 1', accessToken: 'page-token' }]);
  });

  it('Facebook trả lỗi thì ném message rõ ràng', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: { message: 'invalid code' } }) }) as unknown as typeof fetch;
    await expect(exchangeFacebookCode({ ...config, fetchImpl }, 'bad')).rejects.toThrow(/invalid code/);
  });
});
describe('video trên Page Facebook', () => {
  const channel = {
    id: 'chn_1',
    workspaceId: 'ws_1',
    platform: 'facebook' as const,
    name: 'Page 1',
    account: null,
    credentials: { pageId: 'p_1', accessToken: 'page-token' },
    status: 'connected' as const,
    archivedAt: null,
    category: null,
    series: null,
    tone: null,
    followers: null,
    lastUsedAt: null,
    createdAt: new Date(),
  };

  it('gọi Graph API đúng Page + map kết quả', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'v1', description: 'video 1', created_time: '2026-12-01T00:00:00+0000', permalink_url: 'https://fb.com/v1' }] }),
      };
    }) as unknown as typeof fetch;

    const videos = await listFacebookPageVideos(channel, { fetchImpl, limit: 10 });

    expect(videos).toEqual([
      { id: 'v1', description: 'video 1', createdAt: '2026-12-01T00:00:00+0000', url: 'https://fb.com/v1' },
    ]);
    expect(calls[0]?.url).toContain('/p_1/videos');
    expect(calls[0]?.url).toContain('limit=10');
    expect((calls[0]?.init?.headers as Record<string, string>).authorization).toBe('Bearer page-token');
  });

  it('thiếu credential thì báo lỗi rõ', async () => {
    await expect(listFacebookPageVideos({ ...channel, credentials: {} })).rejects.toThrow(/thiếu credential/);
  });

  it('gửi con trỏ đã chọn và chỉ trả con trỏ của các trang tồn tại', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      data: [],
      paging: {
        next: 'https://graph.facebook.com/p_1/videos?access_token=page-token',
        cursors: { before: 'start', after: 'next==' },
      },
    })));
    const page = await fetchFacebookVideoPage(channel, { fetchImpl, after: 'current==' });
    expect(new URL(String(fetchImpl.mock.calls[0]?.[0])).searchParams.get('after')).toBe('current==');
    expect(page).toEqual({ items: [], nextCursor: 'next==', previousCursor: null });
  });
});
describe('toFacebookUrl', () => {
  it('permalink tương đối của Graph thành URL facebook tuyệt đối', () => {
    expect(toFacebookUrl('/reel/1169050869393018/')).toBe('https://www.facebook.com/reel/1169050869393018/');
    expect(toFacebookUrl('https://www.facebook.com/reel/1/')).toBe('https://www.facebook.com/reel/1/');
    expect(toFacebookUrl('', 'v1')).toBe('https://www.facebook.com/v1');
    expect(toFacebookUrl('reel/2/')).toBe('https://www.facebook.com/reel/2/');
  });
});
