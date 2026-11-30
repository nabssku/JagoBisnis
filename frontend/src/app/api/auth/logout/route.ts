import { NextRequest, NextResponse } from 'next/server';
import {
  OAUTH_TX_COOKIE,
  SESSION_COOKIE,
  buildEndSessionUrl,
  decryptSession,
  getCookieOptions,
} from '@/lib/kodelokal-auth';

async function prepareLogout(request: NextRequest): Promise<string> {
  const sessionCookie = request.cookies.get(SESSION_COOKIE)?.value;
  const session = await decryptSession(sessionCookie);
  return buildEndSessionUrl(session?.idToken);
}

function clearAuthCookies(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE, '', getCookieOptions(0));
  response.cookies.set(OAUTH_TX_COOKIE, '', getCookieOptions(0));
  response.headers.set('Cache-Control', 'no-store');
}

export async function GET(request: NextRequest) {
  const logoutUrl = await prepareLogout(request);
  const response = NextResponse.redirect(logoutUrl);
  clearAuthCookies(response);
  return response;
}

export async function POST(request: NextRequest) {
  const logoutUrl = await prepareLogout(request);
  const response = NextResponse.json({
    success: true,
    logoutUrl,
  });
  clearAuthCookies(response);
  return response;
}
