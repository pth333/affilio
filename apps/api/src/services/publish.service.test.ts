import { signOAuthState, type Db } from '@affilio/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectChannelSchema } from '#src/schemas.ts';
import { facebookOAuthCallback, facebookOAuthCancel, facebookOAuthStart } from '#src/services/publish.service.ts';

afterEach(() => vi.unstubAllGlobals());

it('chỉ chấp nhận kết nối kênh thủ công khi có access token', () => {
  const channel = { platform: 'facebook', name: 'Page mẫu', account: '123' };
  expect(connectChannelSchema.safeParse({ ...channel, account: '', accessToken: 'token' }).success).toBe(false);
  expect(connectChannelSchema.safeParse(channel).success).toBe(false);
  expect(connectChannelSchema.safeParse({ ...channel, accessToken: '  ' }).success).toBe(false);
  expect(connectChannelSchema.parse({ ...channel, accessToken: ' token ' }).accessToken).toBe('token');
});

describe('Facebook OAuth callback', () => {
  const config = {
    FB_APP_ID: 'test-app',
    FB_APP_SECRET: 'test-secret',
    FB_OAUTH_REDIRECT: 'https://affilio.example/api/channels/facebook/oauth/callback',
    FB_OAUTH_SCOPES: '',
    FB_GRAPH_VERSION: 'v27.0',
    CREDENTIALS_KEY: undefined,
    WEB_APP_URL: 'https://affilio.example',
  };

  it('xin quyền bình luận khi kết nối Facebook với scope mặc định', () => {
    const { url } = facebookOAuthStart(config, { workspaceId: 'workspace-1', userId: 'user-1' });
    expect(new URL(url).searchParams.get('scope')?.split(',')).toContain('pages_manage_engagement');
  });

  it.each(['/channels', '/publishing', undefined] as const)('quay về đúng trang khi returnTo là %s', async (returnTo) => {
    const settings = { ...config, WEB_APP_URL: 'https://affilio.example/publishing' };
    const session = { workspaceId: 'workspace-1', userId: 'user-1' };
    const { url } = facebookOAuthStart(settings, session, returnTo);
    const state = new URL(url).searchParams.get('state')!;
    const expected = config.WEB_APP_URL + (returnTo ?? '/channels');
    expect(facebookOAuthCancel(settings, state)).toBe(expected + '?facebook=error&reason=cancelled');

    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ access_token: 'test-user-token' }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'page-1', name: 'Page mẫu', access_token: 'test-page-token' }] })));
    const db = {
      insert: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      onConflictDoUpdate: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([{ id: 'channel-1' }]),
    };
    const result = await facebookOAuthCallback(db as unknown as Db, settings, { code: 'test-code', state });
    expect(result.redirectUrl).toBe(expected + '?facebook=connected&pages=1');
  });

  it('trả mã lỗi an toàn khi không lưu được Page, kể cả khi lỗi SQL có token', async () => {
    const state = signOAuthState({
      workspaceId: 'workspace-1', userId: 'user-1', issuedAt: Date.now(), returnTo: '/channels',
    }, config.FB_APP_SECRET);
    const pageToken = 'test-page-token';
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ access_token: 'test-user-token' }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'page-1', name: 'Page mẫu', access_token: pageToken }] })));
    const insert = vi.fn(() => {
      const cause = Object.assign(new Error('permission denied'), { code: '42501' });
      throw new Error(`Failed query with params: ${pageToken}`, { cause });
    });

    const result = await facebookOAuthCallback({ insert } as unknown as Db, config, { code: 'test-code', state });

    expect(insert).toHaveBeenCalledOnce();
    expect(result.redirectUrl).toBe('https://affilio.example/channels?facebook=error&reason=save_failed');
    expect(result.failure).toEqual({ reason: 'save_failed', databaseCode: '42501' });
    expect(JSON.stringify(result)).not.toContain(pageToken);
  });
});
