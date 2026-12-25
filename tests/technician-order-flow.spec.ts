import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { createTestQueryClient, installQueryClient } from './support/query-client';
import { queryKeys } from '../src/lib/query-keys';

const { mockGet, mockPost, mockRouteState, mockRouteControl, mockPush, mockSocketSubscriptions } = vi.hoisted(() => {
  const routeState = { params: { id: 'job-test-101' }, query: {} as Record<string, unknown> };
  const routeControl: { current: { params: { id: string }; query: Record<string, unknown> } | null } = { current: null };
  const socketSubscriptions: Array<Record<string, (event: unknown) => void>> = [];
  const push = vi.fn((to: string | { path?: string; query?: Record<string, unknown> }) => {
    if (!routeControl.current) return Promise.resolve();
    const path = typeof to === 'string' ? to : to.path;
    const match = path?.match(/^\/tech\/jobs\/([^/?]+)/);
    if (match) routeControl.current.params.id = decodeURIComponent(match[1]);
    routeControl.current.query = typeof to === 'object' && to.query ? to.query : {};
    return Promise.resolve();
  });
  return {
    mockGet: vi.fn(),
    mockPost: vi.fn(),
    mockRouteState: routeState,
    mockRouteControl: routeControl,
    mockPush: push,
    mockSocketSubscriptions: socketSubscriptions,
  };
});

vi.mock('../src/api/client', () => ({
  default: {
    get: mockGet,
    post: mockPost,
    patch: vi.fn(),
    delete: vi.fn(),
  },
  getHttpStatus: vi.fn(),
  registerAuthSessionInvalidator: vi.fn(),
  registerTokenRefreshed: vi.fn(),
}));

vi.mock('vue-router', async () => {
  const vue = await vi.importActual<typeof import('vue')>('vue');
  const route = vue.reactive(mockRouteState);
  mockRouteControl.current = route;
  return { useRoute: () => route, useRouter: () => ({ push: mockPush }) };
});

vi.mock('../src/services/chat-socket.service', () => ({
  chatSocketService: {
    connected: true,
    subscribe: (handlers: Record<string, (event: unknown) => void>) => {
      mockSocketSubscriptions.push(handlers);
      return () => {
        const index = mockSocketSubscriptions.indexOf(handlers);
        if (index >= 0) mockSocketSubscriptions.splice(index, 1);
      };
    },
  },
}));

vi.mock('../src/stores/chat.store', () => ({
  useChatStore: () => ({
    openConversationForBooking: vi.fn(),
    toggleWidget: vi.fn(),
    conversations: [],
  }),
}));

import TechnicianJobDetailPage from '../src/pages/technician/TechnicianJobDetailPage.vue';
import TechnicianJobsPage from '../src/pages/technician/TechnicianJobsPage.vue';

const activeOrder = {
  id: 'job-test-101',
  code: 'SO-101',
  bookingId: 'booking-101',
  serviceName: 'Sửa điều hòa rò rỉ gas',
  status: 'ACCEPTED',
  customerName: 'Nguyễn Văn A',
  customerPhone: '0901234567',
  addressSummary: '123 Đường Nguyễn Huệ, Quận 1, TP.HCM',
  scheduledAt: '2026-10-01T08:00:00Z',
  laborTotal: 150000,
  partsTotal: 0,
  grandTotal: 150000,
  paymentStatus: 'UNPAID',
  createdAt: '2026-09-26T00:00:00Z',
  destination: { lat: 10.7769, lng: 106.7009 },
};

const stubs = {
  Teleport: true,
  FhButton: {
    props: ['disabled', 'loading', 'variant'],
    template: '<button :disabled="disabled" :data-variant="variant"><slot /></button>',
  },
  FhCard: { props: ['title'], template: '<section class="fh-card"><h4>{{ title }}</h4><slot /></section>' },
  FhStatusPill: { props: ['status'], template: '<span class="status-pill">{{ status }}</span>' },
  FhMoney: { props: ['amount'], template: '<span>{{ amount }} đ</span>' },
  FhCostBreakdown: { template: '<div>Cost breakdown</div>' },
  'router-link': defineComponent({
    props: { to: { type: [String, Object], required: true } },
    setup(props, { slots }) {
      return () => h('a', {
        href: typeof props.to === 'string' ? props.to : props.to.path,
        onClick: (event: Event) => {
          event.preventDefault();
          void mockPush(props.to as string | { path?: string; query?: Record<string, unknown> });
        },
      }, slots.default?.());
    },
  }),
  BookingMediaViewer: {
    props: ['bookingId', 'media'],
    template: '<div data-testid="booking-media-viewer" :data-booking-id="bookingId" :data-media-count="media.length">Media</div>',
  },
  TechnicianPartsSection: { template: '<div data-testid="parts-section">Parts</div>' },
  FailedRepairDialog: defineComponent({
    props: ['orderId'],
    emits: ['close', 'reported'],
    setup(props, { emit }) {
      return () => h('div', { 'data-testid': 'failed-repair-dialog', 'data-order-id': props.orderId }, [
        h('button', { type: 'button', onClick: () => emit('reported') }, 'Đã báo cáo'),
      ]);
    },
  }),
};

/** Opens the "Thêm" overflow menu, where the rare actions of the job page live. */
async function openMoreMenu(wrapper: ReturnType<typeof mount>) {
  await wrapper.get('[data-testid="job-more-button"]').trigger('click');
  await flushPromises();
}

const menuItems = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('[role="menuitem"]').map((item) => item.text());

