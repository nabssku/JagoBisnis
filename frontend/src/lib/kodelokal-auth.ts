import { EncryptJWT, createRemoteJWKSet, jwtDecrypt, jwtVerify } from 'jose';
import type { KodeLokalAppProfile, KodeLokalUserClaims } from '@/types/auth';

export const OAUTH_TX_COOKIE = 'kodelokal_oauth_tx';
export const SESSION_COOKIE = 'jagobisnis_session';
export const SSO_SCOPES = 'openid profile email offline_access';

const DEFAULT_SSO_ISSUER = 'https://auth.kodelokal.store/api/auth';
const DEFAULT_SSO_DISCOVERY_URL =
  'https://auth.kodelokal.store/.well-known/openid-configuration';
const DEFAULT_SSO_CLIENT_ID = 'beekbLCEuqaHPhkUecYBJMQWTotdRnwh';
const DEFAULT_SSO_AUTHORIZATION_ENDPOINT =
  'https://auth.kodelokal.store/api/auth/oauth2/authorize';
const DEFAULT_SSO_TOKEN_ENDPOINT =
  'https://auth.kodelokal.store/api/auth/oauth2/token';
const DEFAULT_SSO_USERINFO_ENDPOINT =
  'https://auth.kodelokal.store/api/auth/oauth2/userinfo';
const DEFAULT_SSO_JWKS_URI = 'https://auth.kodelokal.store/api/auth/jwks';
const DEFAULT_SSO_END_SESSION_ENDPOINT =
  'https://auth.kodelokal.store/api/auth/oauth2/end-session';
const DEFAULT_POST_LOGOUT_REDIRECT_URI = 'https://jagobisnis.kodelokal.store';

export interface OidcDiscoveryDocument {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  jwks_uri: string;
  end_session_endpoint: string;
}

export interface OAuthTxPayload {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  returnTo: string;
}

export interface StoredSsoSession {
  sub: string;
  userId: string;
  name: string;
  email: string;
  email_verified: boolean;
  picture?: string;
  global_role: 'admin' | 'user';
  app_role: 'admin' | 'member';
  app_profile: KodeLokalAppProfile;
  role: 'SUPERADMIN' | 'USER';
  idToken?: string;
  ssoAccessToken?: string;
  backendAccessToken?: string;
}

export interface TokenEndpointResponse {
  access_token: string;
  token_type?: string;
  expires_in?: number;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
}

let discoveryCache: { doc: OidcDiscoveryDocument; expiresAt: number } | null =
  null;
let jwksCache: {
  uri: string;
  jwks: ReturnType<typeof createRemoteJWKSet>;
} | null = null;

export function getSsoConfig() {
  const issuer = (process.env.SSO_ISSUER || DEFAULT_SSO_ISSUER).trim();
  const discoveryUrl = (
    process.env.SSO_DISCOVERY_URL || DEFAULT_SSO_DISCOVERY_URL
  ).trim();
  const clientId = (process.env.SSO_CLIENT_ID || DEFAULT_SSO_CLIENT_ID).trim();
  const clientSecret = (process.env.SSO_CLIENT_SECRET || '').trim();
  const postLogoutRedirectUri = (
    process.env.SSO_POST_LOGOUT_REDIRECT_URI || DEFAULT_POST_LOGOUT_REDIRECT_URI
  ).trim();

  return {
    issuer,
    discoveryUrl,
    clientId,
    clientSecret,
    postLogoutRedirectUri,
  };
}

export function resolveRedirectUri(requestUrl: string, headers: Headers): string {
  const configured = process.env.SSO_REDIRECT_URI?.trim();
  if (configured) {
    return configured;
  }

  const forwardedHost = headers.get('x-forwarded-host');
  const forwardedProto = headers.get('x-forwarded-proto');
  if (forwardedHost) {
    const proto = forwardedProto || 'https';
    return `${proto}://${forwardedHost}/api/auth/callback/kodelokal`;
  }

  const origin = new URL(requestUrl).origin;
  return `${origin}/api/auth/callback/kodelokal`;
}

export function resolveAppOrigin(requestUrl: string, headers: Headers): string {
  const forwardedHost = headers.get('x-forwarded-host');
  const forwardedProto = headers.get('x-forwarded-proto');
  if (forwardedHost) {
    const proto = forwardedProto || 'https';
    return `${proto}://${forwardedHost}`;
  }
  return new URL(requestUrl).origin;
}

export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (!raw) return '/dashboard';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/dashboard';
  }
  return trimmed;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateRandomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function generatePkceAndState(): Promise<{
  state: string;
  codeVerifier: string;
  codeChallenge: string;
}> {
  const state = generateRandomBase64Url(32);
  const codeVerifier = generateRandomBase64Url(48);
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(codeVerifier),
  );
  const codeChallenge = bytesToBase64Url(new Uint8Array(digest));

  return { state, codeVerifier, codeChallenge };
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

