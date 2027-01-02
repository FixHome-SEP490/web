import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';

// Admin (PO 23/12/2026): platform revenue by period, cards, bars and table from one API call, and
// the export of the whole period; the CSV cells never run as a formula in Excel.
const { report } = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock('../src/api/admin-revenue.api', async (original) => ({ ...(await original<object>()), adminRevenueApi: { report } }));
const { toastError, toastSuccess } = vi.hoisted(() => ({ toastError: vi.fn(), toastSuccess: vi.fn() }));
vi.mock('vue-sonner', () => ({ toast: { error: toastError, success: toastSuccess } }));
// The page keeps ?unpaid=1 in the address (PO 26/12/2026); a reactive stand-in for the current route.
const { routeState, replace } = vi.hoisted(() => ({ routeState: { query: {} as Record<string, string> }, replace: vi.fn() }));
vi.mock('vue-router', async (original) => {
  const { reactive } = await import('vue');
  const route = reactive(routeState);
  replace.mockImplementation(async ({ query }: { query: Record<string, string> }) => { route.query = query; });
  return { ...(await original<object>()), useRoute: () => route, useRouter: () => ({ replace }) };
});
import apiClient from '../src/api/client';
import AdminRevenuePage from '../src/pages/console/admin/AdminRevenuePage.vue';
import { csvCell, toCsv } from '../src/utils/csv-export';
import { periodBounds, periodLabel } from '../src/utils/period-presets';
import { consoleNavigation } from '../src/components/console/console-navigation';

const row = (id: string, platformFee: number, extra: Record<string, unknown> = {}) => ({
  orderId: id, code: `FH-${id}`, completedAt: '2026-12-23T03:00:00Z', serviceName: 'Sửa máy giặt', customerName: 'Khách', technicianName: '=HYPERLINK("x")',
  orderValue: 400000, laborTotal: 350000, partsTotal: 50000, commission: platformFee, partsOpsFee: 0, platformFee, technicianNet: 400000 - platformFee, paid: true, ...extra,
});
const summary = { orders: 2, paidOrders: 1, orderValue: 800000, laborTotal: 700000, partsTotal: 100000, commission: 70000, partsOpsFee: 0, platformFee: 70000, technicianNet: 730000, unpaidPlatformFee: 35000 };
const result = (rows: unknown[], page = 1, totalPages = 1) => ({ rows, page, total: 2, totalPages, from: '2026-12-01', to: '2026-12-23', summary, trend: [{ day: '2026-12-22', orders: 1, orderValue: 400000, platformFee: 35000 }, { day: '2026-12-23', orders: 1, orderValue: 400000, platformFee: 35000 }] });

const mountPage = async () => {
  const w = mount(AdminRevenuePage, { global: { stubs: { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub } } });
  await flushPromises();
  return w;
};

