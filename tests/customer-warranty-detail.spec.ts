import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const liveMock = vi.hoisted(() => ({ location: null as null | ((event: { lat: number; lng: number; updatedAt: string | null }) => void) }));
vi.mock('../src/services/live-updates', async (original) => ({
  ...(await original<typeof import('../src/services/live-updates')>()),
  onResync: () => () => {},
  whileOffline: () => () => {},
  onWarrantyLocation: (_claimId: string, listener: (event: { lat: number; lng: number; updatedAt: string | null }) => void) => {
    liveMock.location = listener;
    return () => {};
  },
}));
vi.mock('../src/api/client', async (original) => ({
  ...(await original<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
vi.mock('vue-router', async (original) => ({
  ...(await original<typeof import('vue-router')>()),
  useRoute: () => ({ params: { claimId: 'claim-1' } }),
}));

import type { WarrantyClaimView } from '../src/api/orders.api';
import CustomerWarrantyDetailPage from '../src/pages/customer/CustomerWarrantyDetailPage.vue';
import { warrantyTimelineSteps } from '../src/utils/warranty-timeline';
import { createTestQueryClient, installQueryClient } from './support/query-client';

const claim = (overrides: Partial<WarrantyClaimView> = {}): WarrantyClaimView => ({
  id: 'claim-1',
  serviceOrderId: 'order-1',
  warrantyCoverageId: 'cov-1',
  status: 'accepted',
  description: 'Vòi nước lại rò rỉ sau ba ngày',
  evidenceRefs: null,
  submittedAfterExpiry: false,
  customerResponse: null,
  awaitingPrompt: null,
  resolutionNotes: null,
  submittedAt: '2030-01-01T08:00:00.000Z',
  resolvedAt: null,
  technician: { id: 'tech-1', fullName: 'Kỹ thuật viên A' },
  preferredDate: '2030-01-05',
  preferredSlot: 'afternoon',
  rescheduleCount: 0,
  canReschedule: true,
  order: { id: 'order-1', code: 'SO-1', serviceName: 'Sửa điều hòa' },
  ...overrides,
});

const routerStub = { 'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' } };
const mountPage = async (value: WarrantyClaimView) => {
  apiClientMock.get.mockResolvedValue({ data: { data: value } });
  const wrapper = mount(CustomerWarrantyDetailPage, { global: { stubs: { ...routerStub, WarrantyClaimCard: true, BookingSessionPicker: true } } });
  await flushPromises();
  return wrapper;
};

beforeEach(() => {
  vi.clearAllMocks();
  installQueryClient(createTestQueryClient());
});

describe('customer warranty page', () => {
  it('is its own page: links to the original order and shows the session the customer chose', async () => {
    const wrapper = await mountPage(claim());
    expect(apiClientMock.get).toHaveBeenCalledWith('/customer/warranty-claims/claim-1');
    expect(wrapper.get('[data-testid="warranty-order-link"]').attributes('href')).toBe('/app/orders/order-1');
    expect(wrapper.get('[data-testid="warranty-schedule"]').text()).toContain('13:00 - 18:00, 05/01/2030');
    wrapper.unmount();
  });

  it('is titled with the service of the order, not with a warranty line the customer never chose', async () => {
    const wrapper = await mountPage(claim({ warrantyCoverageId: null }));
    expect(wrapper.get('h1').text()).toBe('Sửa điều hòa');
    wrapper.unmount();
  });

  it('offers to move the visit only while the server says it can still be moved', async () => {
    const open = await mountPage(claim());
    expect(open.find('[data-testid="warranty-reschedule"]').exists()).toBe(true);
    open.unmount();
    installQueryClient(createTestQueryClient());
    const closed = await mountPage(claim({ canReschedule: false }));
    expect(closed.find('[data-testid="warranty-reschedule"]').exists()).toBe(false);
    closed.unmount();
  });

  it('moves the visit to a free session and shows the new one', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url.includes('available-slots')) return { data: { data: { technicianId: 'tech-1', sessions: [{ date: '2030-01-06', slot: 'morning', available: true, reason: null }] } } };
      return { data: { data: claim() } };
    });
    apiClientMock.post.mockResolvedValue({ data: { data: claim({ preferredDate: '2030-01-06', preferredSlot: 'morning', canReschedule: false }) } });
    const wrapper = mount(CustomerWarrantyDetailPage, { global: { stubs: { ...routerStub, WarrantyClaimCard: true } } });
    await flushPromises();
    await wrapper.get('[data-testid="warranty-reschedule"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledWith('/service-orders/order-1/warranty-claims/available-slots', { params: { days: 14, excludeClaimId: 'claim-1' } });
    wrapper.findComponent({ name: 'BookingSessionPicker' }).vm.$emit('update:modelValue', { date: '2030-01-06', slot: 'morning' });
    await flushPromises();
    await wrapper.get('[data-testid="warranty-reschedule-confirm"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/customer/warranty-claims/claim-1/reschedule', { date: '2030-01-06', slot: 'morning' });
    expect(wrapper.get('[data-testid="warranty-schedule"]').text()).toContain('08:00 - 12:00, 06/01/2030');
    wrapper.unmount();
  });
});

