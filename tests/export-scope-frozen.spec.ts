import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// P1-08 (30/12/2026): an export keeps the period and filters it was started with, on every page, in its words and
// in its file name, even when the page changes meanwhile.
const { report, listDues, listWithdrawals, listRefusals } = vi.hoisted(() => ({ report: vi.fn(), listDues: vi.fn(), listWithdrawals: vi.fn(), listRefusals: vi.fn() }));
vi.mock('../src/api/admin-revenue.api', async (original) => ({ ...(await original<object>()), adminRevenueApi: { report } }));
vi.mock('../src/api/admin-platform-dues.api', async (original) => ({ ...(await original<object>()), platformDuesApi: { listDues } }));
vi.mock('../src/api/quote-refusals.api', async (original) => ({ ...(await original<object>()), quoteRefusalsApi: { list: listRefusals } }));
vi.mock('../src/api/service-areas.api', () => ({ serviceAreasApi: { getServiceAreas: vi.fn(async () => []) } }));
vi.mock('../src/api/wallet.api', () => ({ walletApi: {
  listWithdrawals,
  listWallets: vi.fn(async () => ({ data: [], meta: { total: 0, totalPages: 1 } })),
  getPayoutOverview: vi.fn(async () => { throw new Error('not needed'); }),
  getWalletConfig: vi.fn(async () => { throw new Error('not needed'); }),
} }));
const { toastError, toastSuccess } = vi.hoisted(() => ({ toastError: vi.fn(), toastSuccess: vi.fn() }));
vi.mock('vue-sonner', () => ({ toast: { error: toastError, success: toastSuccess } }));
import AdminRevenuePage from '../src/pages/console/admin/AdminRevenuePage.vue';
import AdminPlatformDuesPage from '../src/pages/console/admin/AdminPlatformDuesPage.vue';
import ConsoleWalletsPage from '../src/pages/console/ConsoleWalletsPage.vue';
import QuoteRefusalsReport from '../src/components/console/QuoteRefusalsReport.vue';
import { useAuthStore } from '../src/stores/auth';
import { periodBounds, periodLabel } from '../src/utils/period-presets';
import { captureDownloads, deferred } from './support/csv';

const stubs = { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub };
const month = periodBounds('THIS_MONTH');
const last = periodBounds('LAST_MONTH');
const texts = (rows: { value: string }[][]) => rows.flat().map((c) => c.value).join('|');

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
});
afterEach(() => vi.restoreAllMocks());

