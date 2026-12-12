// src/api/client.ts
import axios, { AxiosHeaders, type AxiosInstance, type AxiosRequestConfig, type RawAxiosHeaders, type InternalAxiosRequestConfig, type AxiosResponse, type AxiosError } from 'axios';
import { transportMessage } from '../utils/user-facing-error';
import { isPhoneNotVerified, PHONE_NOT_VERIFIED_EVENT } from '../utils/phone-verification';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api/v1';

/** An absolute URL for a path relative to the API base, for links the browser opens itself (video players). */
export const apiUrl = (path: string) => `${API_BASE_URL.replace(/\/+$/, '')}${path}`;

const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
    // The server asks the web, and only the web, for a captcha on sign-up and sign-in (SEP-184).
    'X-Client': 'web',
  },
});

/** Captured staff-session credentials for KYC evidence requests that must not cross accounts. */
export interface StaffKycRequestScope {
  accessToken: string;
  signal: AbortSignal;
}

type StaffKycScopedConfig = AxiosRequestConfig & { staffKycScoped?: true };
type InternalStaffKycScopedConfig = InternalAxiosRequestConfig & { staffKycScoped?: true };

/** Preserve the token captured when a staff KYC request was created, even if localStorage changes later. */
export function staffKycRequestConfig(
  scope: StaffKycRequestScope,
  config: AxiosRequestConfig = {},
): StaffKycScopedConfig {
  const headers = AxiosHeaders.from(config.headers as unknown as RawAxiosHeaders | AxiosHeaders | undefined);
  headers.set('Authorization', `Bearer ${scope.accessToken}`);
  return { ...config, headers, signal: scope.signal, staffKycScoped: true };
}

function isStaffKycScoped(config: InternalAxiosRequestConfig | undefined): boolean {
  return (config as InternalStaffKycScopedConfig | undefined)?.staffKycScoped === true;
}

export const AUTH_SESSION_INVALIDATED_EVENT = 'fixhome:auth-session-invalidated';

type AuthSessionInvalidator = () => void;

let authSessionInvalidator: AuthSessionInvalidator | null = null;
let tokenRefreshed: ((token: string) => void) | null = null;
let refreshing: Promise<string> | null = null;
let mutationListener: ((url: string) => void) | null = null;

/** Called with the path of every successful POST, PUT, PATCH or DELETE (the query cache listens). */
export function registerMutationListener(listener: ((url: string) => void) | null) {
  mutationListener = listener;
}

export function registerTokenRefreshed(callback: ((token: string) => void) | null) {
  tokenRefreshed = callback;
}

export function registerAuthSessionInvalidator(invalidator: AuthSessionInvalidator | null) {
  authSessionInvalidator = invalidator;
}

export function getHttpStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) return undefined;

  const response = (error as { response?: { status?: unknown } }).response;
  return typeof response?.status === 'number' ? response.status : undefined;
}

function invalidateAuthSession() {
  if (authSessionInvalidator) {
    authSessionInvalidator();
  } else {
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(AUTH_SESSION_INVALIDATED_EVENT));
  }
}

// Request interceptor – attach JWT token
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    if (isStaffKycScoped(config)) return config;
    const token = localStorage.getItem('access_token');
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error),
);

/**
 * Replace library wording ('Request failed with status code 500', 'Network
 * Error') with what the person can use, or with '' so the screen's own
 * fallback shows. Response data is left intact for code that reads it.
 */
function humanize(error: unknown): unknown {
  if (error instanceof Error) error.message = transportMessage(error);
  return error;
}

// Response interceptor – handle errors
apiClient.interceptors.response.use(
  (response: AxiosResponse) => {
    const method = (response.config?.method ?? 'get').toLowerCase();
    if (mutationListener && method !== 'get' && method !== 'head' && method !== 'options') {
      mutationListener(response.config?.url ?? '');
    }
    return response;
  },
  async (error: AxiosError) => {
    if (isStaffKycScoped(error.config)) return Promise.reject(humanize(error));
    if (isPhoneNotVerified(error) && typeof window !== 'undefined') window.dispatchEvent(new Event(PHONE_NOT_VERIFIED_EVENT));
    if (getHttpStatus(error) !== 401) return Promise.reject(humanize(error));
    const original = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    if (original?.url === '/auth/login' || original?.url === '/auth/register') return Promise.reject(humanize(error));
    const refreshToken = localStorage.getItem('refresh_token');
    if (!original || original._retry || !refreshToken) {
      invalidateAuthSession();
      return Promise.reject(humanize(error));
    }
    original._retry = true;
    try {
      refreshing ??= axios.post(`${API_BASE_URL}/auth/refresh`, { refreshToken }, { timeout: 15000 })
        .then(response => {
          const data = response.data.data;
          if (typeof data?.accessToken !== 'string' || !data.accessToken || typeof data?.refreshToken !== 'string' || !data.refreshToken) throw new Error('Invalid refresh response');
          localStorage.setItem('access_token', data.accessToken);
          localStorage.setItem('refresh_token', data.refreshToken);
          tokenRefreshed?.(data.accessToken);
          return data.accessToken as string;
        }).finally(() => { refreshing = null; });
      const token = await refreshing;
      original.headers.Authorization = `Bearer ${token}`;
      return apiClient(original);
    } catch (refreshError) {
      invalidateAuthSession();
      return Promise.reject(humanize(refreshError));
    }
  },
);

export default apiClient;
