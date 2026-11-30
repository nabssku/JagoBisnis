import axios from 'axios';
import type { SsoSessionResponse } from '@/types/auth';

let cachedAccessToken: string | null = null;
let sessionPromise: Promise<string | null> | null = null;

export function setCachedAuthToken(token: string | null) {
  cachedAccessToken = token;
}

export function clearCachedAuthToken() {
  cachedAccessToken = null;
  sessionPromise = null;
  if (typeof window !== 'undefined') {
    localStorage.removeItem('accessToken');
  }
}

export async function ensureApiToken(): Promise<string | null> {
  if (typeof window === 'undefined') {
    return null;
  }

  if (cachedAccessToken) {
    return cachedAccessToken;
  }

  if (!sessionPromise) {
    sessionPromise = fetch('/api/auth/session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as SsoSessionResponse;
        if (data.authenticated && data.accessToken) {
          cachedAccessToken = data.accessToken;
          return data.accessToken;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        sessionPromise = null;
      });
  }

  return sessionPromise;
}

const apiClient = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3002/api/v1',
  headers: {
    'Content-Type': 'application/json',
    'bypass-tunnel-reminder': 'true',
  },
});

apiClient.interceptors.request.use(async (config) => {
  if (typeof window !== 'undefined') {
    const isPublicEndpoint = config.url?.startsWith('/public/');
    if (!isPublicEndpoint) {
      const token = await ensureApiToken();
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (
      typeof window !== 'undefined' &&
      axios.isAxiosError(error) &&
      error.response?.status === 401
    ) {
      const currentPath = window.location.pathname;
      const isProtectedPath =
        currentPath.startsWith('/dashboard') ||
        currentPath.startsWith('/onboarding');
      if (isProtectedPath) {
        clearCachedAuthToken();
        const returnTo = encodeURIComponent(
          `${window.location.pathname}${window.location.search}`,
        );
        window.location.href = `/api/auth/login?returnTo=${returnTo}`;
      }
    }
    return Promise.reject(error);
  },
);

export default apiClient;