describe('revenue export', () => {
  const summaryOf = (orders: number) => ({ orders, paidOrders: 0, orderValue: orders * 1000, laborTotal: 0, partsTotal: 0, commission: 0, partsOpsFee: 0, platformFee: orders, technicianNet: 0, unpaidPlatformFee: 0 });
  const row = (id: string) => ({ orderId: id, code: `FH-${id}`, completedAt: null, serviceName: 'Sửa', customerName: 'K', technicianName: 'T', orderValue: 1000, laborTotal: 0, partsTotal: 0, commission: 0, partsOpsFee: 0, platformFee: 1, technicianNet: 0, paid: true });
  const answer = (q: { from: string }, page: number, totalPages: number) => {
    const key = q.from === month.from ? 'A' : 'B';
    return { rows: [row(`${key}${page}`)], page, total: totalPages, totalPages, from: '', to: '', trend: [], summary: summaryOf(key === 'A' ? 7 : 99) };
  };
  const open = async () => {
    report.mockImplementation(async (q: { from: string; page: number }) => answer(q, q.page, 1));
    const w = mount(AdminRevenuePage, { global: { stubs } });
    await flushPromises();
    return w;
  };

  it.each([[1], [2]])('of %i page(s) stays on period A when the page moves to period B', async (pages) => {
    const w = await open();
    const downloads = captureDownloads();
    const slow = deferred<void>();
    report.mockImplementation(async (q: { from: string; page: number; pageSize: number }) => {
      if (q.pageSize === 500 && q.page === 1) await slow.promise;
      return answer(q, q.page, q.pageSize === 500 ? pages : 1);
    });
    await w.get('[data-testid="revenue-export"]').trigger('click');
    await w.get('[data-testid="revenue-period"] select').setValue('LAST_MONTH');
    await w.get('[data-testid="revenue-unpaid-card"]').trigger('click');
    await flushPromises();
    slow.resolve();
    await flushPromises();

    const calls = report.mock.calls.map(([q]) => q).filter((q) => q.pageSize === 500);
    expect(calls).toEqual(Array.from({ length: pages }, (_, i) => ({ ...month, page: i + 1, pageSize: 500 })));
    expect(downloads.files.map((f) => f.name)).toEqual([`fixhome-doanh-thu-${month.from}_${month.to}.csv`]);
    const rows = await downloads.rows();
    expect(rows[0][1].value).toBe(`Kỳ: ${periodLabel(month.from, month.to)}`);
    expect(texts(rows)).not.toContain('Chỉ đơn chưa thu phí');
    expect(texts(rows)).not.toContain('FH-B');
    const total = rows[rows.length - 1].map((c) => c.value);
    expect(total.slice(0, 6)).toEqual(['Tổng kỳ', '', '', '', '7 đơn', '7000']);
    w.unmount();
  });

  it('makes no file when a later page fails or the period has become empty', async () => {
    const w = await open();
    const downloads = captureDownloads();
    report.mockImplementation(async (q: { from: string; page: number }) => { if (q.page === 2) throw new Error('down'); return answer(q, q.page, 2); });
    await w.get('[data-testid="revenue-export"]').trigger('click');
    await flushPromises();
    expect(downloads.files).toHaveLength(0);
    expect(toastError).toHaveBeenCalledTimes(1);
    report.mockImplementation(async (q: { from: string }) => ({ ...answer(q, 1, 1), rows: [], total: 0, totalPages: 0 }));
    await w.get('[data-testid="revenue-export"]').trigger('click');
    await flushPromises();
    expect(downloads.files).toHaveLength(0);
    expect(toastError).toHaveBeenLastCalledWith('Không có đơn hoàn thành trong kỳ để xuất file.');
    w.unmount();
  });

  it('says how many orders were left out of a file that reached the limit', async () => {
    const w = await open();
    const downloads = captureDownloads();
    report.mockImplementation(async (q: { from: string; page: number }) => ({ ...answer(q, q.page, 50), total: 50 }));
    await w.get('[data-testid="revenue-export"]').trigger('click');
    await flushPromises();
    expect(downloads.files).toHaveLength(1);
    expect(toastSuccess).toHaveBeenCalledWith('Đã xuất 20 trên 50 đơn. Thu hẹp kỳ để xuất phần còn lại.');
    w.unmount();
  });
});

