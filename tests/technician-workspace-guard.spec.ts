import { beforeEach, expect, it, vi } from 'vitest';
import type { RouteLocationNormalized, NavigationGuardNext } from 'vue-router';
const { auth, getStatus } = vi.hoisted(() => ({
  auth: { token: 'token', user: { id: 'tech' } as { id: string } | null, isAuthenticated: true, userRole: 'TECHNICIAN', fetchProfile: vi.fn(), hasAnyRole: () => true, hasPermission: () => true },
  getStatus: vi.fn(),
}));
vi.mock('../src/stores', () => ({ useAuthStore: () => auth }));
vi.mock('../src/api/client', () => ({ getHttpStatus: () => 500 }));
vi.mock('../src/api/technician-onboarding.api', () => ({ technicianOnboardingApi: { getStatus } }));
import { authGuard } from '../src/router/guards';
beforeEach(() => { vi.clearAllMocks(); auth.user = { id: 'tech' }; auth.userRole = 'TECHNICIAN'; });
const route = (path = '/tech', name = 'technician-dashboard') => ({ path, fullPath: path, name, meta: { requiresAuth: true } }) as RouteLocationNormalized;
async function check() { const next = vi.fn(); await authGuard(route(), route(), next as NavigationGuardNext); return next; }
it.each(['not_started', 'in_progress', 'submitted', 'rejected'])('blocks direct URL for %s even with verified KYC', async (onboardingStatus) => {
  getStatus.mockResolvedValue({ onboardingStatus, verificationStatus: 'verified' });
  expect(await check()).toHaveBeenCalledWith('/tech/onboarding');
});
it('checks approval after refreshing a stored session', async () => {
  auth.user = null; auth.fetchProfile.mockImplementation(async () => { auth.user = { id: 'tech' }; });
  getStatus.mockResolvedValue({ onboardingStatus: 'submitted' });
  expect(await check()).toHaveBeenCalledWith('/tech/onboarding');
  expect(auth.fetchProfile).toHaveBeenCalled();
});
it('fails closed on API error', async () => { getStatus.mockRejectedValue(new Error('500')); expect(await check()).toHaveBeenCalledWith('/tech/onboarding'); });
it('allows final approval', async () => { getStatus.mockResolvedValue({ onboardingStatus: 'approved' }); expect(await check()).toHaveBeenCalledWith(); });
it('keeps onboarding accessible without another approval request', async () => {
  const next = vi.fn(); await authGuard(route('/tech/onboarding', 'technician-onboarding'), route(), next);
  expect(next).toHaveBeenCalledWith(); expect(getStatus).not.toHaveBeenCalled();
});
