import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// P2-05 (30/12/2026): the orders file describes the filters and the person of the moment it was asked for.
const { getConsoleOrdersBoardPage } = vi.hoisted(() => ({ getConsoleOrdersBoardPage: vi.fn() }));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { getConsoleOrdersBoardPage } }));
vi.mock('../src/api/dashboard.api', () => ({ dashboardApi: { getOperational: vi.fn(async () => ({ ordersByStatus: [] })) } }));
vi.mock('../src/api/catalog.api', () => ({ catalogApi: { getServices: vi.fn(async () => ({ data: [], meta: { totalPages: 1 } })) } }));
import { createMemoryHistory, createRouter } from 'vue-router';
import ConsoleOrdersPage from '../src/pages/console/ConsoleOrdersPage.vue';
import { useAuthStore } from '../src/stores/auth';
import { captureDownloads, deferred } from './support/csv';

const order = (id: string) => ({
  id, code: `FH-${id}`, bookingId: 'b1', serviceName: 'Sửa máy giặt', customerName: 'Khách A', customerPhone: '0901234578', addressSummary: 'Quận 1',
  scheduledAt: '2026-12-10T03:00:00Z', createdAt: '2026-12-10T02:00:00Z', status: 'COMPLETED', laborTotal: 1, partsTotal: 0, grandTotal: 1, paymentStatus: 'PAID',
});
const EXPORT_SIZE = 100;
const exportCalls = () => getConsoleOrdersBoardPage.mock.calls.filter((c) => c[1] === EXPORT_SIZE);

async function openPage(url: string) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/orders', component: ConsoleOrdersPage }, { path: '/:rest(.*)', component: { template: '<i />' } }] });
  await router.push(url);
  const w = mount(ConsoleOrdersPage, { global: { plugins: [router], stubs: { RouterLink: RouterLinkStub } } });
  await flushPromises();
  return { w, router, exportButton: () => w.findAll('button').find((b) => b.text().includes('Xuất dữ liệu') || b.text().includes('Đang xuất')) };
}
const signIn = (role: string, fullName: string) => useAuthStore().setAuth('token', { id: 'u1', fullName, email: 'u@example.test', role } as never);

describe('orders export scope', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    getConsoleOrdersBoardPage.mockResolvedValue({ items: [order('A')], total: 1, page: 1, pageSize: 20 });
  });
  afterEach(() => vi.restoreAllMocks());

  it('keeps the rows, every page and the description on the filters of the start when they change meanwhile', async () => {
    signIn('SERVICE_MANAGER', 'Trần Thị Bình');
    const { w, router, exportButton } = await openPage('/console/orders?status=COMPLETED&q=m%C3%A1y%20gi%E1%BA%B7t,%20%22A%22&dateField=scheduledAt&from=2026-12-01&to=2026-12-15');
    const downloads = captureDownloads();
    const first = deferred<unknown>();
    getConsoleOrdersBoardPage.mockImplementation(async (page: number, size: number) => {
      if (size !== EXPORT_SIZE) return { items: [order('B')], total: 1, page: 1, pageSize: 20 };
      return page === 1 ? first.promise : { items: [order('A2')], total: 150, page, pageSize: size };
    });
    await exportButton()!.trigger('click');
    await router.push('/console/orders?status=CANCELLED&q=khac&from=2026-11-01&to=2026-11-02');
    await flushPromises();
    first.resolve({ items: [order('A1')], total: 150, page: 1, pageSize: EXPORT_SIZE });
    await flushPromises();

    expect(exportCalls().map((c) => c[0])).toEqual([1, 2]);
    for (const call of exportCalls()) {
      expect(call[2]).toMatchObject({ status: 'COMPLETED', search: 'máy giặt, "A"', dateField: 'scheduledAt', dateFrom: '2026-12-01', dateTo: '2026-12-15' });
    }
    const rows = await downloads.rows();
    const about = rows.slice(0, 3).flat().map((c) => c.value);
    expect(about).toEqual(expect.arrayContaining([
      'Người xuất: Trần Thị Bình (Quản lý dịch vụ)', 'Bộ lọc: Trạng thái: Hoàn thành', 'Tìm kiếm: máy giặt, "A"',
      'Mốc thời gian: Theo lịch hẹn', 'Khoảng thời gian: 01/12/2026 – 15/12/2026',
    ]));
    expect(about.join('|')).not.toContain('Quản trị viên');
    expect(rows.map((r) => r[1]?.value).filter((v) => v?.startsWith('FH-'))).toEqual(['FH-A1', 'FH-A2']);
    w.unmount();
  });

  it('names an Admin, and says when no search or period was chosen', async () => {
    signIn('ADMIN', 'Lê Văn An');
    const { w, exportButton } = await openPage('/console/orders');
    const downloads = captureDownloads();
    await exportButton()!.trigger('click');
    await flushPromises();
    const about = (await downloads.rows()).slice(0, 3).flat().map((c) => c.value);
    expect(about).toEqual(expect.arrayContaining(['Người xuất: Lê Văn An (Quản trị viên)', 'Tìm kiếm: Không có', 'Khoảng thời gian: Tất cả thời gian']));
    w.unmount();
  });

  it('never exports from the phone lookup', async () => {
    signIn('SERVICE_MANAGER', 'Trần Thị Bình');
    const { w, exportButton } = await openPage('/console/orders?smode=phone');
    const downloads = captureDownloads();
    await exportButton()?.trigger('click');
    await flushPromises();
    expect(exportCalls()).toHaveLength(0);
    expect(downloads.files).toHaveLength(0);
    w.unmount();
  });
});
