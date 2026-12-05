// src/stores/auth.store.ts
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { UserInfo, UserRole, LoginRequest, RegisterRequest, OtpChannel } from '../types';
import { authApi } from '../api/auth.api';
import { getHttpStatus, registerAuthSessionInvalidator, registerTokenRefreshed } from '../api/client';
import { clearQueryCache } from '../lib/query-client';

export const useAuthStore = defineStore('auth', () => {
  // State
  const token = ref<string | null>(localStorage.getItem('access_token'));
  const user = ref<UserInfo | null>(null);
  const loading = ref<boolean>(false);

  // Getters
  const isAuthenticated = computed(() => !!token.value);
  const userRole = computed(() => user.value?.role?.toUpperCase() ?? null);
  const permissions = computed(() => user.value?.permissions ?? []);

  function clearSession() {
    // Cached pages belong to this session: the next account must not see them.
    clearQueryCache();
    token.value = null;
    user.value = null;
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
  }

  registerAuthSessionInvalidator(clearSession);
  registerTokenRefreshed(value => { token.value = value; });

  // Actions
  function setAuth(accessToken: string, userInfo: UserInfo) {
    // Signing in as another account starts with an empty cache; a profile save keeps it.
    if (user.value?.id !== userInfo.id) clearQueryCache();
    token.value = accessToken;
    user.value = userInfo;
    localStorage.setItem('access_token', accessToken);
  }

  async function login(credentials: LoginRequest) {
    loading.value = true;
    try {
      const response = await authApi.login(credentials);
      if (response.refreshToken) localStorage.setItem('refresh_token', response.refreshToken);
      setAuth(response.accessToken, response.user);
      return response.user;
    } finally {
      loading.value = false;
    }
  }

  /** Đăng nhập bằng Google; kết quả giống hệt đăng nhập thường. */
  async function loginWithGoogle(idToken: string) {
    loading.value = true;
    try {
      const response = await authApi.loginWithGoogle(idToken);
      if (response.refreshToken) localStorage.setItem('refresh_token', response.refreshToken);
      setAuth(response.accessToken, response.user);
      return response.user;
    } finally {
      loading.value = false;
    }
  }

  async function register(data: RegisterRequest) {
    loading.value = true;
    try {
      return await authApi.register(data);
    } finally {
      loading.value = false;
    }
  }

  async function verifyRegisterOtp(data: { email: string; otp: string; channel?: OtpChannel }) {
    loading.value = true;
    try {
      const response = await authApi.verifyRegisterOtp(data);
      if (response.refreshToken) localStorage.setItem('refresh_token', response.refreshToken);
      setAuth(response.accessToken, response.user);
      return response.user;
    } finally {
      loading.value = false;
    }
  }

  async function resendRegisterOtp(email: string, channel?: OtpChannel) {
    loading.value = true;
    try {
      return await authApi.resendRegisterOtp({ email, channel });
    } finally {
      loading.value = false;
    }
  }

  async function forgotPassword(email: string, captchaToken?: string | null) {
    loading.value = true;
    try {
      return await authApi.forgotPassword({ email, captchaToken });
    } finally {
      loading.value = false;
    }
  }

  async function resetPassword(data: { email: string; otp: string; newPassword: string }) {
    loading.value = true;
    try {
      return await authApi.resetPassword(data);
    } finally {
      loading.value = false;
    }
  }

  async function fetchProfile() {
    if (!token.value) return null;
    try {
      const profile = await authApi.getProfile();
      user.value = profile;
      return profile;
    } catch (error) {
      if (getHttpStatus(error) === 401) clearSession();
      else throw error;
      return null;
    }
  }

  async function logout() {
    try {
      await authApi.logout();
    } catch {
      // ignore network error on logout
    } finally {
      clearSession();
    }
  }

  function hasRole(role: UserRole | string): boolean {
    if (!user.value?.role) return false;
    return user.value.role.toUpperCase() === role.toUpperCase();
  }

  function hasAnyRole(roles: (UserRole | string)[]): boolean {
    if (!user.value?.role) return false;
    const current = user.value.role.toUpperCase();
    return roles.map((r) => r.toUpperCase()).includes(current);
  }

  function hasPermission(permissionCode: string): boolean {
    if (user.value?.role?.toUpperCase() === 'ADMIN') return true;
    return permissions.value.includes(permissionCode);
  }

  return {
    token,
    user,
    loading,
    isAuthenticated,
    userRole,
    permissions,
    setAuth,
    login,
    loginWithGoogle,
    register,
    verifyRegisterOtp,
    resendRegisterOtp,
    forgotPassword,
    resetPassword,
    fetchProfile,
    logout,
    hasRole,
    hasAnyRole,
    hasPermission,
  };
});
