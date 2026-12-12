import { createHmac, timingSafeEqual } from 'node:crypto';
import { FB_GRAPH_VERSION } from '#src/publish/facebook.ts';

/**
 * Luồng OAuth Facebook: dựng URL đăng nhập, ký/kiểm `state`, đổi code lấy token,
 * lấy danh sách Page + Page access token. Không đụng DB — tầng service lưu kênh.
 */

export const FB_OAUTH_DIALOG = `https://www.facebook.com/${FB_GRAPH_VERSION}/dialog/oauth`;
export const FB_DEFAULT_SCOPES = ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement'] as const;
export const FACEBOOK_OAUTH_RETURN_PATHS = ['/channels', '/publishing'] as const;
export type FacebookOAuthReturnPath = (typeof FACEBOOK_OAUTH_RETURN_PATHS)[number];
const STATE_TTL_MS = 10 * 60 * 1000;

export interface FacebookOAuthConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
  graphVersion?: string;
  /** Bơm fetch để test; mặc định dùng fetch toàn cục. */
  fetchImpl?: typeof fetch;
}

export interface OAuthStatePayload {
  workspaceId: string;
  userId: string;
  issuedAt: number;
  returnTo?: FacebookOAuthReturnPath;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/** Ký state bằng app secret để callback không bị gọi với workspace khác. */
export function signOAuthState(payload: OAuthStatePayload, secret: string): string {
  const body = base64url(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifyOAuthState(state: string, secret: string, now = Date.now()): OAuthStatePayload | null {
  const [body, signature] = state.split('.');
  if (!body || !signature) return null;
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<OAuthStatePayload>;
    if (!payload.workspaceId || !payload.userId || typeof payload.issuedAt !== 'number') return null;
    if (now - payload.issuedAt > STATE_TTL_MS) return null;
    if (payload.returnTo !== undefined && !FACEBOOK_OAUTH_RETURN_PATHS.includes(payload.returnTo)) return null;
    return {
      workspaceId: payload.workspaceId,
      userId: payload.userId,
      issuedAt: payload.issuedAt,
      ...(payload.returnTo ? { returnTo: payload.returnTo } : {}),
    };
  } catch {
    return null;
  }
}

export function buildFacebookOAuthUrl(config: {
  appId: string;
  redirectUri: string;
  state: string;
  scopes?: readonly string[];
  graphVersion?: string;
}): string {
  const version = config.graphVersion ?? FB_GRAPH_VERSION;
  const params = new URLSearchParams({
    client_id: config.appId,
    redirect_uri: config.redirectUri,
    state: config.state,
    response_type: 'code',
    scope: (config.scopes ?? FB_DEFAULT_SCOPES).join(','),
  });
  return `https://www.facebook.com/${version}/dialog/oauth?${params.toString()}`;
}

export interface FacebookPage {
  id: string;
  name: string;
  accessToken: string;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: { message?: string };
}

/** Đổi `code` (callback) thành user access token. */
export async function exchangeFacebookCode(
  config: FacebookOAuthConfig,
  code: string,
): Promise<{ accessToken: string; expiresIn: number | null }> {
  const version = config.graphVersion ?? FB_GRAPH_VERSION;
  const params = new URLSearchParams({
    client_id: config.appId,
    client_secret: config.appSecret,
    redirect_uri: config.redirectUri,
    code,
  });
  const res = await (config.fetchImpl ?? fetch)(`https://graph.facebook.com/${version}/oauth/access_token?${params.toString()}`);
  const json = (await res.json().catch(() => null)) as TokenResponse | null;
  if (!res.ok || !json?.access_token) {
    throw new Error(`Facebook OAuth lỗi ${res.status}: ${json?.error?.message ?? 'không đổi được code thành token'}`);
  }
  return { accessToken: json.access_token, expiresIn: json.expires_in ?? null };
}

/** Danh sách Page user quản lý kèm Page access token (Page token là thứ dùng để đăng video). */
export async function listFacebookPages(config: FacebookOAuthConfig, userAccessToken: string): Promise<FacebookPage[]> {
  const version = config.graphVersion ?? FB_GRAPH_VERSION;
  const params = new URLSearchParams({ fields: 'id,name,access_token', access_token: userAccessToken, limit: '100' });
  const res = await (config.fetchImpl ?? fetch)(`https://graph.facebook.com/${version}/me/accounts?${params.toString()}`);
  const json = (await res.json().catch(() => null)) as
    | { data?: { id?: string; name?: string; access_token?: string }[]; error?: { message?: string } }
    | null;
  if (!res.ok || !json?.data) {
    throw new Error(`Facebook OAuth lỗi ${res.status}: ${json?.error?.message ?? 'không lấy được danh sách Page'}`);
  }
  return json.data
    .filter((page): page is { id: string; name: string; access_token: string } =>
      Boolean(page.id && page.name && page.access_token),
    )
    .map((page) => ({ id: page.id, name: page.name, accessToken: page.access_token }));
}