describe('the other exports of the shared helper', () => {
  it('platform dues keep period and status', async () => {
    const due = { id: 'd', invoiceId: 'i', serviceOrderId: 'o', orderCode: 'FH-1', technicianId: 't', technicianName: 'Thợ', laborTotalSnapshot: 1, fixHomePartsTotalSnapshot: 0, commissionRateSnapshot: 0.1, commissionAmountSnapshot: 1, partsFeeSnapshot: 0, dueAmount: 1, status: 'PENDING', settledAt: null };
    listDues.mockResolvedValue({ data: [due], meta: { page: 1, limit: 100, total: 1, totalPages: 1 } });
    const w = mount(AdminPlatformDuesPage, { global: { stubs } });
    await flushPromises();
    await w.get('[data-testid="period-filter"] select').setValue('THIS_MONTH');
    await flushPromises();
    const downloads = captureDownloads();
    const slow = deferred<void>();
    listDues.mockImplementation(async (q: { page: number; limit: number }) => {
      if (q.limit === 100 && q.page === 1) await slow.promise;
      return { data: [due], meta: { page: q.page, limit: q.limit, total: 2, totalPages: 2 } };
    });
    listDues.mockClear();
    await w.get('[data-testid="dues-export"]').trigger('click');
    await w.get('[data-testid="period-filter"] select').setValue('LAST_MONTH');
    await flushPromises();
    slow.resolve();
    await flushPromises();
    for (const [q] of listDues.mock.calls.filter(([c]) => c.limit === 100)) expect(q).toMatchObject(month);
    expect(downloads.files[0].name).toBe(`fixhome-cong-no-nen-tang-${month.from}_${month.to}.csv`);
    expect((await downloads.rows())[0][1].value).toBe(`Kỳ: ${periodLabel(month.from, month.to)}`);
    expect(last.from).not.toBe(month.from);
    w.unmount();
  });

  it('technician withdrawals keep the period', async () => {
    useAuthStore().setAuth('token', { id: 'a', fullName: 'Quản Trị', email: 'a@example.test', role: 'ADMIN' } as never);
    const item = { id: 'w', technicianId: 't', amount: 10_000, bankName: 'NH', bankAccountName: 'THO', status: 'PENDING', requestedAt: '2026-12-20T00:00:00Z', technician: { id: 't', fullName: 'Thợ', phoneNumber: '0901234567' } };
    listWithdrawals.mockResolvedValue({ data: [item], meta: { total: 1, totalPages: 1 } });
    const w = mount(ConsoleWalletsPage, { global: { stubs: { RouterLink: true } } });
    await flushPromises();
    await w.findAll('button').find((b) => b.text().includes('Yêu cầu rút tiền'))!.trigger('click');
    await flushPromises();
    await w.get('[data-testid="period-filter"] select').setValue('THIS_MONTH');
    await flushPromises();
    const downloads = captureDownloads();
    const slow = deferred<void>();
    listWithdrawals.mockImplementation(async (q: { page: number; limit: number }) => {
      if (q.limit === 100 && q.page === 1) await slow.promise;
      return { data: [item], meta: { total: 2, totalPages: 2 } };
    });
    listWithdrawals.mockClear();
    await w.get('[data-testid="withdrawals-export"]').trigger('click');
    await w.get('[data-testid="period-filter"] select').setValue('LAST_MONTH');
    await flushPromises();
    slow.resolve();
    await flushPromises();
    for (const [q] of listWithdrawals.mock.calls.filter(([c]) => c.limit === 100)) expect(q).toMatchObject(month);
    expect(downloads.files[0].name).toBe(`fixhome-rut-tien-tho-${month.from}_${month.to}.csv`);
    const rows = await downloads.rows();
    expect(rows[0][1].value).toBe(`Kỳ: ${periodLabel(month.from, month.to)}`);
    expect(rows[3].slice(0, 3)).toEqual([{ value: 'Thợ', quoted: true }, { value: "'0901234567", quoted: true }, { value: '10000', quoted: false }]);
    w.unmount();
  });

  it('refused quotations keep the flagged filter on every page', async () => {
    const row = { technicianId: 't', name: 'Thợ', quotations: 1, refused: 0, refusalRate: 0, inspectionFeesPaid: null, flagged: false };
    listRefusals.mockResolvedValue({ days: 30, thresholds: null, rows: [row], total: 150 });
    const w = mount(QuoteRefusalsReport, { props: { canExport: true }, global: { stubs } });
    await flushPromises();
    captureDownloads();
    const slow = deferred<void>();
    listRefusals.mockImplementation(async (q: { page: number; limit: number }) => {
      if (q.limit === 100 && q.page === 1) await slow.promise;
      return { days: 30, thresholds: null, rows: [row], total: 150 };
    });
    listRefusals.mockClear();
    await w.get('[data-testid="quote-refusals-export"]').trigger('click');
    await w.get('[data-testid="quote-refusals-flagged"]').setValue(true);
    await flushPromises();
    slow.resolve();
    await flushPromises();
    const calls = listRefusals.mock.calls.map(([q]) => q).filter((q) => q.limit === 100);
    expect(calls.map((q) => [q.page, q.flaggedOnly])).toEqual([[1, false], [2, false]]);
    w.unmount();
  });
});
