import apiClient, {
  clearCachedAuthToken,
  setCachedAuthToken,
} from './api-client';
import type { SsoSessionResponse, User } from '@/types/auth';

export const authService = {
  async getSession(): Promise<SsoSessionResponse> {
    const response = await fetch('/api/auth/session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });

    if (!response.ok) {
      return { authenticated: false, user: null };
    }

    const data = (await response.json()) as SsoSessionResponse;
    if (data.authenticated && data.accessToken) {
      setCachedAuthToken(data.accessToken);
    }
    return data;
  },

  loginWithSSO(options?: { returnTo?: string; prompt?: 'login' | 'create' }) {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (options?.returnTo) {
      params.set('returnTo', options.returnTo);
    }
    if (options?.prompt) {
      params.set('prompt', options.prompt);
    }
    const qs = params.toString();
    window.location.href = qs ? `/api/auth/login?${qs}` : '/api/auth/login';
  },

  async getMe(): Promise<User> {
    const session = await this.getSession();
    if (!session.authenticated || !session.user) {
      throw new Error('Unauthenticated');
    }

    if (session.accessToken) {
      try {
        const response = await apiClient.get<User>('/auth/me');
        const backendUser = response.data;
        return {
          ...backendUser,
          sub: session.user.sub ?? backendUser.sub,
          picture: session.user.picture ?? backendUser.avatarUrl,
          avatarUrl: backendUser.avatarUrl ?? session.user.picture,
          email_verified: session.user.email_verified,
          global_role: session.user.global_role,
          app_role: session.user.app_role ?? backendUser.app_role ?? 'member',
          appRole: session.user.app_role ?? backendUser.appRole ?? 'member',
          app_profile:
            session.user.app_profile ?? backendUser.app_profile ?? {},
        };
      } catch {
        // Fallback to verified KodeLokal SSO session claims
      }
    }

    return session.user;
  },

  async updateProfile(data: {
    name: string;
    email: string;
    phone?: string;
    avatarUrl?: string;
  }): Promise<User> {
    const response = await apiClient.put<User>('/auth/profile', data);
    return response.data;
  },

  logout() {
    clearCachedAuthToken();
    if (typeof window !== 'undefined') {
      window.location.href = '/api/auth/logout';
    }
  },
};
