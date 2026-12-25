import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

// FH-07: warranty notices open the claim, and the phone shortcut opens the claims it counts.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../src/api/client', async (original) => ({
  ...(await original<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { customerNotificationPath, resolveCustomerNotificationPath, type NotificationItem } from '../src/api/notifications.api';
import { warrantyClaimNotificationPath } from '../src/utils/warranty-notification-target';
import TechnicianWarrantyShortcut from '../src/components/technician/TechnicianWarrantyShortcut.vue';
import TechnicianWarrantyPage from '../src/pages/technician/TechnicianWarrantyPage.vue';
import CustomerWarrantyDetailPage from '../src/pages/customer/CustomerWarrantyDetailPage.vue';
import { createTestQueryClient, installQueryClient } from './support/query-client';

const notice = (overrides: Partial<NotificationItem>): NotificationItem => ({
  id: 'n1', userId: 'u1', title: 'Yêu cầu bảo hành được chấp nhận', message: 'Kỹ thuật viên sẽ xử lý bảo hành cho bạn.',
  type: 'WARRANTY_DECISION_MADE', referenceType: 'WARRANTY_CLAIM', referenceId: 'claim-1', isRead: true,
  createdAt: '2026-12-25T01:00:00Z', ...overrides,
});

// Every warranty event the server sends to a customer or a technician.
const EVENTS = [
  'WARRANTY_APPROVED', 'WARRANTY_AUTO_APPROVED', 'WARRANTY_CLAIM_ACCEPTED', 'WARRANTY_CLAIM_SUBMITTED', 'WARRANTY_CUSTOMER_RESPONSE_NEEDED',
  'WARRANTY_DECISION_MADE', 'WARRANTY_INSPECTION_ASSIGNED', 'WARRANTY_REASSIGNED_AWAY', 'WARRANTY_RESCHEDULED', 'WARRANTY_SLOT_REQUIRED',
  'WARRANTY_TECH_ARRIVED', 'WARRANTY_TECH_EN_ROUTE', 'WARRANTY_TECHNICIAN_UNAVAILABLE', 'WARRANTY_UNFIXABLE_REPORTED', 'WARRANTY_VISIT_RESCHEDULED',
];

const claim = (id: string, status: string, extra: object = {}) => ({
  id, serviceOrderId: `order-${id}`, warrantyCoverageId: null, status, description: 'Máy vẫn kêu to', evidenceRefs: null,
  submittedAfterExpiry: false, customerResponse: null, awaitingPrompt: null, resolutionNotes: null,
  submittedAt: '2026-12-01T08:00:00.000Z', resolvedAt: null, technician: { id: 't1', fullName: 'Thợ A' },
  order: { id: `order-${id}`, code: `SO-${id}`, bookingId: 'b1', serviceName: 'Sửa máy giặt', addressSummary: 'Quận 1', customerName: 'Khách A', customerPhone: null },
  coverage: null, visit: null, ...extra,
});

/** Answers `/warranty-claims/mine` from `claims` the way the server does: one status, newest first, paged. */
function serve(claims: ReturnType<typeof claim>[]) {
  apiClientMock.get.mockImplementation(async (_url: string, config?: { params?: { page: number; pageSize: number; status?: string } }) => {
    const { page = 1, pageSize = 20, status } = config?.params ?? {};
    const rows = claims.filter((row) => !status || row.status === status);
    return { data: { data: rows.slice((page - 1) * pageSize, page * pageSize), meta: { page, limit: pageSize, total: rows.length } } };
  });
}

async function mountAt(component: object, path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/app/warranties/:claimId', component: { template: '<div />' } },
    { path: '/tech/warranty/:id', name: 'tech-warranty-detail', component: { template: '<div />' } },
    { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
  ] });
  await router.push(path);
  const wrapper = mount(component, { global: { plugins: [router], stubs: { WarrantyContactActions: true } } });
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  vi.clearAllMocks();
  installQueryClient(createTestQueryClient());
});