describe('Admin platform revenue page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    report.mockResolvedValue(result([row('a', 35000), row('b', 35000, { paid: false })]));
  });

  it('reads this month by default and shows cards, bars and a total row that are the same numbers', async () => {
    const w = await mountPage();
    const month = periodBounds('THIS_MONTH');
    expect(report).toHaveBeenCalledWith({ ...month, page: 1, pageSize: 20 });
    const cards = w.get('[data-testid="revenue-summary"]').text().replace(/\s+/g, ' ');
    for (const piece of ['Lợi nhuận (phí)', '70.000 ₫', 'Phí dịch vụ 70.000 ₫', 'Doanh thu hệ thống', '800.000 ₫', '2 đơn', '730.000 ₫', 'Phí chưa thu', '35.000 ₫', '1 đơn chưa thanh toán']) expect(cards).toContain(piece);
    expect(cards).not.toContain('Doanh thu sàn');
    expect(cards).not.toContain('Giá trị đơn hoàn thành');
    const total = w.get('[data-testid="revenue-total-row"]').text().replace(/\s+/g, ' ');
    expect(total).toContain('Tổng kỳ (2 đơn)');
    expect(total).toContain('Doanh thu hệ thống 800.000 ₫');
    expect(total).toContain('Lợi nhuận (phí) 70.000 ₫');
    expect(w.findAll('th').map((th) => th.text())).toEqual(expect.arrayContaining(['Phí dịch vụ', 'Phí linh kiện', 'Phí (lợi nhuận)', 'Voucher']));
    // An older server sends no voucher numbers: no voucher line, a dash in the column.
    expect(w.find('[data-testid="revenue-voucher"]').exists()).toBe(false);
    expect(w.findAll('[data-testid="revenue-trend"] [title]')).toHaveLength(2);
    expect(w.text()).toContain('FH-a');
    expect(w.text()).toContain('Chưa thanh toán');
  });

  it('changes period from the preset list and refuses a reversed custom range without calling the server', async () => {
    const w = await mountPage();
    await w.get('[data-testid="revenue-period"] select').setValue('TODAY');
    await flushPromises();
    const today = periodBounds('TODAY');
    expect(report).toHaveBeenLastCalledWith({ ...today, page: 1, pageSize: 20 });
    await w.get('[data-testid="revenue-period"] select').setValue('CUSTOM');
    report.mockClear();
    await w.get('[data-testid="revenue-from"]').setValue('2026-12-20');
    await w.get('[data-testid="revenue-from"]').trigger('change');
    await w.get('[data-testid="revenue-to"]').setValue('2026-12-10');
    await w.get('[data-testid="revenue-to"]').trigger('change');
    await flushPromises();
    expect(w.text()).toContain('Ngày bắt đầu phải trước hoặc trùng ngày kết thúc.');
    expect(report.mock.calls.every(([q]) => q.from <= q.to)).toBe(true);
  });

  it('exports every page of the period with the total row, formulas made harmless', async () => {
    const w = await mountPage();
    let csv = '';
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blobs.push(b as Blob); return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    report.mockReset();
    report.mockImplementation(async ({ page }: { page: number }) => result(page === 1 ? [row('a', 35000)] : [row('b', 35000, { paid: false })], page, 2));
    await w.get('[data-testid="revenue-export"]').trigger('click');
    await flushPromises();
    expect(report.mock.calls.map(([q]) => [q.page, q.pageSize])).toEqual([[1, 500], [2, 500]]);
    csv = await blobs[0].text();
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"FH-a"');
    expect(csv).toContain('"FH-b"');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"Doanh thu hệ thống (VNĐ)","Tiền công (VNĐ)","Linh kiện (VNĐ)","Phí dịch vụ (VNĐ)","Phí linh kiện (VNĐ)","Phí - lợi nhuận (VNĐ)","Voucher hệ thống chịu (VNĐ)","Lợi nhuận sau voucher (VNĐ)","Thợ thực nhận (VNĐ)"');
    expect(csv).not.toContain('Doanh thu sàn');
    expect(csv).toContain('"Tổng kỳ","","","","2 đơn",800000,700000,100000,70000,0,70000,"","",730000');
    expect(toastSuccess).toHaveBeenCalledWith('Đã xuất 2 đơn (CSV).');
  });

  it('shows the kept guarantee share on its own line, only above 0, even with no completed order', async () => {
    let w = await mountPage();
    expect(w.find('[data-testid="revenue-guarantee-share"]').exists()).toBe(false);
    w.unmount();
    report.mockResolvedValue({ ...result([]), total: 0, summary: { ...summary, orders: 0, platformFee: 0, guaranteePlatformShare: 6100 } });
    w = await mountPage();
    expect(w.get('[data-testid="revenue-guarantee-share"]').text()).toContain('6.100 ₫');
    expect(w.get('[data-testid="revenue-summary"]').text()).not.toContain('6.100 ₫');
    w.unmount();
  });

  it('reads the kept guarantee share from the server, 0 on an older backend', async () => {
    const { adminRevenueApi } = await vi.importActual<typeof import('../src/api/admin-revenue.api')>('../src/api/admin-revenue.api');
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { data: [], meta: { summary: { platformFee: 7, guaranteePlatformShare: '5000' } } } });
    expect((await adminRevenueApi.report({})).summary).toMatchObject({ platformFee: 7, guaranteePlatformShare: 5000 });
    get.mockResolvedValue({ data: { data: [], meta: { summary: { platformFee: 7 } } } });
    expect((await adminRevenueApi.report({})).summary.guaranteePlatformShare).toBe(0);
    get.mockRestore();
  });

  it('is listed for the admin under Tài chính, not for the service manager', () => {
    const finance = consoleNavigation('ADMIN').find((g) => g.group === 'Tài chính')!;
    expect(finance.items[0]).toMatchObject({ label: 'Doanh thu, lợi nhuận', path: '/console/admin/revenue' });
    expect(consoleNavigation('SERVICE_MANAGER').flatMap((g) => g.items).some((i) => i.path === '/console/admin/revenue')).toBe(false);
  });
});

