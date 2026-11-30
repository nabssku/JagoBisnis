import { NextRequest, NextResponse } from 'next/server';
import {
  OAUTH_TX_COOKIE,
  SSO_SCOPES,
  encryptOAuthTx,
  generatePkceAndState,
  getCookieOptions,
  getOidcDiscovery,
  getSsoConfig,
  resolveAppOrigin,
  resolveRedirectUri,
  sanitizeReturnTo,
} from '@/lib/kodelokal-auth';

const ALLOWED_PROMPTS = new Set(['login', 'create', 'select_account']);

export async function GET(request: NextRequest) {
  try {
    const config = getSsoConfig();
    if (!config.clientSecret) {
      const origin = resolveAppOrigin(request.url, request.headers);
      return NextResponse.redirect(
        `${origin}/login?error=${encodeURIComponent('Konfigurasi SSO_CLIENT_SECRET belum diatur di server.')}`,
      );
    }

    const discovery = await getOidcDiscovery();
    const { state, codeVerifier, codeChallenge } = await generatePkceAndState();
    const redirectUri = resolveRedirectUri(request.url, request.headers);
    const returnTo = sanitizeReturnTo(
      request.nextUrl.searchParams.get('returnTo'),
    );
    const promptParam = request.nextUrl.searchParams.get('prompt')?.trim();

    const authorizeUrl = new URL(discovery.authorization_endpoint);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('client_id', config.clientId);
    authorizeUrl.searchParams.set('redirect_uri', redirectUri);
    authorizeUrl.searchParams.set('scope', SSO_SCOPES);
    authorizeUrl.searchParams.set('state', state);
    authorizeUrl.searchParams.set('code_challenge', codeChallenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');

    if (promptParam && ALLOWED_PROMPTS.has(promptParam)) {
      authorizeUrl.searchParams.set('prompt', promptParam);
    }

    const encryptedTx = await encryptOAuthTx({
      state,
      codeVerifier,
      redirectUri,
      returnTo,
    });

    const response = NextResponse.redirect(authorizeUrl.toString());
    response.cookies.set(OAUTH_TX_COOKIE, encryptedTx, getCookieOptions(600));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    console.error('[SSO Login] Failed to initialize OAuth PKCE flow:', error);
    const origin = resolveAppOrigin(request.url, request.headers);
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent('Gagal memulai sesi masuk KodeLokal SSO. Silakan coba lagi.')}`,
    );
  }
}
