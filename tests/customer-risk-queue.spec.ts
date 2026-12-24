import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';

// Part A, queue side (bucket "Khách rủi ro cao" and its notice), on the BE contract agreed 24/12. No real BE yet: apiClient is mocked
// at the HTTP edge, so the whitelist, the paths and the bodies are what is tested.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { smMatchingApi } from '../src/api/sm-matching.api';
import { staffHighRiskNotificationPath } from '../src/api/notifications.api';
import { customerDirectoryLink, matchingRiskLineText } from '../src/utils/customer-risk';
import ConsoleMatchingQueuePage from '../src/pages/console/ConsoleMatchingQueuePage.vue';

const scope = () => ({ accessToken: 'token-sm', signal: new AbortController().signal });

function signIn(permissions: string[]) {
  useAuthStore().setAuth('token-sm', {
    id: 'sm-a', email: 'sm-a@fixhome.vn', fullName: 'Quản lý', role: UserRole.SERVICE_MANAGER, status: 'active', permissions,
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
  apiClientMock.get.mockReset();
});

const queueRow = {
  unitId: 'bk-1', unitType: 'booking', unitCode: 'BK-1', leadBookingId: 'bk-1', deviceCount: 1, serviceNames: ['Vệ sinh điều hòa'],
  bookingMode: 'scheduled', slot: null, preferredStartAt: null, preferredEndAt: null, createdAt: '2026-12-24T01:00:00Z',
  bookingStatus: 'matching', effectiveStatus: null, isOverdueWindow: false, matchingState: 'exhausted', invitationSummary: null,
  customer: { id: 'c1', code: 'KH-001', fullName: 'Trần Thị Khách', maskedPhone: null }, area: null, linkedOrder: null,
  customerHighRisk: true, refusedCount: 3, expiredInviteCount: 2,
};

describe('matching queue', () => {
  it('reads the unit fields, sends ?bucket=high_risk and counts high_risk', async () => {
    apiClientMock.get.mockImplementation((url: string) => url.endsWith('/counts')
      ? Promise.resolve({ data: { data: { asOf: null, counts: { waiting: 1, high_risk: 4 } } } })
      : Promise.resolve({ data: { data: [queueRow, { ...queueRow, unitId: 'bk-2', customerHighRisk: false, refusedCount: -1 }], meta: { page: 1, pageSize: 20, total: 2, totalPages: 1 } } }));
    const page = await smMatchingApi.listQueue({ bucket: 'high_risk' }, scope());
    expect(apiClientMock.get.mock.calls[0][1].params.bucket).toBe('high_risk');
    expect(page.items[0]).toMatchObject({ customerHighRisk: true, refusedCount: 3, expiredInviteCount: 2 });
    expect(page.items[1].customerHighRisk).toBeUndefined();
    expect(page.items[1].refusedCount).toBeUndefined();
    const counts = await smMatchingApi.queueCounts({}, scope());
    expect(counts.counts.high_risk).toBe(4);
  });

  it('shows the warning line with "Mở khách ›" to the customer look-up', async () => {
    signIn(['booking:read_all', 'user:read_all']);
    apiClientMock.get.mockImplementation((url: string) => url.endsWith('/counts')
      ? Promise.resolve({ data: { data: { asOf: null, counts: { high_risk: 1 } } } })
      : Promise.resolve({ data: { data: [queueRow], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } } }));
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/matching', component: ConsoleMatchingQueuePage },
      { path: '/console/directory/customers', component: { template: '<div />' } },
    ] });
    await router.push('/console/matching?bucket=high_risk');
    const wrapper = mount(ConsoleMatchingQueuePage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    const options = wrapper.get('[data-testid="matching-bucket"]').findAll('option').map((o) => o.text());
    expect(options).toContain('Khách rủi ro cao (1)');
    const line = wrapper.get('[data-testid="matching-row-high-risk"]');
    expect(line.text()).toContain('Khách có rủi ro cao · 3 thợ từ chối · 2 lời mời hết hạn');
    expect(line.get('[data-testid="matching-row-open-customer"]').attributes('href')).toBe('/console/directory/customers?customer=c1&q=KH-001');
    wrapper.unmount();
  });

  it('no "Mở khách" link without the look-up permission', async () => {
    signIn(['booking:read_all']);
    apiClientMock.get.mockImplementation((url: string) => url.endsWith('/counts')
      ? Promise.resolve({ data: { data: { asOf: null, counts: {} } } })
      : Promise.resolve({ data: { data: [queueRow], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } } }));
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/matching', component: ConsoleMatchingQueuePage }] });
    await router.push('/console/matching');
    const wrapper = mount(ConsoleMatchingQueuePage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    expect(wrapper.find('[data-testid="matching-row-high-risk"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="matching-row-open-customer"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('helpers: line without counts, link without code, notification path', () => {
    expect(matchingRiskLineText({})).toBe('Khách có rủi ro cao');
    expect(customerDirectoryLink({ id: 'c9', code: null })).toEqual({ path: '/console/directory/customers', query: { customer: 'c9' } });
    expect(staffHighRiskNotificationPath({ type: 'BOOKING_HIGH_RISK_UNMATCHED', referenceId: 'bk-1' })).toBe('/console/matching?bucket=high_risk&unitId=bk-1');
    expect(staffHighRiskNotificationPath({ type: 'BOOKING_HIGH_RISK_UNMATCHED', referenceId: '../x' })).toBe('/console/matching?bucket=high_risk');
    expect(staffHighRiskNotificationPath({ type: 'OFFICE_VISIT_BOOKED', referenceId: 'bk-1' })).toBeNull();
  });
});