describe('Admin revenue: profit, vouchers and uncollected fees (PO 26/12/2026)', () => {
  const full = { ...summary, unpaidCommission: 30000, unpaidPartsOpsFee: 5000, unpaidOrders: 1, voucherSubsidy: 20000, platformProfit: 50000 };
  beforeEach(() => {
    vi.clearAllMocks();
    routeState.query = {};
    report.mockResolvedValue({ ...result([row('a', 35000, { voucherSubsidy: 20000, platformProfit: 15000 }), row('b', 35000, { paid: false, voucherSubsidy: 0, platformProfit: 35000 })]), summary: full });
  });

  it('shows the vouchers the platform paid and profit after them, in cards, column, total row and file', async () => {
    const w = await mountPage();
    const voucher = w.get('[data-testid="revenue-voucher"]').text().replace(/\s+/g, ' ');
    expect(voucher).toContain('Voucher hệ thống chịu 20.000 ₫');
    expect(voucher).toContain('Lợi nhuận sau voucher 50.000 ₫');
    expect(w.get('[data-testid="revenue-total-row"]').text().replace(/\s+/g, ' ')).toContain('Sau voucher 50.000 ₫');
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blobs.push(b as Blob); return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    await w.get('[data-testid="revenue-export"]').trigger('click');
    await flushPromises();
    const csv = await blobs[0].text();
    expect(csv).toContain('"Tổng kỳ","","","","2 đơn",800000,700000,100000,70000,0,70000,20000,50000,730000');
    expect(csv).not.toContain('Chỉ đơn chưa thu phí');
  });

  it('bug 473: the profit card opens where the profit comes from, the parts fee on its own line', async () => {
    report.mockResolvedValue({ ...result([]), summary: { ...full, commission: 70000, partsOpsFee: 4500, platformFee: 74500, platformProfit: 54500 } });
    const w = await mountPage();
    expect(w.find('[data-testid="revenue-profit-detail"]').exists()).toBe(false);
    await w.get('[data-testid="revenue-profit-card"]').trigger('click');
    const lines = w.get('[data-testid="revenue-profit-detail"]').findAll('div').map((d) => d.findAll('dt, dd').map((c) => c.text()));
    expect(lines).toEqual([
      ['Phí dịch vụ (trên tiền công)', '70.000 ₫'],
      ['Phí linh kiện (trên tiền linh kiện thợ mua)', '4.500 ₫'],
      ['Lợi nhuận (phí)', '74.500 ₫'],
      ['Voucher hệ thống chịu', '−20.000 ₫'],
      ['Lợi nhuận sau voucher', '54.500 ₫'],
    ]);
    await w.get('[data-testid="revenue-profit-card"]').trigger('click');
    expect(w.find('[data-testid="revenue-profit-detail"]').exists()).toBe(false);
    // The dashboard card opens the page with the detail already shown.
    routeState.query = { profit: '1' };
    expect((await mountPage()).find('[data-testid="revenue-profit-detail"]').exists()).toBe(true);
  });

  it('splits the uncollected fees per fee and opens the orders whose fees are not collected', async () => {
    const w = await mountPage();
    const card = w.get('[data-testid="revenue-unpaid-card"]');
    expect(card.text().replace(/\s+/g, ' ')).toContain('Phí dịch vụ 30.000 ₫ · phí linh kiện 5.000 ₫ · 1 đơn');
    expect(w.find('[data-testid="revenue-unpaid-filter"]').exists()).toBe(false);
    await card.trigger('click');
    await flushPromises();
    expect(report).toHaveBeenLastCalledWith({ ...periodBounds('THIS_MONTH'), page: 1, pageSize: 20, unpaid: true });
    expect(replace).toHaveBeenLastCalledWith({ query: { unpaid: '1' } });
    expect(w.get('[data-testid="revenue-unpaid-filter"]').text()).toContain('Đang xem đơn chưa thu phí');
    // Who owes which fee stays on screen at every width in this view.
    const heads = w.findAll('th');
    for (const label of ['Kỹ thuật viên', 'Phí dịch vụ', 'Phí linh kiện']) {
      expect(heads.find((th) => th.text() === label)?.classes().some((c) => c.startsWith('hidden'))).toBe(false);
    }
    await w.get('[data-testid="revenue-unpaid-clear"]').trigger('click');
    await flushPromises();
    expect(report).toHaveBeenLastCalledWith({ ...periodBounds('THIS_MONTH'), page: 1, pageSize: 20 });
    expect(replace).toHaveBeenLastCalledWith({ query: {} });
    expect(w.find('[data-testid="revenue-unpaid-filter"]').exists()).toBe(false);
  });

  it('opens straight on the unpaid view from ?unpaid=1 and exports only those orders', async () => {
    routeState.query = { unpaid: '1' };
    const w = await mountPage();
    expect(report).toHaveBeenCalledWith({ ...periodBounds('THIS_MONTH'), page: 1, pageSize: 20, unpaid: true });
    expect(w.find('[data-testid="revenue-unpaid-filter"]').exists()).toBe(true);
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blobs.push(b as Blob); return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    await w.get('[data-testid="revenue-export"]').trigger('click');
    await flushPromises();
    expect(report).toHaveBeenLastCalledWith({ ...periodBounds('THIS_MONTH'), page: 1, pageSize: 500, unpaid: true });
    const csv = await blobs[0].text();
    expect(csv).toContain('Chỉ đơn chưa thu phí');
    // The unpaid file totals its own rows, not the whole period.
    expect(csv).toContain('"Tổng 2 đơn chưa thu phí","","","","",800000,700000,100000,70000,0,70000,20000,50000,730000,""');
  });

  it('sends unpaid only when on and reads the new fields, null on an older server', async () => {
    const { adminRevenueApi } = await vi.importActual<typeof import('../src/api/admin-revenue.api')>('../src/api/admin-revenue.api');
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {
      data: [{ ...row('a', 35000), voucherSubsidy: '20000', platformProfit: 15000 }],
      meta: { unpaidOnly: true, summary: { platformFee: 7, unpaidCommission: '30000', unpaidPartsOpsFee: 0, unpaidOrders: 2, voucherSubsidy: 20000, platformProfit: 'x' } },
    } });
    const fresh = await adminRevenueApi.report({ from: '2026-12-01', unpaid: true });
    expect(get).toHaveBeenLastCalledWith('/admin/revenue', { params: { from: '2026-12-01', unpaid: true } });
    expect(fresh.unpaidOnly).toBe(true);
    expect(fresh.summary).toMatchObject({ unpaidCommission: 30000, unpaidPartsOpsFee: 0, unpaidOrders: 2, voucherSubsidy: 20000, platformProfit: null });
    expect(fresh.rows[0]).toMatchObject({ voucherSubsidy: 20000, platformProfit: 15000 });
    get.mockResolvedValue({ data: { data: [row('a', 35000)], meta: { summary: { platformFee: 7 } } } });
    const old = await adminRevenueApi.report({ unpaid: false });
    expect(get).toHaveBeenLastCalledWith('/admin/revenue', { params: {} });
    expect(old.unpaidOnly).toBe(false);
    expect(old.summary).toMatchObject({ unpaidCommission: null, unpaidPartsOpsFee: null, unpaidOrders: null, voucherSubsidy: null, platformProfit: null });
    expect(old.rows[0]).toMatchObject({ voucherSubsidy: null, platformProfit: null });
    get.mockRestore();
  });
});