describe('warranty timeline', () => {
  it('walks the same chain as the technician and marks the first open step as current', () => {
    const steps = warrantyTimelineSteps(claim({ proof: { enRouteAt: '2030-01-05T06:00:00.000Z', arrivedAt: null, distanceMeters: null, faceVerified: false, beforePhotos: [], afterPhotos: [] } }));
    expect(steps.map((s) => s.key)).toEqual(['submitted', 'accepted', 'en-route', 'arrived', 'before', 'conclusion', 'approval', 'after', 'done']);
    expect(steps.filter((s) => s.completed).map((s) => s.key)).toEqual(['submitted', 'accepted', 'en-route']);
    expect(steps.find((s) => s.current)?.key).toBe('arrived');
  });

  it('says accepted, not on the way, while the technician has not set out', () => {
    const steps = warrantyTimelineSteps(claim({ proof: { enRouteAt: null, arrivedAt: null, distanceMeters: null, faceVerified: false, beforePhotos: [], afterPhotos: [] } }));
    expect(steps.find((s) => s.current)?.key).toBe('accepted');
    expect(steps.find((s) => s.key === 'accepted')?.completed).toBe(true);
  });

  it('shows a claim waiting for the technician as only submitted', () => {
    const waiting = warrantyTimelineSteps(claim({ status: 'inspected', inspection: { result: 'covered_workmanship' } as never, proof: { enRouteAt: 'x', arrivedAt: 'x', distanceMeters: null, faceVerified: true, beforePhotos: ['b'], afterPhotos: [] } }));
    expect(waiting.find((s) => s.current)?.key).toBe('approval');
    const steps = warrantyTimelineSteps(claim({ status: 'submitted' }));
    expect(steps.filter((s) => s.completed).map((s) => s.key)).toEqual(['submitted']);
    expect(steps.find((s) => s.current)?.key).toBe('accepted');
  });

  it('omits unreached steps and drops the current badge when rejected by the manager', () => {
    const directReject = warrantyTimelineSteps(
      claim({
        status: 'rejected',
        resolvedAt: '2030-01-06T08:00:00.000Z',
        inspection: null,
        proof: { enRouteAt: null, arrivedAt: null, distanceMeters: null, faceVerified: false, beforePhotos: [], afterPhotos: [] },
      }),
    );
    expect(directReject.map((s) => s.key)).toEqual(['submitted', 'approval', 'done']);
    expect(directReject.some((s) => s.current)).toBe(false);
    expect(directReject.at(-1)).toMatchObject({ key: 'done', label: 'Không được bảo hành', rejected: true, completed: true });

    const inspectedReject = warrantyTimelineSteps(
      claim({
        status: 'rejected',
        resolvedAt: '2030-01-06T08:00:00.000Z',
        inspection: { result: 'not_covered' } as never,
        proof: { enRouteAt: '2030-01-05T06:00:00.000Z', arrivedAt: '2030-01-05T06:20:00.000Z', distanceMeters: 20, faceVerified: true, beforePhotos: ['b'], afterPhotos: [] },
      }),
    );
    expect(inspectedReject.map((s) => s.key)).toEqual(['submitted', 'accepted', 'en-route', 'arrived', 'before', 'conclusion', 'approval', 'done']);
    expect(inspectedReject.some((s) => s.current)).toBe(false);
    expect(inspectedReject.at(-1)).toMatchObject({ key: 'done', label: 'Không được bảo hành', rejected: true });
  });
});