async function getEncryptionKey(): Promise<Uint8Array> {
  const secretSource =
    process.env.SSO_SESSION_SECRET?.trim() ||
    process.env.SSO_CLIENT_SECRET?.trim();

  if (!secretSource) {
    throw new Error(
      'SSO_CLIENT_SECRET belum dikonfigurasi pada environment server.',
    );
  }

  const encoder = new TextEncoder();
  const hash = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`jagobisnis-kodelokal-sso:${secretSource}`),
  );
  return new Uint8Array(hash);
}

export async function encryptOAuthTx(payload: OAuthTxPayload): Promise<string> {
  const key = await getEncryptionKey();
  return new EncryptJWT(payload as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setExpirationTime('10m')
    .encrypt(key);
}

export async function decryptOAuthTx(
  token: string | undefined,
): Promise<OAuthTxPayload | null> {
  if (!token) return null;
  try {
    const key = await getEncryptionKey();
    const { payload } = await jwtDecrypt(token, key);
    if (
      typeof payload.state !== 'string' ||
      typeof payload.codeVerifier !== 'string' ||
      typeof payload.redirectUri !== 'string' ||
      typeof payload.returnTo !== 'string'
    ) {
      return null;
    }
    return {
      state: payload.state,
      codeVerifier: payload.codeVerifier,
      redirectUri: payload.redirectUri,
      returnTo: payload.returnTo,
    };
  } catch {
    return null;
  }
}

export async function encryptSession(
  session: StoredSsoSession,
): Promise<string> {
  const key = await getEncryptionKey();
  return new EncryptJWT(session as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setExpirationTime('24h')
    .encrypt(key);
}

export async function decryptSession(
  token: string | undefined,
): Promise<StoredSsoSession | null> {
  if (!token) return null;
  try {
    const key = await getEncryptionKey();
    const { payload } = await jwtDecrypt(token, key);
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.name !== 'string'
    ) {
      return null;
    }

    const appRole: 'admin' | 'member' =
      payload.app_role === 'admin' ? 'admin' : 'member';
    const globalRole: 'admin' | 'user' =
      payload.global_role === 'admin' ? 'admin' : 'user';

    return {
      sub: payload.sub,
      userId:
        typeof payload.userId === 'string' ? payload.userId : payload.sub,
      name: payload.name,
      email: payload.email,
      email_verified: Boolean(payload.email_verified),
      picture:
        typeof payload.picture === 'string' ? payload.picture : undefined,
      global_role: globalRole,
      app_role: appRole,
      app_profile: (payload.app_profile &&
      typeof payload.app_profile === 'object'
        ? payload.app_profile
        : {}) as KodeLokalAppProfile,
      role: appRole === 'admin' ? 'SUPERADMIN' : 'USER',
      idToken:
        typeof payload.idToken === 'string' ? payload.idToken : undefined,
      ssoAccessToken:
        typeof payload.ssoAccessToken === 'string'
          ? payload.ssoAccessToken
          : undefined,
      backendAccessToken:
        typeof payload.backendAccessToken === 'string'
          ? payload.backendAccessToken
          : undefined,
    };
  } catch {
    return null;
  }
}

export function getCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export async function getOidcDiscovery(): Promise<OidcDiscoveryDocument> {
  const now = Date.now();
  if (discoveryCache && discoveryCache.expiresAt > now) {
    return discoveryCache.doc;
  }

  const config = getSsoConfig();
  const fallback: OidcDiscoveryDocument = {
    issuer: config.issuer,
    authorization_endpoint: DEFAULT_SSO_AUTHORIZATION_ENDPOINT,
    token_endpoint: DEFAULT_SSO_TOKEN_ENDPOINT,
    userinfo_endpoint: DEFAULT_SSO_USERINFO_ENDPOINT,
    jwks_uri: DEFAULT_SSO_JWKS_URI,
    end_session_endpoint: DEFAULT_SSO_END_SESSION_ENDPOINT,
  };

  try {
    const res = await fetch(config.discoveryUrl, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });

    if (res.ok) {
      const json = (await res.json()) as Partial<OidcDiscoveryDocument>;
      const doc: OidcDiscoveryDocument = {
        issuer: json.issuer || fallback.issuer,
        authorization_endpoint:
          json.authorization_endpoint || fallback.authorization_endpoint,
        token_endpoint: json.token_endpoint || fallback.token_endpoint,
        userinfo_endpoint: json.userinfo_endpoint || fallback.userinfo_endpoint,
        jwks_uri: json.jwks_uri || fallback.jwks_uri,
        end_session_endpoint:
          json.end_session_endpoint || fallback.end_session_endpoint,
      };
      discoveryCache = { doc, expiresAt: now + 10 * 60 * 1000 };
      return doc;
    }
  } catch {
    // Fall back to registered KodeLokal OIDC endpoints
  }

  return fallback;
}

