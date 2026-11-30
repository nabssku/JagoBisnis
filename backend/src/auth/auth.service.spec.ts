import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ExecutionContext } from '@nestjs/common';
import * as jose from 'jose';
import { AuthService } from './auth.service';
import { SuperAdminGuard } from './guards/superadmin.guard';
import type { PrismaService } from '../prisma.service';

describe('AuthService KodeLokal SSO', () => {
  let service: AuthService;
  let jwtService: JwtService;
  let prismaMock: {
    user: {
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
  };

  const originalFetch = global.fetch;

  beforeEach(() => {
    prismaMock = {
      user: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    jwtService = new JwtService({
      secret: 'test-jwt-secret',
      signOptions: { expiresIn: '1d' },
    });

    service = new AuthService(
      prismaMock as unknown as PrismaService,
      jwtService,
    );
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('verifies EdDSA id_token via JWKS, fetches UserInfo, and maps app_role=admin (never global_role)', async () => {
    const { publicKey, privateKey } = await jose.generateKeyPair('EdDSA', {
      crv: 'Ed25519',
    });
    const publicJwk = await jose.exportJWK(publicKey);
    publicJwk.alg = 'EdDSA';
    publicJwk.kid = 'test-eddsa-kid';

    const idToken = await new jose.SignJWT({
      sub: 'sso-user-123',
      app_role: 'admin',
      global_role: 'user',
      app_profile: {},
    })
      .setProtectedHeader({ alg: 'EdDSA', kid: 'test-eddsa-kid' })
      .setIssuer('https://auth.kodelokal.store/api/auth')
      .setAudience('beekbLCEuqaHPhkUecYBJMQWTotdRnwh')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

    const localJwks = jose.createLocalJWKSet({ keys: [publicJwk] });
    jest
      .spyOn(
        service as unknown as {
          getRemoteJwks: () => ReturnType<typeof jose.createLocalJWKSet>;
        },
        'getRemoteJwks',
      )
      .mockReturnValue(localJwks);

    global.fetch = jest.fn((input: string | URL | Request) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes('openid-configuration')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              issuer: 'https://auth.kodelokal.store/api/auth',
              userinfo_endpoint:
                'https://auth.kodelokal.store/api/auth/oauth2/userinfo',
              jwks_uri: 'https://auth.kodelokal.store/api/auth/jwks',
            }),
            { status: 200 },
          ),
        );
      }

      if (url.includes('/oauth2/userinfo')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              sub: 'sso-user-123',
              name: 'Admin UMKM',
              email: 'admin@jagobisnis.test',
              email_verified: true,
              picture: 'https://example.com/avatar.png',
              global_role: 'user',
              app_role: 'admin',
              app_profile: {},
            }),
            { status: 200 },
          ),
        );
      }

      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    }) as typeof fetch;

    prismaMock.user.findFirst.mockResolvedValue(null);
    prismaMock.user.create.mockResolvedValue({
      id: 'db-user-uuid-1',
      name: 'Admin UMKM',
      email: 'admin@jagobisnis.test',
      password: 'hashed-password-never-exposed',
      avatarUrl: 'https://example.com/avatar.png',
      phone: null,
      role: 'SUPERADMIN',
      ssoSub: 'sso-user-123',
      appRole: 'admin',
      appProfile: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await service.ssoKodeLokal({
      accessToken: 'kodelokal-access-token',
      idToken,
    });

    expect(result.user).not.toHaveProperty('password');
    expect(result.user.sub).toBe('sso-user-123');
    expect(result.user.app_role).toBe('admin');
    expect(result.user.role).toBe('SUPERADMIN');
    expect(result.user.app_profile).toEqual({});
    expect(result.accessToken).toBeTruthy();

    const decoded = jwtService.verify<{
      userId: string;
      app_role: string;
      sub: string;
    }>(result.accessToken);
    expect(decoded.userId).toBe('db-user-uuid-1');
    expect(decoded.app_role).toBe('admin');
    expect(decoded.sub).toBe('sso-user-123');
  });

  it('ignores global_role=admin when app_role=member (uses app_role for RBAC)', async () => {
    global.fetch = jest.fn((input: string | URL | Request) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes('openid-configuration')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              issuer: 'https://auth.kodelokal.store/api/auth',
              userinfo_endpoint:
                'https://auth.kodelokal.store/api/auth/oauth2/userinfo',
              jwks_uri: 'https://auth.kodelokal.store/api/auth/jwks',
            }),
            { status: 200 },
          ),
        );
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            sub: 'sso-global-admin-but-app-member',
            name: 'SSO Center Admin',
            email: 'member@jagobisnis.test',
            email_verified: true,
            global_role: 'admin',
            app_role: 'member',
            app_profile: {},
          }),
          { status: 200 },
        ),
      );
    }) as typeof fetch;

    prismaMock.user.findFirst.mockResolvedValue(null);
    prismaMock.user.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: 'db-user-uuid-2',
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
    );

    const result = await service.ssoKodeLokal({
      accessToken: 'kodelokal-member-token',
    });

    expect(result.user.app_role).toBe('member');
    expect(result.user.role).toBe('USER');
    expect(result.user.global_role).toBe('admin');
  });

  it('throws UnauthorizedException if UserInfo rejects accessToken', async () => {
    global.fetch = jest.fn((input: string | URL | Request) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes('openid-configuration')) {
        return Promise.resolve(new Response('{}', { status: 200 }));
      }
      return Promise.resolve(new Response('Unauthorized', { status: 401 }));
    }) as typeof fetch;

    await expect(
      service.ssoKodeLokal({ accessToken: 'invalid-token' }),
    ).rejects.toThrow(UnauthorizedException);
  });
});

describe('SuperAdminGuard RBAC', () => {
  const guard = new SuperAdminGuard();

  const createMockContext = (user: Record<string, unknown> | null) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  it('allows SSO user with appRole=admin', () => {
    const ctx = createMockContext({
      id: 'u1',
      ssoSub: 'sub-1',
      appRole: 'admin',
      role: 'SUPERADMIN',
    });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('rejects SSO user with appRole=member even if local role were stale', () => {
    const ctx = createMockContext({
      id: 'u2',
      ssoSub: 'sub-2',
      appRole: 'member',
      role: 'SUPERADMIN',
    });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('rejects unauthenticated requests', () => {
    const ctx = createMockContext(null);
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });
});
