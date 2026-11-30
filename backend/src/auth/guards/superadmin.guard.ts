import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';

interface AuthenticatedRequest {
  user?: {
    role?: string;
    appRole?: string;
    ssoSub?: string | null;
  };
}

@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    // For SSO-authenticated users, app_role ('admin' | 'member') is the authoritative RBAC claim.
    // Legacy non-SSO accounts (without ssoSub) fall back to the local SUPERADMIN role.
    const isSsoUser = Boolean(user?.ssoSub);
    const isAuthorizedAdmin = isSsoUser
      ? user?.appRole === 'admin'
      : user?.appRole === 'admin' || user?.role === 'SUPERADMIN';

    if (!user || !isAuthorizedAdmin) {
      throw new ForbiddenException(
        'Akses ditolak: Hanya Admin JagoBisnis yang diizinkan',
      );
    }

    return true;
  }
}
