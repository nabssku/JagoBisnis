import { NextRequest, NextResponse } from 'next/server';
import {
  OAUTH_TX_COOKIE,
  SESSION_COOKIE,
  StoredSsoSession,
  decryptOAuthTx,
  encryptSession,
  exchangeCodeForTokens,
  fetchKodeLokalUserInfo,
  getCookieOptions,
  resolveAppOrigin,
  sanitizeReturnTo,
  timingSafeEqualStrings,
  verifyIdToken,
} from '@/lib/kodelokal-auth';

const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24; // 24 hours

function redirectWithError(origin: string, message: string): NextResponse {
  const response = NextResponse.redirect(
    `${origin}/login?error=${encodeURIComponent(message)}`,
  );
  response.cookies.set(OAUTH_TX_COOKIE, '', getCookieOptions(0));
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export async function GET(request: NextRequest) {
  const origin = resolveAppOrigin(request.url, request.headers);

  try {
    const searchParams = request.nextUrl.searchParams;
    const oauthError = searchParams.get('error');
    const oauthErrorDescription = searchParams.get('error_description');

    if (oauthError) {
      return redirectWithError(
        origin,
        oauthErrorDescription || `Autentikasi SSO dibatalkan (${oauthError}).`,
      );
    }

    const code = searchParams.get('code')?.trim();
    const state = searchParams.get('state')?.trim();

    if (!code || !state) {
      return redirectWithError(
        origin,
        'Parameter otorisasi (code/state) tidak lengkap.',
      );
    }

    // 1. Validate state CSRF & recover PKCE code_verifier from encrypted HttpOnly cookie
    const txCookie = request.cookies.get(OAUTH_TX_COOKIE)?.value;
    const tx = await decryptOAuthTx(txCookie);

    if (!tx || !timingSafeEqualStrings(tx.state, state)) {
      return redirectWithError(
        origin,
        'Validasi keamanan (state CSRF) tidak cocok atau sesi telah kedaluwarsa. Silakan coba masuk kembali.',
      );
    }

    // 2. Exchange authorization code + PKCE code_verifier at KodeLokal Token Endpoint
    const tokens = await exchangeCodeForTokens({
      code,
      codeVerifier: tx.codeVerifier,
      redirectUri: tx.redirectUri,
    });

    // 3. Verify id_token signature via EdDSA JWKS if present
    let verifiedIdTokenSub: string | undefined;
    if (tokens.id_token) {
      const verified = await verifyIdToken(tokens.id_token);
      verifiedIdTokenSub = verified.sub;
    }

    // 4. ALWAYS fetch complete profile + app_role + app_profile from /oauth2/userinfo
    const claims = await fetchKodeLokalUserInfo(tokens.access_token);

    if (verifiedIdTokenSub && verifiedIdTokenSub !== claims.sub) {
      return redirectWithError(
        origin,
        'Ketidaksesuaian identitas pengguna antara id_token dan UserInfo.',
      );
    }

    // 5. Sync authenticated user with JagoBisnis NestJS backend to obtain backend JWT & DB record
    const backendApiUrl = (
      process.env.BACKEND_API_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      'http://localhost:3002/api/v1'
    ).replace(/\/$/, '');

    let backendUserId = claims.sub;
    let backendAccessToken: string | undefined;

    try {
      const syncResponse = await fetch(`${backendApiUrl}/auth/sso/kodelokal`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'bypass-tunnel-reminder': 'true',
        },
        body: JSON.stringify({
          accessToken: tokens.access_token,
          idToken: tokens.id_token,
        }),
        cache: 'no-store',
      });

      if (syncResponse.ok) {
        const syncData = (await syncResponse.json()) as {
          user?: { id?: string };
          accessToken?: string;
        };
        if (syncData.user?.id) {
          backendUserId = syncData.user.id;
        }
        if (syncData.accessToken) {
          backendAccessToken = syncData.accessToken;
        }
      } else if (syncResponse.status === 401 || syncResponse.status === 403) {
        return redirectWithError(
          origin,
          'Verifikasi sesi KodeLokal ditolak oleh server aplikasi.',
        );
      } else {
        console.warn(
          `[SSO Callback] Backend sync returned HTTP ${syncResponse.status}; continuing with verified SSO session.`,
        );
      }
    } catch (syncError) {
      console.warn(
        '[SSO Callback] Backend API unreachable during SSO sync; continuing with verified SSO session:',
        syncError instanceof Error ? syncError.message : String(syncError),
      );
    }

    // 6. Store user session securely in encrypted HttpOnly cookie (SameSite=Lax, Secure in prod)
    const session: StoredSsoSession = {
      sub: claims.sub,
      userId: backendUserId,
      name: claims.name,
      email: claims.email,
      email_verified: claims.email_verified,
      picture: claims.picture,
      global_role: claims.global_role,
      app_role: claims.app_role,
      app_profile: claims.app_profile,
      role: claims.app_role === 'admin' ? 'SUPERADMIN' : 'USER',
      idToken: tokens.id_token,
      ssoAccessToken: tokens.access_token,
      backendAccessToken,
    };

    const encryptedSession = await encryptSession(session);

    let destination = sanitizeReturnTo(tx.returnTo);
    if (claims.app_role === 'admin' && destination === '/dashboard') {
      destination = '/dashboard/superadmin';
    } else if (
      claims.app_role !== 'admin' &&
      destination.startsWith('/dashboard/superadmin')
    ) {
      destination = '/dashboard?forbidden=1';
    }

    const response = NextResponse.redirect(`${origin}${destination}`);
    response.cookies.set(OAUTH_TX_COOKIE, '', getCookieOptions(0));
    response.cookies.set(
      SESSION_COOKIE,
      encryptedSession,
      getCookieOptions(SESSION_MAX_AGE_SECONDS),
    );
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    console.error('[SSO Callback] Error completing KodeLokal SSO flow:', error);
    return redirectWithError(
      origin,
      error instanceof Error
        ? error.message
        : 'Terjadi kesalahan saat memproses callback KodeLokal SSO.',
    );
  }
}
