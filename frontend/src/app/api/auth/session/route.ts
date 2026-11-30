import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  StoredSsoSession,
  decryptSession,
  encryptSession,
  getCookieOptions,
} from '@/lib/kodelokal-auth';
import type { SsoSessionResponse } from '@/types/auth';

const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24;

export async function GET(request: NextRequest) {
  const sessionCookie = request.cookies.get(SESSION_COOKIE)?.value;
  let session = await decryptSession(sessionCookie);

  if (!session) {
    const emptyBody: SsoSessionResponse = {
      authenticated: false,
      user: null,
    };
    return NextResponse.json(emptyBody, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  let updatedCookieValue: string | null = null;

  // Lazy-sync with NestJS backend if initial callback could not reach backend API
  if (!session.backendAccessToken && session.ssoAccessToken) {
    const backendApiUrl = (
      process.env.BACKEND_API_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      'http://localhost:3002/api/v1'
    ).replace(/\/$/, '');

    try {
      const syncResponse = await fetch(`${backendApiUrl}/auth/sso/kodelokal`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'bypass-tunnel-reminder': 'true',
        },
        body: JSON.stringify({
          accessToken: session.ssoAccessToken,
          idToken: session.idToken,
        }),
        cache: 'no-store',
      });

      if (syncResponse.ok) {
        const syncData = (await syncResponse.json()) as {
          user?: { id?: string };
          accessToken?: string;
        };
        const updatedSession: StoredSsoSession = {
          ...session,
          userId: syncData.user?.id || session.userId,
          backendAccessToken: syncData.accessToken || session.backendAccessToken,
        };
        session = updatedSession;
        updatedCookieValue = await encryptSession(updatedSession);
      }
    } catch {
      // Backend still unreachable; return verified SSO claims
    }
  }

  // NEVER expose SSO_CLIENT_SECRET, idToken, or ssoAccessToken to the browser
  const payload: SsoSessionResponse = {
    authenticated: true,
    user: {
      id: session.userId,
      sub: session.sub,
      ssoSub: session.sub,
      name: session.name,
      email: session.email,
      email_verified: session.email_verified,
      picture: session.picture,
      avatarUrl: session.picture,
      role: session.role,
      appRole: session.app_role,
      app_role: session.app_role,
      app_profile: session.app_profile,
      global_role: session.global_role,
    },
    accessToken: session.backendAccessToken,
  };

  const response = NextResponse.json(payload, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });

  if (updatedCookieValue) {
    response.cookies.set(
      SESSION_COOKIE,
      updatedCookieValue,
      getCookieOptions(SESSION_MAX_AGE_SECONDS),
    );
  }

  return response;
}
