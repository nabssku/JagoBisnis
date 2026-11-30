import {
  ConflictException,
  Injectable,
  UnauthorizedException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { PrismaService } from '../prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdatePasswordDto } from './dto/update-password.dto';
import { KodeLokalSsoDto } from './dto/kodelokal-sso.dto';

export type KodeLokalAppProfile = Record<string, never>;

export interface KodeLokalUserClaims {
  sub: string;
  name: string;
  email: string;
  email_verified: boolean;
  picture?: string;
  global_role: 'admin' | 'user';
  app_role: 'admin' | 'member';
  app_profile: KodeLokalAppProfile;
}

interface OidcDiscoveryDoc {
  issuer: string;
  userinfo_endpoint: string;
  jwks_uri: string;
}

const DEFAULT_SSO_ISSUER = 'https://auth.kodelokal.store/api/auth';
const DEFAULT_SSO_DISCOVERY_URL =
  'https://auth.kodelokal.store/.well-known/openid-configuration';
const DEFAULT_SSO_CLIENT_ID = 'beekbLCEuqaHPhkUecYBJMQWTotdRnwh';
const DEFAULT_SSO_USERINFO_ENDPOINT =
  'https://auth.kodelokal.store/api/auth/oauth2/userinfo';
const DEFAULT_SSO_JWKS_URI = 'https://auth.kodelokal.store/api/auth/jwks';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private discoveryCache: { doc: OidcDiscoveryDoc; expiresAt: number } | null =
    null;
  private jwksCache: {
    uri: string;
    jwks: ReturnType<typeof createRemoteJWKSet>;
  } | null = null;

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existingUser) {
      throw new ConflictException('Email already exists');
    }

    const hashedPassword = await bcrypt.hash(dto.password, 10);

    const user = await this.prisma.user.create({
      data: {
        name: dto.name,
        email: dto.email,
        password: hashedPassword,
      },
    });

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password, ...result } = user;
    const accessToken = this.generateToken(user.id, user.email, user.role);

    return {
      user: result,
      accessToken,
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await bcrypt.compare(dto.password, user.password);

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password, ...result } = user;
    const accessToken = this.generateToken(user.id, user.email, user.role);

    return {
      user: result,
      accessToken,
    };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException();
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password, ...result } = user;
    const appRole: 'admin' | 'member' =
      result.appRole === 'admin' ||
      (!result.ssoSub && result.role === 'SUPERADMIN')
        ? 'admin'
        : 'member';

    return {
      ...result,
      sub: result.ssoSub ?? undefined,
      picture: result.avatarUrl ?? undefined,
      app_role: appRole,
      app_profile: (result.appProfile ?? {}) as KodeLokalAppProfile,
    };
  }

  async ssoKodeLokal(dto: KodeLokalSsoDto) {
    const discovery = await this.getOidcDiscovery();
    const clientId = process.env.SSO_CLIENT_ID || DEFAULT_SSO_CLIENT_ID;

    let verifiedIdTokenSub: string | undefined;

    if (dto.idToken) {
      try {
        const jwks = this.getRemoteJwks(discovery.jwks_uri);
        // Do NOT hardcode RS256 — KodeLokal signs JWTs with EdDSA (Ed25519) via JWKS
        const { payload } = await jwtVerify(dto.idToken, jwks, {
          issuer: discovery.issuer,
          audience: clientId,
        });
        if (typeof payload.sub === 'string' && payload.sub.length > 0) {
          verifiedIdTokenSub = payload.sub;
        }
      } catch (error) {
        this.logger.error(
          `KodeLokal id_token verification failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        throw new UnauthorizedException(
          'Token identitas (id_token) KodeLokal tidak valid atau kedaluwarsa.',
        );
      }
    }

    // Always retrieve complete profile + app_role + app_profile from /oauth2/userinfo
    let rawClaims: Record<string, unknown>;
    try {
      const userInfoResponse = await fetch(discovery.userinfo_endpoint, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${dto.accessToken}`,
          Accept: 'application/json',
        },
      });

      if (!userInfoResponse.ok) {
        this.logger.warn(
          `KodeLokal userinfo endpoint returned HTTP ${userInfoResponse.status}`,
        );
        throw new UnauthorizedException(
          'Gagal memverifikasi access token pada KodeLokal Auth.',
        );
      }

      rawClaims = (await userInfoResponse.json()) as Record<string, unknown>;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      this.logger.error(
        `Failed to fetch KodeLokal userinfo: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new UnauthorizedException(
        'Tidak dapat terhubung ke KodeLokal Auth UserInfo endpoint.',
      );
    }

    const sub = typeof rawClaims.sub === 'string' ? rawClaims.sub.trim() : '';
    const email =
      typeof rawClaims.email === 'string'
        ? rawClaims.email.trim().toLowerCase()
        : '';

    if (!sub || !email) {
      throw new UnauthorizedException(
        'Claims sub atau email tidak ditemukan dari KodeLokal Auth.',
      );
    }

    if (verifiedIdTokenSub && verifiedIdTokenSub !== sub) {
      throw new UnauthorizedException(
        'Ketidaksesuaian identitas (sub) antara id_token dan UserInfo.',
      );
    }

    // RBAC strictly uses app_role ('admin' | 'member'), NEVER global_role
    const appRole: 'admin' | 'member' =
      rawClaims.app_role === 'admin' ? 'admin' : 'member';
    const globalRole: 'admin' | 'user' =
      rawClaims.global_role === 'admin' ? 'admin' : 'user';
    const appProfile = (
      rawClaims.app_profile &&
      typeof rawClaims.app_profile === 'object' &&
      !Array.isArray(rawClaims.app_profile)
        ? rawClaims.app_profile
        : {}
    ) as KodeLokalAppProfile;

    const claims: KodeLokalUserClaims = {
      sub,
      name:
        (typeof rawClaims.name === 'string' && rawClaims.name.trim()) ||
        (typeof rawClaims.given_name === 'string' &&
          rawClaims.given_name.trim()) ||
        email.split('@')[0],
      email,
      email_verified: Boolean(rawClaims.email_verified),
      picture:
        typeof rawClaims.picture === 'string' && rawClaims.picture.trim()
          ? rawClaims.picture.trim()
          : undefined,
      global_role: globalRole,
      app_role: appRole,
      app_profile: appProfile,
    };

    const mappedRole = appRole === 'admin' ? 'SUPERADMIN' : 'USER';

    // Find existing user by ssoSub first, then fall back to email for seamless account linking
    let user = await this.prisma.user.findFirst({
      where: {
        OR: [{ ssoSub: claims.sub }, { email: claims.email }],
      },
    });

    if (!user) {
      const randomPassword = crypto.randomBytes(32).toString('hex');
      const hashedPassword = await bcrypt.hash(randomPassword, 10);

      user = await this.prisma.user.create({
        data: {
          name: claims.name,
          email: claims.email,
          password: hashedPassword,
          avatarUrl: claims.picture || null,
          role: mappedRole,
          ssoSub: claims.sub,
          appRole: claims.app_role,
          appProfile: claims.app_profile,
        },
      });
    } else {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          name: claims.name || user.name,
          email: claims.email,
          avatarUrl: claims.picture || user.avatarUrl,
          role: mappedRole,
          ssoSub: claims.sub,
          appRole: claims.app_role,
          appProfile: claims.app_profile,
        },
      });
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password, ...result } = user;
    const accessToken = this.generateToken(
      user.id,
      user.email,
      user.role,
      claims.app_role,
      claims.sub,
    );

    return {
      user: {
        ...result,
        sub: claims.sub,
        picture: claims.picture ?? result.avatarUrl ?? undefined,
        email_verified: claims.email_verified,
        global_role: claims.global_role,
        app_role: claims.app_role,
        app_profile: claims.app_profile,
      },
      accessToken,
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existingUser && existingUser.id !== userId) {
      throw new ConflictException('Email already in use');
    }

    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: {
        name: dto.name,
        email: dto.email,
        phone: dto.phone || null,
        avatarUrl: dto.avatarUrl || null,
      },
    });

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password, ...result } = updatedUser;
    return {
      ...result,
      sub: result.ssoSub ?? undefined,
      picture: result.avatarUrl ?? undefined,
      app_role: result.appRole === 'admin' ? 'admin' : 'member',
      app_profile: (result.appProfile ?? {}) as KodeLokalAppProfile,
    };
  }

  async updatePassword(userId: string, dto: UpdatePasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException();
    }

    const isPasswordValid = await bcrypt.compare(
      dto.oldPassword,
      user.password,
    );
    if (!isPasswordValid) {
      throw new BadRequestException('Password lama tidak sesuai');
    }

    const hashedPassword = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        password: hashedPassword,
      },
    });

    return { success: true, message: 'Kata sandi berhasil diperbarui' };
  }

  async googleLogin(googleAccessToken: string) {
    let googleUser: {
      email: string;
      name: string;
      picture?: string;
    };

    if (googleAccessToken.startsWith('mock-google-token')) {
      // Demo / Mock Mode fallback for quick local testing without setting up GCP client keys
      googleUser = {
        email: 'demo-google-user@gmail.com',
        name: 'Demo Google User',
        picture:
          'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&auto=format&fit=crop&q=80',
      };
    } else {
      try {
        const response = await fetch(
          `https://www.googleapis.com/oauth2/v3/userinfo?access_token=${googleAccessToken}`,
        );
        if (!response.ok) {
          throw new BadRequestException('Gagal memverifikasi token Google.');
        }
        const data: any = await response.json();
        if (!data.email) {
          throw new BadRequestException('Token Google tidak valid.');
        }
        googleUser = {
          email: data.email,
          name: data.name || data.given_name || 'Google User',
          picture: data.picture,
        };
      } catch (err: any) {
        throw new BadRequestException(
          err.message || 'Terjadi kesalahan saat memverifikasi sesi Google.',
        );
      }
    }

    // 1. Check if user already exists
    let user = await this.prisma.user.findUnique({
      where: { email: googleUser.email },
    });

    if (!user) {
      // 2. Register new user with a secure random hashed password
      const randomPassword =
        Math.random().toString(36) + Date.now().toString(36);
      const hashedPassword = await bcrypt.hash(randomPassword, 10);

      user = await this.prisma.user.create({
        data: {
          name: googleUser.name,
          email: googleUser.email,
          password: hashedPassword,
          avatarUrl: googleUser.picture || null,
        },
      });
    } else {
      // 3. Optional: update name or avatar if updated from Google
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          name: user.name || googleUser.name,
          avatarUrl: user.avatarUrl || googleUser.picture || null,
        },
      });
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password, ...result } = user;
    const accessToken = this.generateToken(user.id, user.email, user.role);

    return {
      user: result,
      accessToken,
    };
  }

  private async getOidcDiscovery(): Promise<OidcDiscoveryDoc> {
    const now = Date.now();
    if (this.discoveryCache && this.discoveryCache.expiresAt > now) {
      return this.discoveryCache.doc;
    }

    const fallback: OidcDiscoveryDoc = {
      issuer: process.env.SSO_ISSUER || DEFAULT_SSO_ISSUER,
      userinfo_endpoint: DEFAULT_SSO_USERINFO_ENDPOINT,
      jwks_uri: DEFAULT_SSO_JWKS_URI,
    };

    const discoveryUrl =
      process.env.SSO_DISCOVERY_URL || DEFAULT_SSO_DISCOVERY_URL;

    try {
      const response = await fetch(discoveryUrl, {
        headers: { Accept: 'application/json' },
      });
      if (response.ok) {
        const json = (await response.json()) as Partial<OidcDiscoveryDoc>;
        const doc: OidcDiscoveryDoc = {
          issuer: json.issuer || fallback.issuer,
          userinfo_endpoint:
            json.userinfo_endpoint || fallback.userinfo_endpoint,
          jwks_uri: json.jwks_uri || fallback.jwks_uri,
        };
        this.discoveryCache = { doc, expiresAt: now + 10 * 60 * 1000 };
        return doc;
      }
    } catch (error) {
      this.logger.warn(
        `Falling back to default OIDC endpoints: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return fallback;
  }

  private getRemoteJwks(jwksUri: string) {
    if (!this.jwksCache || this.jwksCache.uri !== jwksUri) {
      this.jwksCache = {
        uri: jwksUri,
        jwks: createRemoteJWKSet(new URL(jwksUri)),
      };
    }
    return this.jwksCache.jwks;
  }

  private generateToken(
    userId: string,
    email: string,
    role: string,
    appRole: 'admin' | 'member' = role === 'SUPERADMIN' ? 'admin' : 'member',
    sub?: string,
  ) {
    return this.jwtService.sign({
      userId,
      email,
      role,
      app_role: appRole,
      ...(sub ? { sub } : {}),
    });
  }
}
