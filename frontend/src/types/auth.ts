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

export interface User {
  id: string;
  sub?: string;
  name: string;
  email: string;
  email_verified?: boolean;
  avatarUrl?: string;
  picture?: string;
  phone?: string;
  role?: string;
  appRole?: 'admin' | 'member';
  app_role?: 'admin' | 'member';
  app_profile?: KodeLokalAppProfile;
  global_role?: 'admin' | 'user';
  ssoSub?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
}

export interface SsoSessionResponse {
  authenticated: boolean;
  user: User | null;
  accessToken?: string;
}
