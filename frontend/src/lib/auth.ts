import { createBrowserClient } from '@supabase/ssr';
import { getCookie, setCookie, deleteCookie } from 'cookies-next';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface User {
  id: string;
  email: string;
  name?: string;
  avatarUrl?: string;
  provider: string;
  metadata: Record<string, any>;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  role: string;
  settings: Record<string, any>;
  limits: {
    maxRepos: number;
    maxMembers: number;
    maxMonthlyQueries: number;
  };
  features: {
    ssoEnabled: boolean;
    auditLogsEnabled: boolean;
  };
}

export interface Project {
  id: string;
  name: string;
  slug: string;
  role: string;
  settings: Record<string, any>;
}

export interface AuthSession {
  user: User;
  org: Organization;
  project: Project | null;
  permissions: string[];
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

// ─── Auth State Management ──────────────────────────────────────────────────

const AUTH_COOKIE = 'cit_auth';
const REFRESH_COOKIE = 'cit_refresh';

export function getAuthSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;

  try {
    const stored = localStorage.getItem(AUTH_COOKIE);
    if (!stored) return null;
    const session = JSON.parse(stored) as AuthSession;
    // Check expiry
    if (new Date(session.expiresAt) < new Date()) {
      clearAuthSession();
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function setAuthSession(session: AuthSession): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(AUTH_COOKIE, JSON.stringify(session));
  // Also set cookies for SSR
  setCookie('access_token', session.accessToken, { path: '/', sameSite: 'lax' });
  setCookie('refresh_token', session.refreshToken, { path: '/auth/refresh', sameSite: 'lax' });
}

export function clearAuthSession(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(AUTH_COOKIE);
  deleteCookie('access_token', { path: '/' });
  deleteCookie('refresh_token', { path: '/auth/refresh' });
}

export function getAccessToken(): string | null {
  const session = getAuthSession();
  return session?.accessToken || null;
}

export function getRefreshToken(): string | null {
  const session = getAuthSession();
  return session?.refreshToken || null;
}

// ─── Auth API ────────────────────────────────────────────────────────────────

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4001';

export async function authRequest<T>(
  path: string,
  init?: RequestInit & { skipAuth?: boolean }
): Promise<T> {
  const session = getAuthSession();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init?.headers as Record<string, string>),
  };

