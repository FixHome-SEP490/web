// Lists that used to stop silently at the server's first 20 rows (PO 12/10/2026):
// each now asks for a page and shows the numbered pager.
import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth';

const { mockGet, mockPost, push } = vi.hoisted(() => ({ mockGet: vi.fn(), mockPost: vi.fn(), push: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/client')>();
  return {
    ...actual,
    default: { get: mockGet, post: mockPost },
  };
});
vi.mock('vue-router', () => ({ useRouter: () => ({ push }), useRoute: () => ({ params: {}, query: {} }) }));
const notifStore = vi.hoisted(() => ({ unreadCount: 2, markAsRead: vi.fn(), markAllAsRead: vi.fn(), fetchUnreadCount: vi.fn() }));
vi.mock('../src/stores/notifications.store', () => ({ useNotificationsStore: () => notifStore }));
vi.mock('../src/stores/chat.store', () => ({
  useChatStore: () => ({ openConversationForBooking: vi.fn(), toggleWidget: vi.fn(), conversations: [] }),
}));

import TechnicianJobsPage from '../src/pages/technician/TechnicianJobsPage.vue';
import CustomerWarrantiesPage from '../src/pages/customer/CustomerWarrantiesPage.vue';
import ConsoleOrdersPage from '../src/pages/console/ConsoleOrdersPage.vue';
import ConsoleCancellationsPage from '../src/pages/console/ConsoleCancellationsPage.vue';
import ServiceAreasPage from '../src/pages/console/ServiceAreasPage.vue';
import CustomerNotificationsPage from '../src/pages/customer/CustomerNotificationsPage.vue';

type Params = Record<string, unknown> & { page?: number; pageSize?: number; status?: string };
const stubs = {
  'router-link': RouterLinkStub,
  RouterLink: RouterLinkStub,
  WarrantyClaimLink: true,
  WarrantyClaimModal: true,
  FhConfirmDialog: true,
};

const order = (id: string, status = 'accepted', extra: Record<string, unknown> = {}) => ({
  id, code: `SO-${id}`, bookingId: `b-${id}`, status, serviceName: `Dịch vụ ${id}`, customerName: 'Khách A',
  customerPhone: '0901234567', addressSummary: '1 Lê Lợi, Quận 1', scheduledAt: '2030-01-01T01:00:00Z',
  laborTotal: 100000, partsTotal: 20000, grandTotal: 120000, paymentStatus: 'unpaid', createdAt: '2030-01-01T00:00:00Z',
  ...extra,
});
const many = (prefix: string, count: number, status = 'accepted') => Array.from({ length: count }, (_, i) => order(`${prefix}${i + 1}`, status));
const listed = (rows: unknown[], total: number) => ({ data: { data: rows, meta: { total } } });
const paramsOf = (url: string) => mockGet.mock.calls.filter(([u]) => u === url).map(([, opts]) => (opts as { params: Params }).params);

beforeEach(() => {
  mockGet.mockReset(); mockPost.mockReset(); push.mockReset();
});

describe('Technician jobs', () => {
  it('asks for 20 jobs a page, keeps the old tabs with their counts, and pages with numbers', async () => {
    mockGet.mockImplementation(async (_url: string, opts: { params: Params }) => {
      const states = (opts.params.statuses as string | undefined) ?? opts.params.status;
      if (opts.params.pageSize === 1) return listed([], { 'accepted,en_route': 3, under_repair: 1, completed: 0 }[states as string] ?? 25);
      if (states === 'accepted,en_route') return listed([order('r1', 'en_route')], 1);
      return listed(opts.params.page === 2 ? many('p2-', 5) : many('p1-', 20), 25);
    });
    const wrapper = mount(TechnicianJobsPage, { global: { stubs } });
    await flushPromises();
    const lists = () => paramsOf('/service-orders/my').filter((p) => p.pageSize === 20);
    expect(lists()).toEqual([{ page: 1, pageSize: 20, excludeVisitGroups: 'true' }]);
    expect(wrapper.findAll('[data-testid^="technician-job-"]')).toHaveLength(20);
    expect(wrapper.get('[data-testid="pagination-summary"]').text()).toBe('1–20 / 25');
    // The tabs as before: "Cần di chuyển" is accepted and en route together; empty tabs show no count.
    const tabs = wrapper.findAll('[role="tab"]').map((t) => t.text().replace(/\s+/g, ' ').trim());
    expect(tabs).toEqual(['Tất cả 25', 'Cần di chuyển 3', 'Đang sửa chữa 1', 'Hoàn thành']);

    await wrapper.get('[data-testid="pagination-page-2"]').trigger('click');
    await flushPromises();
    expect(lists().at(-1)).toEqual({ page: 2, pageSize: 20, excludeVisitGroups: 'true' });
    expect(wrapper.findAll('[data-testid^="technician-job-"]')).toHaveLength(5);

    const tab = wrapper.findAll('[role="tab"]').find((t) => t.text().startsWith('Cần di chuyển'))!;
    await tab.trigger('click');
    await flushPromises();
    expect(lists().at(-1)).toEqual({ page: 1, pageSize: 20, statuses: 'accepted,en_route', excludeVisitGroups: 'true' });
    expect(wrapper.findAll('[data-testid^="technician-job-"]').map((r) => r.attributes('data-testid'))).toEqual(['technician-job-r1']);
    expect(wrapper.find('[data-testid="pagination"]').exists()).toBe(false);
  });

  it('keeps old orders in the server order, as short summaries', async () => {
    mockGet.mockResolvedValue(listed([order('new'), { id: 'old', code: 'SO-OLD', status: 'completed', historical: true, createdAt: '2029-01-01T00:00:00Z' }, order('newer')], 3));
    const wrapper = mount(TechnicianJobsPage, { global: { stubs } });
    await flushPromises();
    const rows = wrapper.findAll('ul > li').map((li) => li.attributes('data-testid'));
    expect(rows).toEqual(['technician-job-new', 'technician-historical-order', 'technician-job-newer']);
  });
});

describe('Customer warranties', () => {
  it('reads ten completed orders a page and the warranties of those orders in one read', async () => {
    const completed = many('c', 10, 'completed');
    const warranty = (id: string) => [{ id: `w-${id}`, startsAt: '2030-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', status: 'active' }];
    mockGet.mockImplementation(async (url: string, opts?: { params: Params }) => {
      if (url === '/service-orders/my') {
        return opts!.params.page === 1 ? listed(completed, 12) : listed([order('c11', 'completed'), order('c12', 'completed')], 12);
      }
      if (url === '/warranties/mine') {
        // Only some orders carry a warranty.
        const ids = String(opts!.params.orderIds).split(',');
        return { data: { data: ids.map((orderId) => ({ orderId, coverages: ['c1', 'c2', 'c11'].includes(orderId) ? warranty(orderId) : [], claims: [] })) } };
      }
      throw new Error(`unexpected read ${url}`);
    });
    const wrapper = mount(CustomerWarrantiesPage, { global: { stubs } });
    await flushPromises();

    expect(paramsOf('/service-orders/my')).toEqual([{ page: 1, pageSize: 10, status: 'completed' }]);
    expect(paramsOf('/warranties/mine')).toEqual([{ orderIds: completed.map((o) => o.id).join(',') }]);
    expect(mockGet.mock.calls.map(([u]) => u as string).filter((u) => u.startsWith('/service-orders/c'))).toEqual([]);
    expect(wrapper.findAll('[data-testid^="warranty-order-"]').map((s) => s.attributes('data-testid'))).toEqual(['warranty-order-c1', 'warranty-order-c2']);
    expect(wrapper.get('[data-testid="pagination-summary"]').text()).toBe('1–10 / 12');

    mockGet.mockClear();
    await wrapper.get('[data-testid="pagination-page-2"]').trigger('click');
    await flushPromises();
    expect(paramsOf('/service-orders/my')).toEqual([{ page: 2, pageSize: 10, status: 'completed' }]);
    expect(paramsOf('/warranties/mine')).toEqual([{ orderIds: 'c11,c12' }]);
    expect(wrapper.findAll('[data-testid^="warranty-order-"]').map((s) => s.attributes('data-testid'))).toEqual(['warranty-order-c11']);
  });

  it('reads order by order, as before, when the page read fails', async () => {
    mockGet.mockImplementation(async (url: string) => {
      if (url === '/service-orders/my') return listed(many('c', 3, 'completed'), 3);
      if (url === '/warranties/mine') throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
      if (url.endsWith('/warranty-claims')) throw new Error('claims down');
      const id = url.split('/')[2];
      return { data: { data: id === 'c2' ? [{ id: 'w-c2', startsAt: '2030-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', status: 'active' }] : [] } };
    });
    const wrapper = mount(CustomerWarrantiesPage, { global: { stubs } });
    await flushPromises();
    expect(mockGet.mock.calls.map(([u]) => u as string).filter((u) => u.endsWith('/warranties'))).toEqual(['/service-orders/c1/warranties', '/service-orders/c2/warranties', '/service-orders/c3/warranties']);
    // A claims error still shows the warranty itself.
    expect(wrapper.findAll('[data-testid^="warranty-order-"]').map((s) => s.attributes('data-testid'))).toEqual(['warranty-order-c2']);
  });

  it('tells a page without warranties apart from no warranty at all', async () => {
    mockGet.mockImplementation(async (url: string) =>
      url === '/service-orders/my' ? listed(many('c', 10, 'completed'), 14) : { data: { data: [] } },
    );
    const wrapper = mount(CustomerWarrantiesPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="warranties-page-empty"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Chưa có đơn nào đang được bảo hành');
    expect(wrapper.find('[data-testid="pagination"]').exists()).toBe(true);
  });

  it('keeps card heights compact by summarizing warranty claims and opening full history in a dialog', async () => {
    mockGet.mockImplementation(async (url: string) => {
      if (url === '/service-orders/my') return listed([order('c1', 'completed'), order('c2', 'completed')], 2);
      if (url === '/warranties/mine') {
        return {
          data: {
            data: [
              {
                orderId: 'c1',
                coverages: [{ id: 'w-c1', startsAt: '2030-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', status: 'active', itemDescription: 'Vệ sinh máy lạnh' }],
                claims: [
                  {
                    id: 'cl-old',
                    serviceOrderId: 'c1',
                    warrantyCoverageId: 'w-c1',
                    status: 'resolved',
                    description: 'Lần 1 đã xử lý',
                    submittedAt: '2030-01-02T00:00:00Z',
                    resolvedAt: '2030-01-03T00:00:00Z',
                  },
                  {
                    id: 'cl-wait',
                    serviceOrderId: 'c1',
                    warrantyCoverageId: 'w-c1',
                    status: 'awaiting_customer',
                    customerResponse: null,
                    description: 'Lần 2 chờ khách xác nhận',
                    submittedAt: '2030-01-04T00:00:00Z',
                  },
                ],
              },
              {
                orderId: 'c2',
                coverages: [{ id: 'w-c2', startsAt: '2030-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', status: 'active' }],
                claims: [],
              },
            ],
          },
        };
      }
      throw new Error(`unexpected read ${url}`);
    });
    const wrapper = mount(CustomerWarrantiesPage, { global: { stubs } });
    await flushPromises();

    const summary = wrapper.get('[data-testid="warranty-claims-summary"]');
    expect(summary.text()).toContain('2 yêu cầu bảo hành');
    expect(summary.text()).toContain('Chờ khách hàng phản hồi');
    expect(wrapper.find('[data-testid="warranty-history-modal"]').exists()).toBe(false);
    expect(wrapper.findAll('warranty-claim-link-stub')).toHaveLength(0);

    // A claim waiting for the customer opens its own page straight away.
    await summary.trigger('click');
    expect(push).toHaveBeenCalledWith('/app/warranties/cl-wait');
    expect(wrapper.find('[data-testid="warranty-history-modal"]').exists()).toBe(false);
  });

  it('opens the list of finished claims, whose rows are links to their pages', async () => {
    mockGet.mockImplementation(async (url: string) => {
      if (url === '/service-orders/my') return listed([order('c1', 'completed')], 1);
      if (url === '/warranties/mine') {
        const done = (id: string) => ({ id, serviceOrderId: 'c1', warrantyCoverageId: 'w-c1', status: 'resolved', description: 'Đã xử lý', submittedAt: '2030-01-02T00:00:00Z', resolvedAt: '2030-01-03T00:00:00Z' });
        return { data: { data: [{ orderId: 'c1', coverages: [{ id: 'w-c1', startsAt: '2030-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', status: 'active', itemDescription: 'Vệ sinh máy lạnh' }], claims: [done('cl-1'), done('cl-2')] }] } };
      }
      throw new Error(`unexpected read ${url}`);
    });
    const wrapper = mount(CustomerWarrantiesPage, { global: { stubs } });
    await flushPromises();
    push.mockClear();
    await wrapper.get('[data-testid="warranty-claims-summary"]').trigger('click');
    expect(push).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="warranty-history-modal"]').findAll('warranty-claim-link-stub')).toHaveLength(2);
  });
});

describe('Console orders', () => {
  it('pages the board on the server, by state and by a search on code, customer and service', async () => {
    vi.useFakeTimers();
    localStorage.clear();
    setActivePinia(createPinia());
    useAuthStore().setAuth('staff-token', { id: 'admin-1', fullName: 'Admin', email: 'admin@fixhome.vn', role: 'ADMIN' } as never);
    try {
      mockGet.mockImplementation(async (url: string, opts: { params: Params }) => {
        if (url === '/services') return { data: { success: true, statusCode: 200, message: 'ok', data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } } };
        return listed(many(`p${opts.params.page}-`, opts.params.page === 3 ? 7 : 20), 47);
      });
      const wrapper = mount(ConsoleOrdersPage, { global: { stubs } });
      await flushPromises();
      expect(paramsOf('/service-orders/board')).toEqual([{ page: 1, pageSize: 20 }]);
      expect(wrapper.get('[data-testid="pagination-summary"]').text()).toBe('1–20 / 47');
      expect(wrapper.text()).toContain('47');

      await wrapper.get('[data-testid="pagination-page-3"]').trigger('click');
      await flushPromises();
      expect(paramsOf('/service-orders/board').at(-1)).toEqual({ page: 3, pageSize: 20 });
      expect(wrapper.findAll('tbody tr')).toHaveLength(7);

      await wrapper.get('select').setValue('COMPLETED');
      await flushPromises();
      expect(paramsOf('/service-orders/board').at(-1)).toEqual({ page: 1, pageSize: 20, status: 'completed' });

      expect(wrapper.get('input[type="search"]').attributes('placeholder')).toBe('Tìm mã đơn, khách hàng, dịch vụ');
      await wrapper.get('input[type="search"]').setValue('nguyen van a');
      await vi.advanceTimersByTimeAsync(400);
      await flushPromises();
      expect(paramsOf('/service-orders/board').at(-1)).toEqual({ page: 1, pageSize: 20, status: 'completed', search: 'nguyen van a' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Console stopped-work status', () => {
  it('shows a server-proven stop instead of the historical under_repair label and leaves active orders unchanged', async () => {
    localStorage.clear();
    setActivePinia(createPinia());
    useAuthStore().setAuth('staff-token', { id: 'admin-1', fullName: 'Admin', email: 'admin@fixhome.vn', role: 'ADMIN' } as never);
    mockGet.mockImplementation(async (url: string) => {
      if (url === '/services') return { data: { success: true, statusCode: 200, message: 'ok', data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } } };
      return listed([
        order('stopped', 'under_repair', { workStopped: true, operationalDisposition: 'STOPPED' }),
        order('active', 'under_repair', { workStopped: false }),
      ], 2);
    });
    const wrapper = mount(ConsoleOrdersPage, { global: { stubs } });
    await flushPromises();
    const rows = wrapper.findAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.find('[data-testid="console-order-stopped"]').text()).toContain('Đã dừng sửa');
    expect(rows[0]!.text()).not.toContain('Đang sửa chữa');
    expect(rows[1]!.find('[data-testid="console-order-stopped"]').exists()).toBe(false);
  });
});

describe('Console cancellations', () => {
  it('asks for a page at a time and shows the pager', async () => {
    const row = (id: string) => ({ id, serviceOrderId: 'o', actor: 'customer', actorUserId: 'u', reason: 'x', stateAtCancel: 'accepted', strikeApplied: false, compensationStatus: 'pending_review', createdAt: '2026-10-01T10:00:00Z', actorName: 'A', orderCode: `FH-${id}` });
    mockGet.mockImplementation(async (_url: string, opts: { params: Params }) =>
      listed(opts.params.page === 1 ? Array.from({ length: 20 }, (_, i) => row(`a${i}`)) : [row('last')], 21),
    );
    const wrapper = mount(ConsoleCancellationsPage, { global: { stubs } });
    await flushPromises();
    expect(paramsOf('/cancellations')).toEqual([{ page: 1, pageSize: 20 }]);
    await wrapper.get('[data-testid="pagination-next"]').trigger('click');
    await flushPromises();
    expect(paramsOf('/cancellations').at(-1)).toEqual({ page: 2, pageSize: 20 });
    expect(wrapper.text()).toContain('FH-last');
  });
});

describe('Console bookings to assign', () => {
  it('pages the loaded list 20 rows at a time and starts again after a filter', async () => {
    const areas = Array.from({ length: 45 }, (_, i) => ({
      id: `a${i}`, provinceCode: i < 30 ? '01' : '79', provinceName: i < 30 ? 'Hà Nội' : 'TP. Hồ Chí Minh',
      districtCode: `D${i}`, districtName: `Quận ${i}`, isActive: true,
    }));
    mockGet.mockResolvedValue({ data: { data: areas } });
    const wrapper = mount(ServiceAreasPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.findAll('tbody tr')).toHaveLength(20);
    expect(wrapper.get('[data-testid="pagination-summary"]').text()).toBe('1–20 / 45');
    await wrapper.get('[data-testid="pagination-page-3"]').trigger('click');
    expect(wrapper.findAll('tbody tr')).toHaveLength(5);

    await wrapper.get('select').setValue('79');
    await flushPromises();
    expect(wrapper.findAll('tbody tr')).toHaveLength(15);
    expect(wrapper.find('[data-testid="pagination"]').exists()).toBe(false);
  });
});

describe('Customer notifications', () => {
  it('reads 20 notifications a page and pages with numbers instead of stopping at 50', async () => {
    const note = (id: string) => ({ id, title: `Thông báo ${id}`, message: 'Nội dung', isRead: true, type: 'ORDER_COMPLETED', createdAt: '2026-10-01T00:00:00Z' });
    mockGet.mockImplementation(async (_url: string, opts: { params: Params }) => ({
      data: { data: opts.params.page === 1 ? Array.from({ length: 20 }, (_, i) => note(`a${i}`)) : [note('z')], meta: { page: opts.params.page, limit: 20, total: 21 } },
    }));
    const wrapper = mount(CustomerNotificationsPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-testid="notifications-header-artwork"]').attributes('src')).toBe('/images/ui/notifications-bell.png');
    expect(paramsOf('/notifications')).toEqual([{ page: 1, limit: 20 }]);
    expect(wrapper.get('[data-testid="pagination-summary"]').text()).toBe('1–20 / 21');
    await wrapper.get('[data-testid="pagination-next"]').trigger('click');
    await flushPromises();
    expect(paramsOf('/notifications').at(-1)).toEqual({ page: 2, limit: 20 });
    expect(wrapper.findAll('[data-testid^="notification-"]').map((n) => n.attributes('data-testid'))).toContain('notification-z');
  });

  it('shows a retry line when the list cannot be read', async () => {
    mockGet.mockRejectedValueOnce(new Error('Request failed with status code 500'));
    const wrapper = mount(CustomerNotificationsPage, { global: { stubs } });
    await flushPromises();
    const error = wrapper.get('[data-testid="notifications-load-error"]');
    expect(error.text()).toContain('Thử lại');
    expect(wrapper.text()).not.toContain('500');
  });

  it('groups notifications by Today, Yesterday, and Earlier while distinguishing unread state', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-02T05:00:00Z')); // 12:00 on 02/10 in Vietnam
    try {
      mockGet.mockResolvedValueOnce({
        data: {
          data: [
            { id: 't1', title: 'Tin hôm nay', message: 'Nội dung mới', isRead: false, type: 'TECHNICIAN_EN_ROUTE', createdAt: '2026-10-02T04:55:00Z' },
            { id: 'y1', title: 'Tin hôm qua', message: 'Nội dung hôm qua', isRead: true, type: 'ORDER_COMPLETED', createdAt: '2026-10-01T05:00:00Z' },
            { id: 'o1', title: 'Tin cũ hơn', message: 'Nội dung cũ', isRead: true, type: 'ADMIN_NOTICE', createdAt: '2026-01-10T08:00:00Z' },
          ],
          meta: { page: 1, limit: 20, total: 3 },
        },
      });
      const wrapper = mount(CustomerNotificationsPage, { global: { stubs } });
      await flushPromises();
      const headings = wrapper.findAll('section h2').map((h) => h.text());
      expect(headings).toEqual(['Hôm nay', 'Hôm qua', 'Trước đó']);
      expect(wrapper.get('[data-testid="notification-t1"]').find('[aria-label="Chưa đọc"]').exists()).toBe(true);
      expect(wrapper.get('[data-testid="notification-y1"]').find('[aria-label="Chưa đọc"]').exists()).toBe(false);
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