describe('warranty notification target', () => {
  it.each(EVENTS)('%s opens the claim for the customer and the technician', async (type) => {
    expect(await resolveCustomerNotificationPath(notice({ type }))).toBe('/app/warranties/claim-1');
    expect(warrantyClaimNotificationPath(notice({ type }), 'TECHNICIAN')).toBe('/tech/warranty/claim-1');
  });

  it('keeps the order route for an older notice that carries the order', () => {
    const old = notice({ referenceType: 'SERVICE_ORDER', referenceId: 'order-1' });
    expect(customerNotificationPath(old)).toBe('/app/orders/order-1');
    expect(warrantyClaimNotificationPath(old, 'TECHNICIAN')).toBeNull();
  });

  it('opens the list when the claim id is missing, and never lets an id change the route', () => {
    expect(customerNotificationPath(notice({ referenceId: null }))).toBe('/app/warranties');
    expect(warrantyClaimNotificationPath(notice({ referenceId: ' ' }), 'TECHNICIAN')).toBe('/tech/warranty');
    expect(customerNotificationPath(notice({ referenceId: '../orders/1?x=1' }))).toBe('/app/warranties/..%2Forders%2F1%3Fx%3D1');
  });
});

describe('customer claim page opened from a notice', () => {
  it.each([403, 404])('says the claim cannot be found on %s, with the way to the list and no retry', async (status) => {
    apiClientMock.get.mockRejectedValue({ response: { status, data: {} } });
    const { wrapper } = await mountAt(CustomerWarrantyDetailPage, '/app/warranties/claim-x');
    const gone = wrapper.get('[data-testid="customer-warranty-gone"]');
    expect(gone.text()).toContain('Không tìm thấy yêu cầu bảo hành này');
    expect(gone.get('a').attributes('href')).toBe('/app/warranties');
    expect(wrapper.text()).not.toContain('Thử lại');
    wrapper.unmount();
  });

  it('still offers a retry when the server fails', async () => {
    apiClientMock.get.mockRejectedValue({ response: { status: 500, data: {} } });
    const { wrapper } = await mountAt(CustomerWarrantyDetailPage, '/app/warranties/claim-x');
    expect(wrapper.find('[data-testid="customer-warranty-gone"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Thử lại');
    wrapper.unmount();
  });
});

describe('technician warranty shortcut', () => {
  it('counts what needs doing and opens that filter', async () => {
    serve([claim('a', 'submitted'), claim('b', 'accepted'), claim('c', 'in_progress'), claim('d', 'inspected'), claim('e', 'resolved')]);
    const { wrapper } = await mountAt(TechnicianWarrantyShortcut, '/tech/jobs');
    const link = wrapper.get('[data-testid="tech-warranty-shortcut"]');
    expect(link.text()).toContain('3 yêu cầu cần xử lý');
    expect(link.attributes('href')).toBe('/tech/warranty?tab=todo');
    expect(link.classes()).toContain('lg:hidden');
    wrapper.unmount();
  });

  it('stays as a plain link with nothing to do, and shows no number when the read fails', async () => {
    serve([claim('e', 'resolved')]);
    const none = await mountAt(TechnicianWarrantyShortcut, '/tech');
    expect(none.wrapper.text()).toContain('Không có yêu cầu cần xử lý');
    expect(none.wrapper.get('a').attributes('href')).toBe('/tech/warranty');
    none.wrapper.unmount();

    installQueryClient(createTestQueryClient());
    apiClientMock.get.mockRejectedValue({ response: { status: 403 } });
    const failed = await mountAt(TechnicianWarrantyShortcut, '/tech');
    expect(failed.wrapper.text()).toContain('Xem các yêu cầu bảo hành của bạn');
    expect(failed.wrapper.text()).not.toMatch(/\d/);
    failed.wrapper.unmount();
  });
});

describe('technician warranty list opened on "Cần xử lý"', () => {
  it('shows a claim to act on that sits behind more than one page of closed ones', async () => {
    serve([...Array.from({ length: 25 }, (_, i) => claim(`r${i}`, 'resolved')), claim('old', 'in_progress')]);
    const { wrapper, router } = await mountAt(TechnicianWarrantyPage, '/tech/warranty?tab=todo');
    expect(wrapper.find('[data-testid="warranty-claim-old"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid^="warranty-claim-"]')).toHaveLength(1);

    await wrapper.get('[data-testid="warranty-tab-all"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/tech/warranty');
    expect(wrapper.findAll('[data-testid^="warranty-claim-"]')).toHaveLength(20);
    wrapper.unmount();
  });

  it('keeps the filters on screen when nothing needs doing', async () => {
    serve([claim('e', 'resolved')]);
    const { wrapper } = await mountAt(TechnicianWarrantyPage, '/tech/warranty?tab=todo');
    expect(wrapper.text()).toContain('Không có yêu cầu bảo hành ở mục này.');
    expect(wrapper.find('[data-testid="warranty-tab-all"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
