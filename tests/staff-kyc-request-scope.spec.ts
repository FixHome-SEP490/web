import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import axios, { AxiosError, CanceledError, type InternalAxiosRequestConfig } from 'axios';
import apiClient, { registerAuthSessionInvalidator, registerTokenRefreshed } from '../src/api/client';
import { adminVerificationsApi } from '../src/api/admin-verifications.api';
import { adminOfficeVisitsApi } from '../src/api/admin-office-visits.api';
import { adminSkillVerificationsApi } from '../src/api/admin-skill-verifications.api';

function denied(config: InternalAxiosRequestConfig, status = 401) {
  return new AxiosError('HTTP failure', undefined, config, undefined, {
    status,
    statusText: status === 401 ? 'Unauthorized' : 'Forbidden',
    data: {},
    headers: {},
    config,
  });
}

describe('staff KYC request session scope', () => {
  const originalAdapter = apiClient.defaults.adapter;
  const invalidate = vi.fn();
  const refreshed = vi.fn();

  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      clear: () => stored.clear(),
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => { stored.set(key, String(value)); },
      removeItem: (key: string) => { stored.delete(key); },
    });
    localStorage.clear();
    localStorage.setItem('access_token', 'original-session-token');
    localStorage.setItem('refresh_token', 'original-refresh-token');
    invalidate.mockReset();
    refreshed.mockReset();
    registerAuthSessionInvalidator(invalidate);
    registerTokenRefreshed(refreshed);
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    registerAuthSessionInvalidator(null);
    registerTokenRefreshed(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does not replay a late 401 or affect the newly active account', async () => {
    const refresh = vi.spyOn(axios, 'post').mockResolvedValue({ data: { data: { accessToken: 'unexpected-refresh', refreshToken: 'unexpected-refresh-token' } } });
    const seenAuthorization: unknown[] = [];
    apiClient.defaults.adapter = async (config) => {
      seenAuthorization.push(config.headers.Authorization);
      localStorage.setItem('access_token', 'new-account-token');
      localStorage.setItem('refresh_token', 'new-account-refresh');
      throw denied(config);
    };

    await expect(adminVerificationsApi.listSupplementalDocuments(
      'verification-1',
      { page: 1, limit: 10 },
      { accessToken: 'original-session-token', signal: new AbortController().signal },
    )).rejects.toMatchObject({ response: { status: 401 } });

    expect(seenAuthorization).toEqual(['Bearer original-session-token']);
    expect(refresh).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(refreshed).not.toHaveBeenCalled();
    expect(localStorage.getItem('access_token')).toBe('new-account-token');
    expect(localStorage.getItem('refresh_token')).toBe('new-account-refresh');
  });

  it('keeps scoped requests canceled after abort without auth side effects', async () => {
    const refresh = vi.spyOn(axios, 'post');
    const controller = new AbortController();
    let started!: () => void;
    const requestStarted = new Promise<void>((resolve) => { started = resolve; });
    apiClient.defaults.adapter = (config) => new Promise((_, reject) => {
      started();
      config.signal?.addEventListener('abort', () => reject(new CanceledError('aborted', config)), { once: true });
    });

    const request = adminVerificationsApi.listSupplementalDocuments(
      'verification-1',
      { page: 1, limit: 10 },
      { accessToken: 'original-session-token', signal: controller.signal },
    );
    await requestStarted;
    controller.abort();
    await expect(request).rejects.toBeInstanceOf(CanceledError);

    expect(refresh).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(refreshed).not.toHaveBeenCalled();
    expect(localStorage.getItem('access_token')).toBe('original-session-token');
  });

  it('binds profile detail and skill-document GETs to their captured session', async () => {
    const refresh = vi.spyOn(axios, 'post').mockResolvedValue({ data: { data: { accessToken: 'unexpected-refresh' } } });
    const seen: Array<{ url?: string; authorization: unknown; signal?: AbortSignal; scoped: unknown }> = [];
    const controller = new AbortController();
    const scope = { accessToken: 'original-session-token', signal: controller.signal };
    apiClient.defaults.adapter = async (config) => {
      seen.push({
        url: config.url,
        authorization: config.headers.Authorization,
        signal: config.signal,
        scoped: (config as typeof config & { staffKycScoped?: true }).staffKycScoped,
      });
      localStorage.setItem('access_token', 'new-account-token');
      localStorage.setItem('refresh_token', 'new-account-refresh');
      throw denied(config);
    };

    await Promise.all([
      expect(adminOfficeVisitsApi.getReview('technician-1', scope)).rejects.toMatchObject({ response: { status: 401 } }),
      expect(adminSkillVerificationsApi.getDocumentAccess('skill-verification-7', 'skill-document', scope))
        .rejects.toMatchObject({ response: { status: 401 } }),
    ]);

    expect(seen).toHaveLength(2);
    expect(seen.map((request) => request.url).sort()).toEqual([
      '/admin/technician-profile-reviews/technician-1',
      '/admin/technician-skill-verifications/skill-verification-7/documents/skill-document/access',
    ].sort());
    expect(seen.every((request) => request.authorization === 'Bearer original-session-token')).toBe(true);
    expect(seen.every((request) => request.signal === controller.signal && request.scoped === true)).toBe(true);
    expect(refresh).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(refreshed).not.toHaveBeenCalled();
    expect(localStorage.getItem('access_token')).toBe('new-account-token');
    expect(localStorage.getItem('refresh_token')).toBe('new-account-refresh');
  });

  it('keeps default profile and skill GET calls compatible with the shared client', async () => {
    const seen: Array<{ url?: string; authorization: unknown; scoped: unknown }> = [];
    apiClient.defaults.adapter = async (config) => {
      seen.push({
        url: config.url,
        authorization: config.headers.Authorization,
        scoped: (config as typeof config & { staffKycScoped?: true }).staffKycScoped,
      });
      const data = config.url?.includes('/technician-profile-reviews/')
        ? { data: { technicianId: 'technician-2', stage: 'visit_required' } }
        : { signedUrl: 'https://files.example.test/skill.pdf' };
      return { data, status: 200, statusText: 'OK', headers: {}, config };
    };

    await expect(adminOfficeVisitsApi.getReview('technician-2')).resolves.toMatchObject({ technicianId: 'technician-2' });
    await expect(adminSkillVerificationsApi.getDocumentAccess('skill-verification-2', 'skill-document'))
      .resolves.toEqual({ signedUrl: 'https://files.example.test/skill.pdf' });

    expect(seen).toHaveLength(2);
    expect(seen.every((request) => request.authorization === 'Bearer original-session-token')).toBe(true);
    expect(seen.every((request) => request.scoped === undefined)).toBe(true);
  });

  it('retains the shared refresh policy for unrelated API calls', async () => {
    const refresh = vi.spyOn(axios, 'post').mockResolvedValue({ data: { data: { accessToken: 'refreshed-token', refreshToken: 'rotated-refresh' } } });
    const seenAuthorization: unknown[] = [];
    apiClient.defaults.adapter = async (config) => {
      seenAuthorization.push(config.headers.Authorization);
      if (config.headers.Authorization !== 'Bearer refreshed-token') throw denied(config);
      return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
    };

    await expect(apiClient.get('/unrelated-resource')).resolves.toMatchObject({ data: { ok: true } });

    expect(seenAuthorization).toEqual(['Bearer original-session-token', 'Bearer refreshed-token']);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('refresh_token')).toBe('rotated-refresh');
    expect(refreshed).toHaveBeenCalledWith('refreshed-token');
  });
});