  if (!init?.skipAuth && session?.accessToken) {
    headers.Authorization = `Bearer ${session.accessToken}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    headers,
    credentials: 'include', // Important for cookies
    ...init,
  });

  if (res.status === 401 && !init?.skipAuth) {
    // Try to refresh
    const refreshed = await refreshSession();
    if (refreshed) {
      // Retry with new token
      const newSession = getAuthSession();
      if (newSession) {
        headers.Authorization = `Bearer ${newSession.accessToken}`;
        const retryRes = await fetch(`${API_BASE}${path}`, {
          headers,
          credentials: 'include',
          ...init,
        });
        if (retryRes.ok) return retryRes.json() as Promise<T>;
      }
    }
    // If refresh failed, clear session and redirect
    clearAuthSession();
    if (typeof window !== 'undefined') {
      window.location.href = '/login';
    }
    throw new Error('Authentication required');
  }

  if (!res.ok) {
    const text = await res.text();
    let errorMessage = `${res.status} ${res.statusText}`;
    try {
      const json = JSON.parse(text) as { message?: string | string[] };
      const msg = json.message;
      errorMessage = Array.isArray(msg) ? msg.join(', ') : msg ?? errorMessage;
    } catch {
      errorMessage = text || errorMessage;
    }
    throw new Error(errorMessage);
  }

  return res.json() as Promise<T>;
}

async function refreshSession(): Promise<boolean> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return false;

  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    });

    if (res.ok) {
      const data = await res.json();
      const session = getAuthSession();
      if (session) {
        setAuthSession({
          ...session,
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          expiresAt: new Date(data.expiresAt),
        });
      }
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

// ─── Auth Actions ─────────────────────────────────────────────────────────────

export const authApi = {
  // Local auth
  async register(data: { email: string; password: string; name?: string; orgName?: string }) {
    const res = await authRequest<AuthSession>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
      skipAuth: true,
    });
    setAuthSession(res);
    return res;
  },

  async login(data: { email: string; password: string }) {
    const res = await authRequest<AuthSession>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
      skipAuth: true,
    });
    setAuthSession(res);
    return res;
  },

  async logout() {
    await authRequest('/auth/logout', { method: 'POST' });
    clearAuthSession();
  },

  async logoutAll() {
    await authRequest('/auth/logout-all', { method: 'POST' });
    clearAuthSession();
  },

  // Session
  async getSession() {
    return authRequest<AuthSession>('/auth/session');
  },

  async getMe() {
    return authRequest<{ user: User }>('/auth/me');
  },

  // Organization management
  async listOrganizations() {
    return authRequest<{ organizations: Organization[] }>('/auth/organizations');
  },

  async createOrganization(data: { name: string; slug?: string }) {
    return authRequest<{ organization: Organization }>('/auth/organizations', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async switchOrganization(orgId: string, projectId?: string) {
    const res = await authRequest<{ accessToken: string; refreshToken: string; expiresAt: string }>(
      '/auth/switch-organization',
      {
        method: 'POST',
        body: JSON.stringify({ orgId, projectId }),
      }
    );
    const session = getAuthSession();
    if (session) {
      setAuthSession({
        ...session,
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
        expiresAt: new Date(res.expiresAt),
      });
    }
    return res;
  },

  // Projects
  async listProjects(orgId: string) {
    return authRequest<{ projects: Project[] }>(`/auth/organizations/${orgId}/projects`);
  },

  async createProject(orgId: string, data: { name: string; slug?: string; description?: string }) {
    return authRequest<{ project: Project }>(`/auth/organizations/${orgId}/projects`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // API Keys
  async createApiKey(
    orgId: string,
    data: { name: string; scopes: string[]; projectId?: string; expiresInDays?: number }
  ) {
    return authRequest<{ key: string; prefix: string }>(`/auth/organizations/${orgId}/api-keys`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // OAuth callback (called by frontend after OAuth redirect)
  async oauthCallback(data: {
    provider: string;
    providerId: string;
    email: string;
    name?: string;
    avatarUrl?: string;
    metadata?: Record<string, any>;
  }) {
    const res = await authRequest<AuthSession>('/auth/oauth/callback', {
      method: 'POST',
      body: JSON.stringify(data),
      skipAuth: true,
    });
    setAuthSession(res);
    return res;
  },
};

// ─── OAuth Helpers ────────────────────────────────────────────────────────────

const OAUTH_PROVIDERS = {
  github: 'github',
  gitlab: 'gitlab',
  google: 'google',
  microsoft: 'microsoft',
} as const;

export function getOAuthUrl(provider: keyof typeof OAUTH_PROVIDERS, redirectTo?: string): string {
  const baseUrl = `${API_BASE}/auth/oauth/${provider}`;
  const params = new URLSearchParams();
  if (redirectTo) params.set('redirect_to', redirectTo);
  return `${baseUrl}?${params.toString()}`;
}

export function initiateOAuth(provider: keyof typeof OAUTH_PROVIDERS, redirectTo?: string): void {
  if (typeof window === 'undefined') return;
  window.location.href = getOAuthUrl(provider, redirectTo);
}

// ─── Permission Helpers ──────────────────────────────────────────────────────

export function hasPermission(permission: string, permissions: string[] = []): boolean {
  const userPerms = permissions.length > 0 ? permissions : getAuthSession()?.permissions || [];

  // Wildcard
  if (userPerms.includes('*')) return true;

  // Exact match
  if (userPerms.includes(permission)) return true;

  // Wildcard match (e.g., "repo:*" matches "repo:read")
  const parts = permission.split(':');
  for (const userPerm of userPerms) {
    const userParts = userPerm.split(':');
    if (userParts.length === 2 && parts.length === 2) {
      if (userParts[0] === parts[0] && (userParts[1] === '*' || userParts[1] === parts[1])) {
        return true;
      }
    }
  }

  return false;
}

export function hasAnyPermission(permissions: string[], userPermissions?: string[]): boolean {
  return permissions.some((p) => hasPermission(p, userPermissions));
}

export function hasAllPermissions(permissions: string[], userPermissions?: string[]): boolean {
  return permissions.every((p) => hasPermission(p, userPermissions));
}

// ─── React Hook (for use in components) ──────────────────────────────────────

// This would be in a separate hooks file, but included here for reference:
/*
import { useState, useEffect } from 'react';

export function useAuth() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const initAuth = async () => {
      const stored = getAuthSession();
      if (stored) {
        setSession(stored);
        // Validate session
        try {
          const fresh = await authApi.getSession();
          setSession(fresh);
          setAuthSession(fresh);
        } catch {
          clearAuthSession();
        }
      }
      setLoading(false);
    };
    initAuth();
  }, []);

  return {
    session,
    user: session?.user,
    org: session?.org,
    project: session?.project,
    permissions: session?.permissions || [],
    loading,
    login: authApi.login,
    register: authApi.register,
    logout: authApi.logout,
    hasPermission: (p: string) => hasPermission(p, session?.permissions),
  };
}
*/