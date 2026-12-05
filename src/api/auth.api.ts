// src/api/auth.api.ts
import apiClient from './client';
import type {
  LoginRequest,
  LoginResponse,
  RegisterRequest,
  RegisterResponse,
  VerifyOtpRequest,
  ResendOtpRequest,
  ForgotPasswordRequest,
  ResetPasswordRequest,
  UserInfo,
} from '../types';

interface ApiResponse<T> {
  data: T;
}

/**
 * The body and options for a request that may carry a captcha (SEP-184). A code
 * goes in the body; null means Cloudflare could not be loaded, so the request is
 * marked as not asking for a captcha, the way the mobile app is.
 */
function withCaptcha<T extends { captchaToken?: string | null }>(data: T) {
  const { captchaToken, ...rest } = data;
  if (captchaToken === null) return { body: rest, options: { headers: { 'X-Client': 'web-nocaptcha' } } };
  return { body: captchaToken ? { ...rest, captchaToken } : rest, options: undefined };
}

export const authApi = {
  login: async (data: LoginRequest): Promise<LoginResponse> => {
    const { body, options } = withCaptcha(data);
    const res = await apiClient.post<ApiResponse<LoginResponse> | LoginResponse>('/auth/login', body, options);
    return 'data' in res.data ? (res.data as ApiResponse<LoginResponse>).data : res.data;
  },

  register: async (data: RegisterRequest): Promise<RegisterResponse> => {
    const { body, options } = withCaptcha(data);
    const res = await apiClient.post<ApiResponse<RegisterResponse> | RegisterResponse>('/auth/register', body, options);
    return 'data' in res.data ? (res.data as ApiResponse<RegisterResponse>).data : res.data;
  },

  /**
   * Gửi ID token nhận từ Google Identity Services lên backend đổi lấy phiên.
   *
   * Trình duyệt không tự tin được token này; backend mới là nơi kiểm chữ ký và
   * kiểm `aud` đúng CLIENT_ID của FixHome.
   */
  loginWithGoogle: async (idToken: string): Promise<LoginResponse> => {
    const res = await apiClient.post<ApiResponse<LoginResponse> | LoginResponse>('/auth/google', {
      idToken,
      deviceInfo: `Web - ${navigator.userAgent.slice(0, 200)}`,
    });
    return 'data' in res.data ? (res.data as ApiResponse<LoginResponse>).data : res.data;
  },

  verifyRegisterOtp: async (data: VerifyOtpRequest): Promise<LoginResponse> => {
    const res = await apiClient.post<ApiResponse<LoginResponse> | LoginResponse>('/auth/verify-register-otp', data);
    return 'data' in res.data ? (res.data as ApiResponse<LoginResponse>).data : res.data;
  },

  resendRegisterOtp: async (data: ResendOtpRequest): Promise<{ message: string; resendAvailableAt?: string }> => {
    const res = await apiClient.post<ApiResponse<{ message: string; resendAvailableAt?: string }> | { message: string; resendAvailableAt?: string }>(
      '/auth/resend-register-otp',
      data,
    );
    return 'data' in res.data ? (res.data as ApiResponse<{ message: string; resendAvailableAt?: string }>).data : res.data;
  },

  forgotPassword: async (data: ForgotPasswordRequest): Promise<{ message: string }> => {
    const { body, options } = withCaptcha(data);
    const res = await apiClient.post<ApiResponse<{ message: string }> | { message: string }>('/auth/forgot-password', body, options);
    return 'data' in res.data ? (res.data as ApiResponse<{ message: string }>).data : res.data;
  },

  resetPassword: async (data: ResetPasswordRequest): Promise<{ message: string }> => {
    const res = await apiClient.post<ApiResponse<{ message: string }> | { message: string }>('/auth/reset-password', data);
    return 'data' in res.data ? (res.data as ApiResponse<{ message: string }>).data : res.data;
  },

  getProfile: async (): Promise<UserInfo> => {
    const res = await apiClient.get<ApiResponse<UserInfo> | UserInfo>('/me');
    return 'data' in res.data ? (res.data as ApiResponse<UserInfo>).data : res.data;
  },

  updateProfile: async (data: Partial<UserInfo>): Promise<UserInfo> => {
    const res = await apiClient.patch<ApiResponse<UserInfo> | UserInfo>('/me', data);
    return 'data' in res.data ? (res.data as ApiResponse<UserInfo>).data : res.data;
  },

  /** Xác thực email / SĐT trong hồ sơ (đã đăng nhập). */
  sendVerification: async (kind: 'email' | 'phone'): Promise<{ resendAvailableAt?: string }> => {
    const res = await apiClient.post<ApiResponse<{ resendAvailableAt?: string }> | { resendAvailableAt?: string }>(
      `/auth/verify-${kind}/send`,
    );
    return 'data' in res.data ? (res.data as ApiResponse<{ resendAvailableAt?: string }>).data : res.data;
  },

  confirmVerification: async (
    kind: 'email' | 'phone',
    otp: string,
  ): Promise<{ isEmailVerified: boolean; isPhoneVerified: boolean }> => {
    type Flags = { isEmailVerified: boolean; isPhoneVerified: boolean };
    const res = await apiClient.post<ApiResponse<Flags> | Flags>(`/auth/verify-${kind}/confirm`, { otp });
    return 'data' in res.data ? (res.data as ApiResponse<Flags>).data : res.data;
  },

  logout: async (): Promise<void> => {
    try {
      const refreshToken = localStorage.getItem('refresh_token');
      await apiClient.post('/auth/logout', refreshToken ? { refreshToken } : {});
    } catch {
      // ignore network error on logout
    }
  },
};
