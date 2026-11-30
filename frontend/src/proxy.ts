import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  decryptSession,
  resolveAppOrigin,
} from '@/lib/kodelokal-auth';

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const origin = resolveAppOrigin(request.url, request.headers);

  const sessionCookie = request.cookies.get(SESSION_COOKIE)?.value;
  const session = await decryptSession(sessionCookie);

  if (!session) {
    const returnTo = `${pathname}${search}`;
    const loginUrl = new URL('/api/auth/login', origin);
    loginUrl.searchParams.set('returnTo', returnTo);
    return NextResponse.redirect(loginUrl);
  }

  // RBAC enforcement using KodeLokal app_role ('admin' | 'member') — NEVER global_role
  if (
    pathname.startsWith('/dashboard/superadmin') &&
    session.app_role !== 'admin'
  ) {
    const forbiddenRedirect = new URL('/dashboard', origin);
    forbiddenRedirect.searchParams.set('forbidden', '1');
    return NextResponse.redirect(forbiddenRedirect);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard/:path*', '/onboarding/:path*'],
};