describe('CSV and period helpers (PO 23/12/2026)', () => {
  it('quotes text, keeps numbers raw and stops formulas', () => {
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell(1200)).toBe('1200');
    expect(csvCell(null)).toBe('');
    for (const bad of ['=1+1', '+84', '-2', '@SUM(A1)']) expect(csvCell(bad).startsWith(`"'`)).toBe(true);
    expect(toCsv([['x', 1], ['y']])).toBe('\uFEFF"x",1\r\n"y"');
  });

  it('builds Vietnam-day periods', () => {
    expect(periodBounds('THIS_MONTH', '2026-12-23')).toEqual({ from: '2026-12-01', to: '2026-12-23' });
    expect(periodBounds('LAST_MONTH', '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(periodBounds('LAST_MONTH', '2028-03-05')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(periodBounds('7_DAYS', '2026-12-03')).toEqual({ from: '2026-11-27', to: '2026-12-03' });
    expect(periodBounds('THIS_YEAR', '2026-12-23')).toEqual({ from: '2026-01-01', to: '2026-12-23' });
    expect(periodLabel('2026-12-01', '2026-12-23')).toBe('01/12/2026 – 23/12/2026');
  });
});

describe('Admin revenue table fits 1366 (30/12/2026)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    report.mockResolvedValue(result([row('a', 35000)]));
  });

  it('shows the completion time only from 2xl and keeps the payment column', async () => {
    const w = await mountPage();
    const th = (label: string) => w.findAll('th').find((h) => h.text().trim() === label);
    expect(th('Hoàn thành')?.classes()).toContain('2xl:table-cell');
    expect(th('Thanh toán')?.classes() ?? []).not.toContain('hidden');
  });
});
