import { describe, expect, it, vi } from 'vitest';
import {
  buildFacebookOAuthUrl,
  exchangeFacebookCode,
  listFacebookPages,
  signOAuthState,
  verifyOAuthState,
} from '#src/publish/index.ts';

const config = { appId: 'app_1', appSecret: 'secret_1', redirectUri: 'http://localhost:3100/cb', graphVersion: 'v23.0' };

describe('OAuth state', () => {
  it('ký rồi verify đúng workspace', () => {
    const state = signOAuthState({ workspaceId: 'ws_1', userId: 'u_1', issuedAt: Date.now() }, 'secret_1');
    expect(verifyOAuthState(state, 'secret_1')).toMatchObject({ workspaceId: 'ws_1', userId: 'u_1' });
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
    expect(url).toContain('facebook.com/v23.0/dialog/oauth');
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
