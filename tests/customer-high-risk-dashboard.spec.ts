import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// User-approved 24/12/2026: the dashboard's waiting-invitation card carries the same before-accepting label.
const { getMyProfile, getTechnicianJobs, getMyInvitations, getMyAvailability } = vi.hoisted(() => ({
  getMyProfile: vi.fn(), getTechnicianJobs: vi.fn(), getMyInvitations: vi.fn(), getMyAvailability: vi.fn(),
}));
vi.mock('../src/api/technician-profile.api', () => ({ technicianProfileApi: { getMyProfile, updateMyProfile: vi.fn(), getMyAvailability } }));
vi.mock('../src/api/orders.api', () => ({
  ordersApi: { getTechnicianJobs },
  isHistoricalOrder: (o: { historical?: boolean }) => o.historical === true,
}));
vi.mock('../src/api/technician-onboarding.api', () => ({ technicianOnboardingApi: { getStatus: vi.fn().mockResolvedValue({ onboardingStatus: 'approved', verificationStatus: 'verified' }) } }));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { getMyInvitations } }));
vi.mock('../src/api/wallet.api', () => ({ walletApi: { getMyWallet: vi.fn().mockRejectedValue(new Error('not loaded')) } }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => ({ user: { fullName: 'Synthetic technician' } }) }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({ openConversationForBooking: vi.fn(), toggleWidget: vi.fn() }) }));
import TechnicianDashboard from '../src/pages/technician/TechnicianDashboard.vue';

const invitation = (extra: Record<string, unknown> = {}) => ({
  id: 'invite-1', bookingId: 'booking-1', priorityOrder: 1, status: 'PENDING',
  invitedAt: '2030-01-01T08:00:00.000Z', expiresAt: '2030-01-01T08:30:00.000Z',
  booking: { id: 'booking-1', serviceName: 'Synthetic repair', addressSummary: 'Synthetic District', quantity: 1, urgency: 'normal', preferredStartAt: null, preferredEndAt: null },
  ...extra,
});
const mountDashboard = async () => {
  const wrapper = mount(TechnicianDashboard, { global: { stubs: { FhStatusPill: true, FhCountdown: true, 'router-link': true } } });
  await flushPromises();
  return wrapper;
};

beforeEach(() => {
  getMyProfile.mockReset().mockResolvedValue({ isAvailable: true });
  getTechnicianJobs.mockReset().mockResolvedValue([]);
  getMyInvitations.mockReset();
  getMyAvailability.mockReset().mockRejectedValue(new Error('not loaded'));
});

describe('customer high-risk label: technician dashboard invitation card', () => {
  it('shows the before-accepting label and keeps the accept button usable', async () => {
    getMyInvitations.mockResolvedValue([invitation({ customerHighRisk: true })]);
    const wrapper = await mountDashboard();
    const card = wrapper.get('[data-testid="dashboard-invitation"]');
    expect(card.get('[data-testid="customer-high-risk-label"]').text()).toContain('Khách có rủi ro cao');
    expect(card.get('[data-testid="customer-high-risk-hint"]').text()).toBe('Bạn cân nhắc trước khi nhận việc.');
    const accept = card.findAll('button').find((b) => /Nhận|Chấp nhận/.test(b.text()));
    expect(accept).toBeDefined();
    expect(accept!.attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('shows no label for an invitation without the flag', async () => {
    getMyInvitations.mockResolvedValue([invitation()]);
    const wrapper = await mountDashboard();
    expect(wrapper.find('[data-testid="dashboard-invitation"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="customer-high-risk"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
