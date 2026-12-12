import { signOAuthState, type Db } from '@affilio/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { facebookOAuthCallback } from '#src/services/publish.service.ts';

afterEach(() => vi.unstubAllGlobals());

describe('Facebook OAuth callback', () => {
  it('trả mã lỗi an toàn khi không lưu được Page, kể cả khi lỗi SQL có token', async () => {
    const config = {
      FB_APP_ID: 'test-app',
      FB_APP_SECRET: 'test-secret',
      FB_OAUTH_REDIRECT: 'https://affilio.example/api/channels/facebook/oauth/callback',
      FB_GRAPH_VERSION: 'v23.0',
      CREDENTIALS_KEY: undefined,
      WEB_APP_URL: 'https://affilio.example',
    };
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