describe('Technician Order Receiving & Execution Workspace', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    if (mockRouteControl.current) {
      mockRouteControl.current.params.id = 'job-test-101';
      mockRouteControl.current.query = {};
    }
    mockPush.mockClear();
    mockSocketSubscriptions.splice(0);
  });

  it('marks the additional-cost reason required and focuses it with an inline error before submission', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: { ...activeOrder, status: 'UNDER_REPAIR', quotation: { id: 'quote-1', status: 'approved', items: [] } } } };
      if (path.endsWith('/invoice') || path.endsWith('/cash-settlement')) return { data: { data: null } };
      return { data: { data: [] } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-testid="repair-additional-quote"]').trigger('click');
    const form = wrapper.get('[data-testid="additional-cost-form"]');
    const reason = form.get('textarea');
    expect(reason.attributes('aria-required')).toBe('true');
    expect(form.text()).toContain('*');
    await form.findAll('button').find(button => button.text().includes('Gửi cho khách duyệt'))!.trigger('click');
    await flushPromises();
    expect(form.get('[data-testid="additional-cost-reason-error"]').text()).toContain('Nhập lý do phát sinh để khách hàng hiểu vì sao cần thêm chi phí.');
    expect(reason.attributes('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(reason.element);
    expect(mockPost).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('offers repeatable supplemental quotes beside repair actions, then freezes them before payment', async () => {
    let frozen = false;
    const base = { id: 'q1', status: 'approved', items: [{ type: 'labor', description: 'Công cố định', quantity: 1, unitPrice: 449000, lineTotal: 449000 }], laborTotal: 449000, partsTotal: 0 };
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: { ...activeOrder, status: 'UNDER_REPAIR', quotation: base, completionRequestedAt: frozen ? '2026-10-26T01:00:00Z' : null } } };
      if (path.endsWith('/invoice') || path.endsWith('/cash-settlement')) return { data: { data: null } };
      return { data: { data: [] } };
    });
    let next = 0;
    mockPost.mockImplementation(async () => ({ data: { data: { id: `extra-${++next}`, status: 'pending_approval', reason: 'Cần sửa thêm', items: [], totalLaborDelta: 50000, totalPartsDelta: 0, createdAt: '2026-10-26T00:00:00Z' } } }));
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-testid="job-now"] [data-testid="repair-additional-quote"]').text()).toBe('Báo giá bổ sung');
    for (let n = 0; n < 3; n++) {
      await wrapper.get('[data-testid="repair-additional-quote"]').trigger('click');
      await wrapper.get('[data-testid="additional-cost-form"] textarea').setValue('Cần sửa thêm');
      await wrapper.get('[data-testid="additional-cost-form"] input[aria-label="Nội dung công việc"]').setValue('Công phát sinh');
      await wrapper.get('[data-testid="additional-cost-form"] input[aria-label="Đơn giá"]').setValue('50000');
      await wrapper.findAll('button').find(b => b.text().includes('Gửi cho khách duyệt'))!.trigger('click');
      await flushPromises();
    }
    expect(mockPost.mock.calls.filter(([path]) => path.endsWith('/additional-costs'))).toHaveLength(3);
    expect(wrapper.get('[data-testid="additional-history-summary"]').text()).toContain('3 chờ duyệt');
    expect(wrapper.get('[data-testid="completion-blockers"]').text()).toContain('chờ khách duyệt');
    await wrapper.get('[data-testid="repair-additional-quote"]').trigger('click');
    frozen = true;
    await openMoreMenu(wrapper);
    await wrapper.findAll('[role="menuitem"]').find(b => b.text().includes('Làm mới'))!.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="repair-additional-quote"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="additional-cost-form"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="cost-lines-quotation"]').text()).toContain('Công cố định');
    wrapper.unmount();
  });

  it('blocks new supplemental quotes when an invoice exists even without completionRequestedAt', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: { ...activeOrder, status: 'UNDER_REPAIR', quotation: { id: 'q1', status: 'approved', items: [], laborTotal: 150000, partsTotal: 0 } } } };
      if (path.endsWith('/invoice')) return { data: { data: { id: 'invoice-1', total: 150000 } } };
      if (path.endsWith('/cash-settlement')) return { data: { data: null } };
      return { data: { data: [] } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="repair-additional-quote"]').exists()).toBe(false);
    expect(wrapper.findAll('button').some(b => b.text().includes('Thêm chi phí phát sinh'))).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['solo repair', null],
    ['VisitGroup child repair', 'visit-101'],
  ] as const)('offers repair failure from the Thêm menu for a %s', async (_label, visitGroupId) => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: { ...activeOrder, status: 'UNDER_REPAIR', visitGroupId, quotation: { id: 'approved-quote', status: 'approved', items: [], laborTotal: 150000, partsTotal: 0 } } } };
      if (path === '/visit-groups/visit-101/checkout') return { data: { data: { visitGroupId: 'visit-101', total: 0, waiting: 1, ready: false, paid: false, devices: [] } } };
      if (path.endsWith('/invoice') || path.endsWith('/cash-settlement')) return { data: { data: null } };
      return { data: { data: [] } };
    });

    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();

    expect(wrapper.find('[data-testid="job-repair-failed"]').exists()).toBe(false);
    await openMoreMenu(wrapper);
    const menu = wrapper.get('[role="menu"]');
    expect(wrapper.get('[data-testid="job-more-button"]').attributes('aria-expanded')).toBe('true');
    expect(menu.text()).toContain('Không sửa được');
    expect(menu.text()).not.toContain('Hủy đơn');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="failed-repair-dialog"]').exists()).toBe(false);

    await openMoreMenu(wrapper);
    await wrapper.get('[data-testid="job-repair-failed-menu"]').trigger('click');
    const dialog = wrapper.get('[data-testid="failed-repair-dialog"]');
    expect(dialog.attributes('data-order-id')).toBe('job-test-101');
    await dialog.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="failed-repair-dialog"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('never opens a quotation form for fixed-price children of a visit, whichever one is open', async () => {
    const queryClient = createTestQueryClient({ queries: { gcTime: 60_000 } });
    installQueryClient(queryClient);
    mockGet.mockImplementation(async (path: string) => {
      if (/^\/service-orders\/job-test-\d+$/.test(path)) return { data: { data: { ...activeOrder, id: path.split('/').at(-1), status: 'EN_ROUTE', arrivalVerified: true, beforeEvidenceCount: 1, visitGroupId: 'v1', pricingMode: 'fixed_price', quantity: 1, fixedUnitPrice: path.endsWith('101') ? 449000 : 229000 } } };
      if (path === '/visit-groups/v1/checkout') return { data: { data: { visitGroupId: 'v1', waiting: 2, ready: false, total: 0, devices: [101,202].map((n,i) => ({sequence:i+1,bookingId:`b${n}`,serviceOrderId:`job-test-${n}`,state:'open',amount:0,paid:false})) } } };
      if (path.endsWith('/invoice') || path.endsWith('/cash-settlement')) return { data: { data: null } };
      return { data: { data: [] } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="quotation-form"]').exists()).toBe(false);
    await wrapper.get('[data-testid="tech-visit-device-2"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="quotation-form"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="technician-job-loading-skeleton"]').exists()).toBe(false);
    wrapper.unmount();
    queryClient.clear();
  });

  it('renders Hero Action Bar with correct initial action for ACCEPTED status', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: activeOrder } };
      if (path === '/service-orders/job-test-101/cash-settlement') return { data: { data: null } };
      if (path === '/service-orders/job-test-101/evidence') return { data: { data: [] } };
      if (path === '/bookings/booking-101') return { data: { data: { id: 'booking-101', media: [] } } };
      return { data: { data: [] } };
    });

    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();

    // The current step and its one primary action
    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('Xuất phát đến nhà khách');
    expect(wrapper.text()).toContain('Bắt đầu di chuyển');

    // Call, message and directions appear exactly once, next to the customer
    const mapLinks = wrapper.findAll('a[href*="google.com/maps"]');
    expect(mapLinks).toHaveLength(1);
    expect(mapLinks[0].attributes('href')).toContain('destination=10.7769,106.7009');
    expect(wrapper.findAll('a[href^="tel:"]')).toHaveLength(1);
    expect(wrapper.findAll('button').filter((b) => b.text().trim() === 'Nhắn tin')).toHaveLength(1);

    // Cancelling is available before check-in, from the overflow menu, under its new name
    expect(wrapper.text()).not.toContain('Rút khỏi đơn');
    await openMoreMenu(wrapper);
    expect(menuItems(wrapper)).toContain('Huỷ đơn');

    wrapper.unmount();
  });

  it('prefetches only the other assigned visit orders and seeds their detail cache', async () => {
    // The sibling detail has no observer yet, so keep this cache entry alive
    // long enough to verify that navigation can reuse the prefetched bundle.
    const queryClient = createTestQueryClient({ queries: { gcTime: 60_000 } });
    installQueryClient(queryClient);
    const current = { ...activeOrder, visitGroupId: 'visit-1' };
    const sibling = { ...activeOrder, id: 'job-test-202', bookingId: 'booking-202', visitGroupId: 'visit-1' };
    const third = { ...activeOrder, id: 'job-test-303', bookingId: 'booking-303', visitGroupId: 'visit-1' };
    const fourth = { ...activeOrder, id: 'job-test-404', bookingId: 'booking-404', visitGroupId: 'visit-1' };
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: current } };
      if (path === '/service-orders/job-test-202') return { data: { data: sibling } };
      if (path === '/service-orders/job-test-303') return { data: { data: third } };
      if (path === '/service-orders/job-test-404') return { data: { data: fourth } };
      if (path === '/visit-groups/visit-1/checkout') return { data: { data: {
        visitGroupId: 'visit-1', total: 0, waiting: 4, ready: false, paid: false, pendingCash: null,
        devices: [
          { sequence: 1, bookingId: 'booking-101', serviceName: 'Máy lạnh', serviceOrderId: 'job-test-101', state: 'open', amount: 0, paid: false },
          { sequence: 2, bookingId: 'booking-202', serviceName: 'Máy giặt', serviceOrderId: 'job-test-202', state: 'open', amount: 0, paid: false },
          { sequence: 3, bookingId: 'booking-303', serviceName: 'Tủ lạnh', serviceOrderId: 'job-test-303', state: 'open', amount: 0, paid: false },
          { sequence: 4, bookingId: 'booking-404', serviceName: 'Lò vi sóng', serviceOrderId: 'job-test-404', state: 'open', amount: 0, paid: false },
        ],
      } } };
      if (path.endsWith('/cash-settlement')) return { data: { data: null } };
      if (path.endsWith('/evidence')) return { data: { data: [] } };
      if (path.startsWith('/bookings/')) return { data: { data: { id: path.split('/').at(-1), media: [] } } };
      return { data: { data: [] } };
    });

    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    await flushPromises();

    expect(mockGet).toHaveBeenCalledWith('/service-orders/job-test-202');
    expect(mockGet).toHaveBeenCalledWith('/service-orders/job-test-303');
    expect(mockGet).toHaveBeenCalledWith('/service-orders/job-test-404');
    await vi.waitFor(() => {
      expect(queryClient.getQueryData(queryKeys.orders.technicianDetail('job-test-202'))).toMatchObject({ job: { id: 'job-test-202' } });
      expect(queryClient.getQueryData(queryKeys.orders.technicianDetail('job-test-303'))).toMatchObject({ job: { id: 'job-test-303' } });
      expect(queryClient.getQueryData(queryKeys.orders.technicianDetail('job-test-404'))).toMatchObject({ job: { id: 'job-test-404' } });
    });
    expect(wrapper.find('[data-testid="tech-visit-navigator"]').exists()).toBe(true);
    wrapper.unmount();
    queryClient.clear();
  });

  it('uses a child-safe skeleton on a cache miss instead of leaving the previous machine visible', async () => {
    const queryClient = createTestQueryClient({ queries: { gcTime: 60_000 } });
    installQueryClient(queryClient);
    const current = { ...activeOrder, visitGroupId: 'visit-1', customerName: 'Khách máy A' };
    let resolveUncachedOrder!: (value: { data: { data: typeof activeOrder } }) => void;
    const uncachedOrderRead = new Promise<{ data: { data: typeof activeOrder } }>((resolve) => { resolveUncachedOrder = resolve; });
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: current } };
      if (path === '/service-orders/job-test-404') return uncachedOrderRead;
      if (path === '/visit-groups/visit-1/checkout') return { data: { data: {
        visitGroupId: 'visit-1', total: 0, waiting: 1, ready: false, paid: false, pendingCash: null,
        devices: [{ sequence: 1, bookingId: 'booking-101', serviceName: 'Máy lạnh A', serviceOrderId: 'job-test-101', state: 'open', amount: 0, paid: false }],
      } } };
      if (path.endsWith('/cash-settlement')) return { data: { data: null } };
      if (path.endsWith('/evidence')) return { data: { data: [] } };
      if (path.startsWith('/bookings/')) return { data: { data: { id: 'booking-101', status: 'MATCHED', media: [], description: 'Mô tả riêng máy A' } } };
      return { data: { data: [] } };
    });

    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-testid="job-summary"]').text()).toContain('Khách máy A');

    await mockPush('/tech/jobs/job-test-404');
    await flushPromises();

    expect(wrapper.find('[data-testid="technician-job-loading-skeleton"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="job-summary"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Khách máy A');
    expect(wrapper.text()).not.toContain('0901234567');

    wrapper.unmount();
    queryClient.clear();
    resolveUncachedOrder({ data: { data: { ...activeOrder, id: 'job-test-404' } } });
  });

  it('does not refill a prefetched order cache when the session ends during the read', async () => {
    const queryClient = createTestQueryClient({ queries: { gcTime: 60_000 } });
    installQueryClient(queryClient);
    const current = { ...activeOrder, visitGroupId: 'visit-1' };
    const sibling = { ...activeOrder, id: 'job-test-202', bookingId: 'booking-202', visitGroupId: 'visit-1' };
    let resolveSibling!: (value: { data: { data: typeof sibling } }) => void;
    const pendingSibling = new Promise<{ data: { data: typeof sibling } }>((resolve) => { resolveSibling = resolve; });
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: current } };
      if (path === '/service-orders/job-test-202') return pendingSibling;
      if (path === '/visit-groups/visit-1/checkout') return { data: { data: {
        visitGroupId: 'visit-1', total: 0, waiting: 2, ready: false, paid: false, pendingCash: null,
        devices: [
          { sequence: 1, bookingId: 'booking-101', serviceName: 'Máy lạnh', serviceOrderId: 'job-test-101', state: 'open', amount: 0, paid: false },
          { sequence: 2, bookingId: 'booking-202', serviceName: 'Máy giặt', serviceOrderId: 'job-test-202', state: 'open', amount: 0, paid: false },
        ],
      } } };
      if (path.endsWith('/cash-settlement')) return { data: { data: null } };
      if (path.endsWith('/evidence')) return { data: { data: [] } };
      if (path.startsWith('/bookings/')) return { data: { data: { id: path.split('/').at(-1), media: [] } } };
      return { data: { data: [] } };
    });

    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await vi.waitFor(() => expect(mockGet).toHaveBeenCalledWith('/service-orders/job-test-202'));
    queryClient.clear();
    resolveSibling({ data: { data: sibling } });
    await flushPromises();
    await flushPromises();

    expect(queryClient.getQueryData(queryKeys.orders.technicianDetail('job-test-202'))).toBeUndefined();
    wrapper.unmount();
    queryClient.clear();
  });

  it('offers releasing the order without losing points only when the server says the technician is on another job (PO 20/10/2026)', async () => {
    let eligible = false;
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: activeOrder } };
      if (path === '/service-orders/job-test-101/overrun-release') return { data: { data: { eligible, currentOrderCode: 'SO-099', currentOrderId: 'order-current', block: eligible ? null : 'NO_CURRENT_JOB' } } };
      if (path === '/service-orders/job-test-101/cash-settlement') return { data: { data: null } };
      if (path === '/bookings/booking-101') return { data: { data: { id: 'booking-101', media: [] } } };
      return { data: { data: [] } };
    });
    mockPost.mockResolvedValue({ data: { data: {} } });
    const plain = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    expect(plain.find('[data-testid="overrun-release-card"]').exists()).toBe(false);
    await openMoreMenu(plain);
    expect(menuItems(plain)).not.toContain('Không kịp tới, nhả đơn');
    plain.unmount();

    eligible = true;
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-testid="overrun-release-card"]').text()).toContain('SO-099');
    await openMoreMenu(wrapper);
    expect(menuItems(wrapper)).toContain('Không kịp tới, nhả đơn');
    await wrapper.get('[data-testid="overrun-release-menu"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="overrun-release-dialog"]').text()).toContain('Không trừ điểm uy tín');
    // Nothing filled in: the server would refuse, so nothing is sent.
    await wrapper.get('[data-testid="overrun-release-confirm"]').trigger('click');
    await flushPromises();
    expect(mockPost.mock.calls.some(([path]) => String(path).endsWith('/overrun-release'))).toBe(false);
    expect(wrapper.get('[data-testid="overrun-release-dialog"]').text()).toContain('Chọn lý do');

    // The report the server needs (DelayReportDto): reason, 10+ characters, a photo of the current job, confirmation.
    mockPost.mockImplementation(async (path: string) => path === '/service-orders/order-current/evidence'
      ? { data: { data: { id: 'ev-1' } } } : { data: { data: {} } });
    await wrapper.get('[data-testid="overrun-reason-code"]').setValue('repair_longer');
    await wrapper.get('[data-testid="overrun-reason"]').setValue('Máy lạnh đơn trước cần thay thêm tụ');
    const photo = new File(['x'], 'job.jpg', { type: 'image/jpeg' });
    const input = wrapper.get('[data-testid="overrun-photos"]');
    Object.defineProperty(input.element, 'files', { value: [photo] });
    await input.trigger('change');
    await wrapper.get('[data-testid="overrun-confirm"]').setValue(true);
    await wrapper.get('[data-testid="overrun-release-confirm"]').trigger('click');
    await flushPromises();
    expect(mockPost).toHaveBeenCalledWith('/service-orders/order-current/evidence', expect.any(FormData), expect.anything());
    expect(mockPost).toHaveBeenCalledWith('/service-orders/job-test-101/overrun-release', {
      reasonCode: 'repair_longer', reason: 'Máy lạnh đơn trước cần thay thêm tụ', evidenceIds: ['ev-1'], confirm: true,
    });
    expect(mockPost.mock.calls.some(([path]) => String(path).endsWith('/cancel'))).toBe(false);
    wrapper.unmount();
  });

  it('updates Hero Action Bar to GPS Check-in when status is EN_ROUTE and not yet checked in', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') {
        return { data: { data: { ...activeOrder, status: 'EN_ROUTE', arrivalVerified: false } } };
      }
      if (path === '/service-orders/job-test-101/cash-settlement') return { data: { data: null } };
      if (path === '/service-orders/job-test-101/evidence') return { data: { data: [] } };
      return { data: { data: [] } };
    });

    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();

    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('Đang đến nhà khách');
    // Check-in now opens the face camera (PO 11/10/2026): one "Check-in" button, no gallery picker.
    const checkIn = wrapper.get('[data-testid="job-now"]').findAll('button').filter((b) => b.text().trim() === 'Check-in');
    expect(checkIn).toHaveLength(1);
    expect(wrapper.text()).not.toContain('Check-in và chụp ảnh sản phẩm');
    expect(wrapper.find('input[type="file"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('offers typed technician report categories only after check-in and submits the exact report contract', async () => {
    let arrived = false;
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') {
        return { data: { data: { ...activeOrder, status: 'UNDER_REPAIR', arrivalVerified: arrived } } };
      }
      if (path === '/service-orders/job-test-101/cash-settlement') return { data: { data: null } };
      if (path === '/service-orders/job-test-101/evidence') {
        return { data: { data: [{ id: 'before-1', type: 'before', mediaUrl: 'https://img.test/before.jpg' }] } };
      }
      return { data: { data: [] } };
    });
    const before = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    await openMoreMenu(before);
    expect(menuItems(before)).not.toContain('Nhờ quản lý hỗ trợ · kỹ năng (vẫn tiếp tục)');
    expect(menuItems(before)).not.toContain('Nhờ quản lý hỗ trợ · ngoại lệ (vẫn tiếp tục)');
    expect(before.find('[data-testid="replacement-card"]').exists()).toBe(false);
    before.unmount();

    arrived = true;
    mockPost.mockResolvedValue({ data: { success: true, statusCode: 201, message: 'Created', data: {
      id: 'case-1', caseType: 'technician_replacement', status: 'open', bookingId: null, serviceOrderId: 'job-test-101',
      reason: 'Thiếu kỹ năng xử lý dòng máy này.', description: null, resolutionCode: null, resolutionReason: null, resolvedAt: null,
      isUrgent: true, respondBy: null, holdCompletion: false, responsibility: 'pending',
      createdAt: '2026-10-09T00:00:00Z', updatedAt: '2026-10-09T00:00:00Z',
    } } });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="replacement-card"]').exists()).toBe(false);
    await openMoreMenu(wrapper);
    // After check-in the order can no longer be cancelled by the technician.
    expect(menuItems(wrapper)).not.toContain('Huỷ đơn');
    expect(menuItems(wrapper)).toContain('Báo cáo vấn đề sửa chữa');
    expect(menuItems(wrapper)).not.toContain('Cần thay đổi thợ');
    expect(menuItems(wrapper)).not.toContain('Báo cáo vấn đề');
    await wrapper.get('[data-testid="job-cannot-continue-menu"]').trigger('click');
    const dialog = wrapper.findComponent({ name: 'CannotContinueDialog' });
    await dialog.get('[data-testid="report-mode"]').setValue('support');
    expect(dialog.text()).toContain('Thiếu kỹ năng hoặc thao tác chưa đúng');
    expect(dialog.get('textarea').attributes('aria-describedby')).toBe('cannot-continue-reason-hint');
    await dialog.get('textarea').setValue('Thiếu kỹ năng xử lý dòng máy này.');
    await dialog.get('[data-testid="report-support-evidence"]').setValue(true);
    await dialog.get('[data-testid="cannot-continue-submit"]').trigger('click');
    await flushPromises();
    expect(mockPost).toHaveBeenCalledWith('/support/cases/technician-report', {
      serviceOrderId: 'job-test-101',
      reasonClass: 'technician_skill_gap',
      reasonCode: 'skill_gap',
      reason: 'Thiếu kỹ năng xử lý dòng máy này.',
      evidenceRefs: ['https://img.test/before.jpg'],
    });
    expect(wrapper.text()).toContain('Đã gửi báo cáo hỗ trợ. Công việc vẫn tiếp tục; báo cáo này không dừng hoặc hủy đơn.');
    wrapper.unmount();
  });

  it('updates Hero Action Bar to BEFORE evidence photo gating after GPS check-in', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') {
        return { data: { data: { ...activeOrder, status: 'EN_ROUTE', arrivalVerified: true, beforeEvidenceCount: 0 } } };
      }
      if (path === '/service-orders/job-test-101/cash-settlement') return { data: { data: null } };
      if (path === '/service-orders/job-test-101/evidence') {
        return { data: { data: [{ id: 'face-1', type: 'checkin_face', mediaUrl: 'https://img.test/face.jpg' }] } };
      }
      return { data: { data: [] } };
    });

    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();

    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('Chụp ảnh máy trước khi sửa');
    expect(wrapper.text()).toContain('Chụp ảnh máy');
    expect(wrapper.find('input[type="file"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('allows technician to open withdrawal modal and cancel order with reason', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: activeOrder } };
      if (path === '/service-orders/job-test-101/cash-settlement') return { data: { data: null } };
      if (path === '/service-orders/job-test-101/evidence') return { data: { data: [] } };
      return { data: { data: [] } };
    });
    mockPost.mockResolvedValueOnce({ data: { success: true } });

    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();

    // "Huỷ đơn" in the overflow menu opens the confirmation
    await openMoreMenu(wrapper);
    const withdrawBtn = wrapper.findAll('[role="menuitem"]').find((b) => b.text().includes('Huỷ đơn'));
    expect(withdrawBtn).toBeDefined();
    await withdrawBtn!.trigger('click');
    // L02: the confirm waits for the cancel preview (here unreadable, so the dialog keeps its old text).
    await flushPromises();

    const dialog = wrapper.get('[data-testid="cancel-order-dialog"]');
    expect(dialog.text()).toContain('Huỷ đơn sửa chữa?');
    expect(dialog.text()).toContain('Giữ lại đơn');
    expect(dialog.text()).not.toContain('Rút');

    // Confirm the cancellation
    const confirmBtn = dialog.findAll('button').find((b) => b.text().includes('Huỷ đơn sửa chữa'));
    expect(confirmBtn).toBeDefined();
    await confirmBtn!.trigger('click');
    await flushPromises();

    expect(mockPost).toHaveBeenCalledWith('/service-orders/job-test-101/cancel', expect.objectContaining({
      reason: expect.any(String),
    }));

    wrapper.unmount();
  });

  it('L02: shows the cancel preview and sends its token; leaving a visit asks no preview and sends no token', async () => {
    const preview = {
      scope: 'order', allowed: true, blockedReason: null, technicianHolds: true, ordersAffected: 1, orders: [],
      penalty: { penaltyKnown: true, applies: true, subject: 'technician', rule: 'TECHNICIAN_WITHDRAWAL', configuredPoints: 15, pointsBefore: 90, delta: -15, pointsAfter: 75, consequence: { kind: 'none' } },
      waivers: [], priorityBoostIfOnBehalf: null, snapshot: null, previewToken: 'f'.repeat(64),
    };
    let current: Record<string, unknown> = activeOrder;
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: current } };
      if (path === '/service-orders/job-test-101/cancel-preview') return { data: { data: preview } };
      if (path === '/service-orders/job-test-101/cash-settlement') return { data: { data: null } };
      return { data: { data: [] } };
    });
    mockPost.mockResolvedValue({ data: { success: true } });

    const cancelFrom = async () => {
      const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
      await flushPromises();
      await openMoreMenu(wrapper);
      await wrapper.findAll('[role="menuitem"]').find((b) => b.text().includes('Huỷ đơn'))!.trigger('click');
      await flushPromises();
      return wrapper;
    };

    const single = await cancelFrom();
    const dialog = single.get('[data-testid="cancel-order-dialog"]');
    expect(dialog.get('[data-testid="cancel-preview-points"]').text()).toBe('Trừ 15 điểm uy tín: 90 → 75.');
    expect(dialog.find('[data-testid="withdraw-points-warning"]').exists()).toBe(false);
    await dialog.get('[data-testid="cancel-order-confirm"]').trigger('click');
    await flushPromises();
    expect(mockPost).toHaveBeenCalledWith('/service-orders/job-test-101/cancel', expect.objectContaining({ previewToken: 'f'.repeat(64) }));
    single.unmount();

    mockGet.mockClear();
    mockPost.mockClear();
    current = { ...activeOrder, visitGroupId: 'visit-9' };
    const visit = await cancelFrom();
    expect(mockGet.mock.calls.some(([path]) => String(path).endsWith('/cancel-preview'))).toBe(false);
    expect(visit.find('[data-testid="cancel-preview"]').exists()).toBe(false);
    await visit.get('[data-testid="cancel-order-confirm"]').trigger('click');
    await flushPromises();
    expect(mockPost).toHaveBeenCalledWith('/visit-groups/visit-9/withdraw', { reason: expect.any(String) });
    visit.unmount();
  });

  it('L02 review: a manager-review refusal keeps the points warning and sends no token', async () => {
    // Paid order, the technician withdraws before arriving: the server previews allowed=false, MANAGER_REVIEW_REQUIRED,
    // with no points (a blocked preview). The confirm stays open and the server decides, as before previews.
    const preview = {
      scope: 'order', allowed: false, blockedReason: 'MANAGER_REVIEW_REQUIRED', technicianHolds: true, ordersAffected: 1, orders: [],
      penalty: { penaltyKnown: true, applies: false, subject: null, rule: 'NO_POINTS', configuredPoints: null, pointsBefore: null, delta: null, pointsAfter: null, consequence: null },
      waivers: [], priorityBoostIfOnBehalf: null, snapshot: null, previewToken: 'e'.repeat(64),
    };
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: activeOrder } };
      if (path === '/service-orders/job-test-101/cancel-preview') return { data: { data: preview } };
      if (path === '/service-orders/job-test-101/cash-settlement') return { data: { data: null } };
      return { data: { data: [] } };
    });
    mockPost.mockResolvedValue({ data: { success: true } });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    await openMoreMenu(wrapper);
    await wrapper.findAll('[role="menuitem"]').find((b) => b.text().includes('Huỷ đơn'))!.trigger('click');
    await flushPromises();
    const dialog = wrapper.get('[data-testid="cancel-order-dialog"]');
    expect(dialog.get('[data-testid="cancel-preview-blocked"]').text()).toBe('Đơn cần quản lý xem xét trước khi huỷ.');
    expect(dialog.get('[data-testid="withdraw-points-warning"]').text()).toBe('Huỷ đơn sẽ bị trừ điểm uy tín.');
    const confirm = dialog.get('[data-testid="cancel-order-confirm"]');
    expect(confirm.attributes('disabled')).toBeUndefined();
    await confirm.trigger('click');
    await flushPromises();
    const body = mockPost.mock.calls.find(([path]) => path === '/service-orders/job-test-101/cancel')?.[1] as Record<string, unknown>;
    expect(body).toBeDefined();
    expect(body).not.toHaveProperty('previewToken');
    wrapper.unmount();
  });

  it('shows only the current step until "Xem thêm" lists all five, then folds back', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') {
        return { data: { data: { ...activeOrder, status: 'EN_ROUTE', arrivalVerified: false } } };
      }
      if (path === '/service-orders/job-test-101/cash-settlement') return { data: { data: null } };
      return { data: { data: [] } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();

    expect(wrapper.find('[data-testid="job-steps"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('Bước 2/5');
    const toggle = wrapper.get('[data-testid="steps-toggle"]');
    expect(toggle.text()).toContain('Xem thêm');
    expect(toggle.attributes('aria-expanded')).toBe('false');

    await toggle.trigger('click');
    const list = wrapper.get('[data-testid="job-steps"]');
    expect(list.findAll('li')).toHaveLength(5);
    expect(list.text()).toContain('Xuất phát');
    expect(list.text()).toContain('Thu tiền');
    expect(list.text()).toContain('Đang làm');
    expect(toggle.text()).toContain('Thu gọn');
    expect(toggle.attributes('aria-expanded')).toBe('true');

    await toggle.trigger('click');
    expect(wrapper.find('[data-testid="job-steps"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps one primary action: the same button in the card and in the phone action bar', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: activeOrder } };
      if (path === '/service-orders/job-test-101/cash-settlement') return { data: { data: null } };
      return { data: { data: [] } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();

    const bar = wrapper.get('[data-testid="job-action-bar"]');
    expect(bar.classes()).toContain('sm:hidden');
    expect(bar.text()).toContain('Bắt đầu di chuyển');
    const inCard = wrapper.get('[data-testid="job-now"]').findAll('button').filter((b) => b.text().includes('Bắt đầu di chuyển'));
    expect(inCard).toHaveLength(1);
    expect(inCard[0].element.parentElement?.className).toContain('hidden sm:flex');
    // No long rule paragraphs on the page any more
    expect(wrapper.text()).not.toMatch(/Quy chuẩn/);
    wrapper.unmount();
  });

  it('asks how the customer pays after completion and declares the cash amount', async () => {
    const orderId = '33333333-3333-4333-8333-333333333333';
    mockRouteControl.current!.params.id = orderId;
    mockGet.mockImplementation(async (path: string) => {
      if (path === `/service-orders/${orderId}`) {
        return { data: { data: { ...activeOrder, id: orderId, status: 'UNDER_REPAIR', arrivalVerified: true, beforeEvidenceCount: 1, afterEvidenceCount: 1, completionRequestedAt: '2026-10-01T10:00:00Z' } } };
      }
      if (path === `/service-orders/${orderId}/cash-settlement`) return { data: { data: null } };
      if (path === `/finance/cash-intents/SOLO/${orderId}`) return { data: { success: true, statusCode: 200, message: 'Success', data: null, meta: { cashFirstEnabled: false } } };
      if (path === `/finance/funded/solo/${orderId}/cash/reservation`) return { data: { success: true, data: {
        voucherReservationId: null, customerDueVnd: null,
      } } };
      return { data: { data: [] } };
    });
    mockPost.mockResolvedValueOnce({ data: { data: { status: 'pending_confirmation' } } });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();

    const now = wrapper.get('[data-testid="job-now"]');
    expect(now.text()).toContain('Thu tiền');
    expect(wrapper.find('[data-testid="job-action-bar"]').exists()).toBe(false);
    await now.findAll('button').find((b) => b.text().includes('Có thu tiền mặt'))!.trigger('click');
    const declare = wrapper.get('[data-testid="job-now"]').findAll('button').find((b) => b.text().includes('Khai báo đã thu tiền mặt'));
    expect(declare).toBeDefined();
    await declare!.trigger('click');
    await flushPromises();

    expect(mockPost).toHaveBeenCalledWith(`/service-orders/${orderId}/cash-settlement/declare`, expect.objectContaining({ declaredAmount: 150000 }));
    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('Chờ khách xác nhận tiền mặt');
    wrapper.unmount();
  });

  it.each([[50000, 100000], [150000, 0]])('collects only what is left after a guarantee of %i', async (applied, due) => {
    const orderId = '33333333-3333-4333-8333-333333333333';
    mockRouteControl.current!.params.id = orderId;
    mockGet.mockImplementation(async (path: string) => {
      if (path === `/service-orders/${orderId}`) return { data: { data: { ...activeOrder, id: orderId, status: 'UNDER_REPAIR', arrivalVerified: true, beforeEvidenceCount: 1, afterEvidenceCount: 1, completionRequestedAt: '2026-10-01T10:00:00Z' } } };
      if (path === `/service-orders/${orderId}/invoice`) return { data: { data: { id: 'i1', grandTotal: 150000, laborTotal: 150000, partsTotal: 0, items: [], guaranteeAppliedVnd: applied, amountDueVnd: due } } };
      if (path === `/service-orders/${orderId}/cash-settlement`) return { data: { data: null } };
      if (path === `/finance/cash-intents/SOLO/${orderId}`) return { data: { success: true, statusCode: 200, message: 'Success', data: null, meta: { cashFirstEnabled: false } } };
      if (path === `/finance/funded/solo/${orderId}/cash/reservation`) return { data: { success: true, data: { voucherReservationId: null, customerDueVnd: null } } };
      return { data: { data: [] } };
    });
    mockPost.mockResolvedValueOnce({ data: { data: { status: 'pending_confirmation' } } });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    const cash = wrapper.findAll('button').find((b) => b.text().includes('Có thu tiền mặt'));
    if (due === 0) {
      expect(wrapper.get('[data-testid="technician-guarantee-due"]').text()).toContain('Khách không cần trả thêm');
      expect(cash).toBeUndefined();
    } else {
      expect(wrapper.find('[data-testid="technician-guarantee-due"]').exists()).toBe(true);
      await cash!.trigger('click');
      await wrapper.findAll('button').find((b) => b.text().includes('Khai báo đã thu tiền mặt'))!.trigger('click');
      await flushPromises();
      expect(mockPost).toHaveBeenCalledWith(`/service-orders/${orderId}/cash-settlement/declare`, expect.objectContaining({ declaredAmount: due }));
    }
    wrapper.unmount();
  });

  it('once the bill is paid, the guarantee line no longer says the customer still pays', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: { ...activeOrder, status: 'COMPLETED', paymentStatus: 'PAID', arrivalVerified: true, beforeEvidenceCount: 1, afterEvidenceCount: 1, completionRequestedAt: '2026-10-01T10:00:00Z' } } };
      if (path === '/service-orders/job-test-101/invoice') return { data: { data: { id: 'i1', grandTotal: 150000, laborTotal: 150000, partsTotal: 0, items: [], guaranteeAppliedVnd: 50000, amountDueVnd: 100000 } } };
      return { data: { data: [] } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    const line = wrapper.get('[data-testid="technician-guarantee-due"]').text();
    expect(line).toContain('Hóa đơn đã trừ');
    expect(line).not.toContain('Khách còn trả');
    expect(line).not.toContain('Khách không cần trả thêm');
    wrapper.unmount();
  });

  it.each([
    ['superseded', 'REVISION_REQUESTED', true],
    ['superseded', null, false],
    ['sent', 'OPEN', false],
    ['rejected', 'OPEN', false],
  ])('quote %s with a report %s: a new quote is asked for: %s', async (status, dispute, asksNew) => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/job-test-101') return { data: { data: { ...activeOrder, status: 'EN_ROUTE', pricingMode: 'inspection_required', arrivalVerified: true, faceVerified: true, beforeEvidenceCount: 1,
        quotation: { id: 'q1', status, laborTotal: 100000, partsTotal: 0, items: [{ type: 'LABOR', description: 'Thay tụ', quantity: 1, unitPrice: 100000, lineTotal: 100000 }],
          ...(dispute ? { dispute: { supportCaseId: 's1', caseCode: '#A', status: dispute, conclusionText: null, decidedAt: null } } : {}) } } } };
      return { data: { data: [] } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    const now = wrapper.get('[data-testid="job-now"]').text();
    expect(now.includes('Tạo báo giá cho khách')).toBe(asksNew);
    if (dispute === 'OPEN') {
      expect(now).toContain('Báo giá đang được xem xét');
      expect(wrapper.text()).not.toContain('Gửi lại báo giá khác');
      expect(wrapper.find('[data-testid="quotation-form"]').exists()).toBe(false);
    }
    wrapper.unmount();
  });

  it('receives cash only for a server-attested pending SOLO intent at the server amount', async () => {
    const orderId = '33333333-3333-4333-8333-333333333333';
    const intentId = '11111111-1111-4111-8111-111111111111';
    mockRouteControl.current!.params.id = orderId;
    const intent = { id: intentId, scopeKind: 'SOLO', scopeId: orderId, status: 'pending', grossVnd: 150000, customerDueVnd: 125000, technicianId: 'tech-1', createdAt: '2026-10-29T00:00:00.000Z', receivedAt: null, receiptId: null };
    let currentIntent = intent;
    mockGet.mockImplementation(async (path: string) => {
      if (path === `/service-orders/${orderId}`) return { data: { data: { ...activeOrder, id: orderId, status: 'UNDER_REPAIR', arrivalVerified: true, beforeEvidenceCount: 1, afterEvidenceCount: 1, completionRequestedAt: '2026-10-01T10:00:00Z' } } };
      if (path === `/service-orders/${orderId}/cash-settlement`) return { data: { data: null } };
      if (path === `/finance/cash-intents/SOLO/${orderId}`) return { data: { success: true, statusCode: 200, message: 'Success', data: currentIntent, meta: { cashFirstEnabled: true } } };
      return { data: { data: [] } };
    });
    const received = { ...intent, status: 'received', receivedAt: '2026-10-29T00:01:00.000Z', receiptId: 'receipt-1' };
    mockPost.mockImplementation(async () => {
      currentIntent = received;
      return { data: { success: true, statusCode: 200, message: 'Success', data: received } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('125.000');
    const receive = wrapper.get('[data-testid="job-now"]').findAll('button').find((button) => button.text().includes('Xác nhận đã nhận tiền mặt'));
    expect(receive).toBeDefined();
    await receive!.trigger('click');
    await flushPromises();
    expect(mockPost).toHaveBeenCalledWith(`/finance/cash-intents/SOLO/${orderId}/received`, {
      intentId, commandId: expect.stringMatching(/^[0-9a-f-]{36}$/i), receivedAmountVnd: 125000,
    });
    expect(mockPost).not.toHaveBeenCalledWith(expect.stringContaining('/cash-settlement/declare'), expect.anything());
    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('Đã báo nhận tiền mặt');
    expect(wrapper.get('[data-testid="job-now"]').text()).not.toContain('Đã thanh toán');
    wrapper.unmount();
  });

  it('receives cash once for a server-attested VisitGroup intent and uses its whole-group amount', async () => {
    const orderId = '33333333-3333-4333-8333-333333333333';
    const groupId = '55555555-5555-4555-8555-555555555555';
    const intentId = '11111111-1111-4111-8111-111111111111';
    mockRouteControl.current!.params.id = orderId;
    const intent = { id: intentId, scopeKind: 'VISIT_GROUP', scopeId: groupId, status: 'pending', grossVnd: 300000, customerDueVnd: 250000, technicianId: 'tech-1', createdAt: '2026-10-29T00:00:00.000Z', receivedAt: null, receiptId: null };
    let currentIntent = intent;
    mockGet.mockImplementation(async (path: string) => {
      if (path === `/service-orders/${orderId}`) return { data: { data: { ...activeOrder, id: orderId, status: 'UNDER_REPAIR', visitGroupId: groupId, arrivalVerified: true, beforeEvidenceCount: 1, afterEvidenceCount: 1, completionRequestedAt: '2026-10-01T10:00:00Z' } } };
      if (path === `/service-orders/${orderId}/cash-settlement`) return { data: { data: null } };
      if (path === `/visit-groups/${groupId}/checkout`) return { data: { data: {
        visitGroupId: groupId, total: 300000, waiting: 0, ready: true, paid: false, pendingCash: null,
        devices: [1, 2].map(sequence => ({ sequence, bookingId: `b${sequence}`, deviceLabel: `Thiết bị ${sequence}`, serviceOrderId: null, invoiceId: null, state: 'succeeded', amount: 150000, paid: false })),
      } } };
      if (path === `/finance/cash-intents/VISIT_GROUP/${groupId}`) return { data: { success: true, statusCode: 200, message: 'Success', data: currentIntent, meta: { cashFirstEnabled: true } } };
      return { data: { data: [] } };
    });
    const received = { ...intent, status: 'received', receivedAt: '2026-10-29T00:01:00.000Z', receiptId: 'receipt-1' };
    mockPost.mockImplementation(async () => {
      currentIntent = received;
      return { data: { success: true, statusCode: 200, message: 'Success', data: received } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('250.000');
    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('2 thiết bị');
    await wrapper.get('[data-testid="job-now"]').findAll('button').find(button => button.text().includes('Xác nhận đã nhận tiền mặt'))!.trigger('click');
    await flushPromises();
    expect(mockPost).toHaveBeenCalledWith(`/finance/cash-intents/VISIT_GROUP/${groupId}/received`, {
      intentId, commandId: expect.stringMatching(/^[0-9a-f-]{36}$/i), receivedAmountVnd: 250000,
    });
    expect(mockPost).not.toHaveBeenCalledWith(expect.stringContaining(`/finance/cash-intents/SOLO/${orderId}/received`), expect.anything());
    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('Đã báo nhận tiền mặt');
    expect(wrapper.get('[data-testid="job-now"]').text()).not.toContain('Đã thanh toán');
    wrapper.unmount();
  });

  it('does not show technician cash declaration before the customer creates an intent', async () => {
    const orderId = '33333333-3333-4333-8333-333333333333';
    mockRouteControl.current!.params.id = orderId;
    mockGet.mockImplementation(async (path: string) => {
      if (path === `/service-orders/${orderId}`) return { data: { data: { ...activeOrder, id: orderId, status: 'UNDER_REPAIR', arrivalVerified: true, beforeEvidenceCount: 1, afterEvidenceCount: 1, completionRequestedAt: '2026-10-01T10:00:00Z' } } };
      if (path === `/service-orders/${orderId}/cash-settlement`) return { data: { data: null } };
      if (path === `/finance/cash-intents/SOLO/${orderId}`) return { data: { success: true, statusCode: 200, message: 'Success', data: null, meta: { cashFirstEnabled: true } } };
      return { data: { data: [] } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    const now = wrapper.get('[data-testid="job-now"]');
    expect(now.text()).toContain('Chờ khách tạo yêu cầu tiền mặt');
    expect(now.text()).not.toContain('Khai báo đã thu tiền mặt');
    expect(now.text()).not.toContain('Có thu tiền mặt');
    expect(mockPost).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each([
    ['SOLO', '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444',
      `/finance/funded/solo/33333333-3333-4333-8333-333333333333/cash/reservation`,
      `/finance/funded/solo/33333333-3333-4333-8333-333333333333/cash/declare`],
    ['VISIT_GROUP', '33333333-3333-4333-8333-333333333333', '55555555-5555-4555-8555-555555555555',
      `/finance/funded/visit-groups/55555555-5555-4555-8555-555555555555/cash/reservation`,
      `/finance/funded/visit-groups/55555555-5555-4555-8555-555555555555/cash/declare`],
  ] as const)('declares funded cash with the server due for %s', async (kind, orderId, groupId, reservationRoute, declareRoute) => {
    mockRouteControl.current!.params.id = orderId;
    let pendingCash: Record<string, unknown> | null = null;
    mockGet.mockImplementation(async (path: string) => {
      if (path === `/service-orders/${orderId}`) return { data: { data: {
        ...activeOrder, id: orderId, status: 'UNDER_REPAIR', visitGroupId: kind === 'VISIT_GROUP' ? groupId : undefined,
        arrivalVerified: true, beforeEvidenceCount: 1, afterEvidenceCount: 1, completionRequestedAt: '2026-10-01T10:00:00Z',
      } } };
      if (path === `/service-orders/${orderId}/cash-settlement`) return { data: { data: null } };
      const intentScopeId = kind === 'VISIT_GROUP' ? groupId : orderId;
      if (path === `/finance/cash-intents/${kind}/${intentScopeId}`) return { data: { success: true, statusCode: 200, message: 'Success', data: null, meta: { cashFirstEnabled: false } } };
      if (kind === 'VISIT_GROUP' && path === `/visit-groups/${groupId}/checkout`) return { data: { data: {
        visitGroupId: groupId, total: 300000, waiting: 0, ready: true, paid: false, pendingCash, devices: [],
      } } };
      if (path === reservationRoute) return { data: { success: true, data: {
        voucherReservationId: '66666666-6666-4666-8666-666666666666', customerDueVnd: 125000,
      } } };
      return { data: { data: [] } };
    });
    mockPost.mockImplementation(async (path: string) => {
      if (path === declareRoute && kind === 'VISIT_GROUP') {
        pendingCash = { id: '77777777-7777-4777-8777-777777777777', status: 'pending_confirmation', declaredAmount: 125000 };
      }
      return { data: { success: true, data: {
        id: '77777777-7777-4777-8777-777777777777', status: 'pending_confirmation', declaredAmount: 125000,
      } } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();

    const now = wrapper.get('[data-testid="job-now"]');
    if (kind === 'SOLO') {
      await now.findAll('button').find((button) => button.text().includes('Có thu tiền mặt'))!.trigger('click');
      await wrapper.get('[data-testid="job-now"]').findAll('button')
        .find((button) => button.text().includes('Khai báo đã thu tiền mặt'))!.trigger('click');
    } else {
      await now.findAll('button').find((button) => button.text().includes('Xác nhận tiền mặt'))!.trigger('click');
    }
    await flushPromises();

    expect(mockGet).toHaveBeenCalledWith(reservationRoute);
    expect(mockPost).toHaveBeenCalledWith(declareRoute, {
      declaredAmount: 125000, technicianNotes: '', voucherReservationId: '66666666-6666-4666-8666-666666666666',
    });
    expect(wrapper.get('[data-testid="job-now"]').text()).toContain('Chờ khách xác nhận tiền mặt');
    wrapper.unmount();
  });

  it.each([403, 409, 503])('fails closed when funded cash context returns %i', async (status) => {
    const orderId = '33333333-3333-4333-8333-333333333333';
    mockRouteControl.current!.params.id = orderId;
    mockGet.mockImplementation(async (path: string) => {
      if (path === `/service-orders/${orderId}`) return { data: { data: {
        ...activeOrder, id: orderId, status: 'UNDER_REPAIR', arrivalVerified: true,
        beforeEvidenceCount: 1, afterEvidenceCount: 1, completionRequestedAt: '2026-10-01T10:00:00Z',
      } } };
      if (path === `/service-orders/${orderId}/cash-settlement`) return { data: { data: null } };
      if (path === `/finance/cash-intents/SOLO/${orderId}`) return { data: { success: true, statusCode: 200, message: 'Success', data: null, meta: { cashFirstEnabled: false } } };
      if (path === `/finance/funded/solo/${orderId}/cash/reservation`) throw { response: { status } };
      return { data: { data: [] } };
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    const now = wrapper.get('[data-testid="job-now"]');
    await now.findAll('button').find((button) => button.text().includes('Có thu tiền mặt'))!.trigger('click');
    await wrapper.get('[data-testid="job-now"]').findAll('button')
      .find((button) => button.text().includes('Khai báo đã thu tiền mặt'))!.trigger('click');
    await flushPromises();

    expect(mockPost).not.toHaveBeenCalledWith(expect.stringContaining('/cash-settlement/declare'), expect.anything());
    expect(mockPost).not.toHaveBeenCalledWith(expect.stringContaining('/finance/funded/'), expect.anything());
    expect(wrapper.text()).not.toContain('66666666-6666-4666-8666-666666666666');
    expect(wrapper.text()).not.toContain('Chờ khách xác nhận tiền mặt');
    wrapper.unmount();
  });

  it('does not fall back to gross after an uncertain funded declaration', async () => {
    const orderId = '33333333-3333-4333-8333-333333333333';
    const reservationId = '66666666-6666-4666-8666-666666666666';
    let lookupCount = 0;
    mockRouteControl.current!.params.id = orderId;
    mockGet.mockImplementation(async (path: string) => {
      if (path === `/service-orders/${orderId}`) return { data: { data: {
        ...activeOrder, id: orderId, status: 'UNDER_REPAIR', arrivalVerified: true,
        beforeEvidenceCount: 1, afterEvidenceCount: 1, completionRequestedAt: '2026-10-01T10:00:00Z',
      } } };
      if (path === `/service-orders/${orderId}/cash-settlement`) return { data: { data: null } };
      if (path === `/finance/cash-intents/SOLO/${orderId}`) return { data: { success: true, statusCode: 200, message: 'Success', data: null, meta: { cashFirstEnabled: false } } };
      if (path === `/finance/funded/solo/${orderId}/cash/reservation`) {
        lookupCount += 1;
        if (lookupCount > 1) return { data: { success: true, data: {
          voucherReservationId: null, customerDueVnd: null,
        } } };
        return { data: { success: true, data: { voucherReservationId: reservationId, customerDueVnd: 125000 } } };
      }
      return { data: { data: [] } };
    });
    mockPost.mockRejectedValueOnce({ response: { status: 503 } });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();
    const selectCash = () => wrapper.get('[data-testid="job-now"]').findAll('button')
      .find((button) => button.text().includes('Có thu tiền mặt'))!.trigger('click');
    const declare = () => wrapper.get('[data-testid="job-now"]').findAll('button')
      .find((button) => button.text().includes('Khai báo đã thu tiền mặt'))!.trigger('click');
    await selectCash();
    await declare();
    await flushPromises();
    await declare();
    await flushPromises();

    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost).toHaveBeenCalledWith(`/finance/funded/solo/${orderId}/cash/declare`, {
      declaredAmount: 125000, technicianNotes: '', voucherReservationId: reservationId,
    });
    expect(wrapper.text()).toContain('Chưa xác định được lần khai báo trước');
    wrapper.unmount();
  });

  it('shows a friendly retry when the job cannot be loaded, never a raw error', async () => {
    mockGet.mockRejectedValue({ response: { status: 500, data: { error: { code: 'INTERNAL_ERROR', message: 'QueryFailedError: relation does not exist' } } } });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs } });
    await flushPromises();

    expect(wrapper.text()).toContain('Chưa tải được công việc. Vui lòng thử lại.');
    expect(wrapper.text()).not.toMatch(/INTERNAL_ERROR|QueryFailedError|500/);
    expect(wrapper.findAll('button').some((b) => b.text().includes('Thử lại'))).toBe(true);
    wrapper.unmount();
  });

  it('renders Google Maps navigation and direct phone button on TechnicianJobsPage', async () => {
    mockGet.mockResolvedValueOnce({ data: { data: [activeOrder] } });

    const wrapper = mount(TechnicianJobsPage, { global: { stubs } });
    await flushPromises();

    const mapLink = wrapper.find('a[href*="google.com/maps"]');
    expect(mapLink.exists()).toBe(true);
    expect(mapLink.attributes('href')).toContain('10.7769,106.7009');

    const phoneLink = wrapper.find('a[href^="tel:"]');
    expect(phoneLink.exists()).toBe(true);
    expect(phoneLink.attributes('href')).toBe('tel:0901234567');

    wrapper.unmount();
  });
});