export async function exchangeCodeForTokens(params: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<TokenEndpointResponse> {
  const config = getSsoConfig();
  if (!config.clientSecret) {
    throw new Error('SSO_CLIENT_SECRET belum dikonfigurasi di server.');
  }

  const discovery = await getOidcDiscovery();

  // RFC 6749 §2.3.1 client_secret_basic authentication
  const basicCredentials = Buffer.from(
    `${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`,
  ).toString('base64');

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
  });

  const response = await fetch(discovery.token_endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      Authorization: `Basic ${basicCredentials}`,
    },
    body: body.toString(),
    cache: 'no-store',
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Token exchange gagal (HTTP ${response.status}): ${errorText || response.statusText}`,
    );
  }

  const data = (await response.json()) as Partial<TokenEndpointResponse>;
  if (!data.access_token) {
    throw new Error('Token endpoint tidak mengembalikan access_token.');
  }

  return data as TokenEndpointResponse;
}

export async function verifyIdToken(idToken: string): Promise<{
  sub: string;
  app_role?: string;
  global_role?: string;
  app_profile?: Record<string, unknown>;
}> {
  const config = getSsoConfig();
  const discovery = await getOidcDiscovery();

  if (!jwksCache || jwksCache.uri !== discovery.jwks_uri) {
    jwksCache = {
      uri: discovery.jwks_uri,
      jwks: createRemoteJWKSet(new URL(discovery.jwks_uri)),
    };
  }

  // Verify signature via JWKS (EdDSA / Ed25519) — NEVER hardcode RS256
  const { payload } = await jwtVerify(idToken, jwksCache.jwks, {
    issuer: discovery.issuer,
    audience: config.clientId,
  });

  if (typeof payload.sub !== 'string' || !payload.sub) {
    throw new Error('id_token tidak memiliki claim sub yang valid.');
  }

  return {
    sub: payload.sub,
    app_role:
      typeof payload.app_role === 'string' ? payload.app_role : undefined,
    global_role:
      typeof payload.global_role === 'string' ? payload.global_role : undefined,
    app_profile:
      payload.app_profile && typeof payload.app_profile === 'object'
        ? (payload.app_profile as Record<string, unknown>)
        : undefined,
  };
}

export async function fetchKodeLokalUserInfo(
  accessToken: string,
): Promise<KodeLokalUserClaims> {
  const discovery = await getOidcDiscovery();

  const response = await fetch(discovery.userinfo_endpoint, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Gagal mengambil profil dari UserInfo endpoint (HTTP ${response.status}): ${errorText || response.statusText}`,
    );
  }

  const raw = (await response.json()) as Record<string, unknown>;
  const sub = typeof raw.sub === 'string' ? raw.sub.trim() : '';
  const email =
    typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';

  if (!sub || !email) {
    throw new Error('UserInfo tidak mengandung sub atau email yang valid.');
  }

  // Always default app_role to 'member' for standard users
  const appRole: 'admin' | 'member' =
    raw.app_role === 'admin' ? 'admin' : 'member';
  const globalRole: 'admin' | 'user' =
    raw.global_role === 'admin' ? 'admin' : 'user';
  const appProfile = (
    raw.app_profile &&
    typeof raw.app_profile === 'object' &&
    !Array.isArray(raw.app_profile)
      ? raw.app_profile
      : {}
  ) as KodeLokalAppProfile;

  return {
    sub,
    name:
      (typeof raw.name === 'string' && raw.name.trim()) ||
      (typeof raw.given_name === 'string' && raw.given_name.trim()) ||
      email.split('@')[0],
    email,
    email_verified: Boolean(raw.email_verified),
    picture:
      typeof raw.picture === 'string' && raw.picture.trim()
        ? raw.picture.trim()
        : undefined,
    global_role: globalRole,
    app_role: appRole,
    app_profile: appProfile,
  };
}

export async function buildEndSessionUrl(idToken?: string): Promise<string> {
  const config = getSsoConfig();
  const discovery = await getOidcDiscovery();
  const endSessionUrl = new URL(discovery.end_session_endpoint);

  endSessionUrl.searchParams.set(
    'post_logout_redirect_uri',
    config.postLogoutRedirectUri,
  );
  if (idToken) {
    endSessionUrl.searchParams.set('id_token_hint', idToken);
  }

  return endSessionUrl.toString();
}
