import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';

// Admin (PO 23/12/2026): the dashboard strip reads the same revenue API as the revenue page, and the
// platform dues list filters and exports by period with a total row equal to its rows.
const { report, listDues } = vi.hoisted(() => ({ report: vi.fn(), listDues: vi.fn() }));
vi.mock('../src/api/admin-revenue.api', async (original) => ({ ...(await original<object>()), adminRevenueApi: { report } }));
vi.mock('../src/api/admin-platform-dues.api', async (original) => ({ ...(await original<object>()), platformDuesApi: { listDues } }));
const { toastError, toastSuccess } = vi.hoisted(() => ({ toastError: vi.fn(), toastSuccess: vi.fn() }));
vi.mock('vue-sonner', () => ({ toast: { error: toastError, success: toastSuccess } }));
import AdminRevenueStrip from '../src/components/console/AdminRevenueStrip.vue';
import AdminPlatformDuesPage from '../src/pages/console/admin/AdminPlatformDuesPage.vue';
import { periodBounds } from '../src/utils/period-presets';

const stubs = { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub };
const summary = { orders: 3, paidOrders: 2, orderValue: 900000, laborTotal: 800000, partsTotal: 100000, commission: 90000, partsOpsFee: 5000, platformFee: 95000, technicianNet: 805000, unpaidPlatformFee: 30000 };
const due = (id: string, dueAmount: number) => ({
  id, invoiceId: `inv-${id}`, serviceOrderId: `order-${id}`, orderCode: `FH-${id}`, technicianId: `tech-${id}`, technicianName: `Thợ ${id}`,
  laborTotalSnapshot: dueAmount * 10, fixHomePartsTotalSnapshot: 0,
  commissionRateSnapshot: 0.1, commissionAmountSnapshot: dueAmount, partsFeeSnapshot: 0, dueAmount, status: 'PENDING', settledAt: null,
});
const page = (rows: unknown[], p: number, totalPages: number, total: number) => ({ data: rows, meta: { page: p, limit: 100, total, totalPages } });

describe('Admin dashboard revenue strip', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows this month from the revenue API with one row read', async () => {
    report.mockResolvedValue({ rows: [], page: 1, total: 3, totalPages: 3, from: '', to: '', summary, trend: [] });
    const w = mount(AdminRevenueStrip, { global: { stubs } });
    await flushPromises();
    expect(report).toHaveBeenCalledWith({ ...periodBounds('THIS_MONTH'), page: 1, pageSize: 1 });
    const text = w.get('[data-testid="dashboard-revenue"]').text().replace(/\s+/g, ' ');
    for (const piece of ['Lợi nhuận (phí)', '95.000 ₫', 'Phí dịch vụ 90.000 ₫ · phí linh kiện 5.000 ₫', 'Doanh thu hệ thống', '900.000 ₫', '3 đơn', 'Phí chưa thu', '30.000 ₫', '1 đơn chưa thanh toán']) expect(text).toContain(piece);
    for (const old of ['Doanh thu sàn', 'Giá trị đơn hoàn thành', 'Doanh thu chưa thu', 'Hoa hồng']) expect(text).not.toContain(old);
    // An older server sends no voucher numbers: the profit card stays as it was.
    expect(text).not.toContain('sau voucher');
    expect(w.findAllComponents(RouterLinkStub)[0].props('to')).toBe('/console/admin/revenue');
    // PO 26/12/2026: the uncollected fees card opens the revenue page on those orders.
    expect(w.findAllComponents(RouterLinkStub)[2].props('to')).toEqual({ path: '/console/admin/revenue', query: { unpaid: '1' } });
    // Bug 473 (PO 30/12/2026): the profit card opens the page with where the profit comes from.
    expect(w.findAllComponents(RouterLinkStub)[1].props('to')).toEqual({ path: '/console/admin/revenue', query: { profit: '1' } });
  });

  it('shows profit after vouchers and the uncollected fees per fee when the server sends them (PO 26/12/2026)', async () => {
    report.mockResolvedValue({
      rows: [], page: 1, total: 3, totalPages: 3, from: '', to: '', trend: [],
      summary: { ...summary, unpaidCommission: 25000, unpaidPartsOpsFee: 5000, unpaidOrders: 2, voucherSubsidy: 15000, platformProfit: 80000 },
    });
    const w = mount(AdminRevenueStrip, { global: { stubs } });
    await flushPromises();
    expect(w.findAll('[data-stat-card]')).toHaveLength(3);
    expect(w.get('[data-testid="dashboard-revenue-profit"]').text().replace(/\s+/g, ' ')).toContain('Phí dịch vụ 90.000 ₫ · phí linh kiện 5.000 ₫ · sau voucher 80.000 ₫');
    expect(w.get('[data-testid="dashboard-revenue-unpaid"]').text().replace(/\s+/g, ' ')).toContain('Phí dịch vụ 25.000 ₫ · phí linh kiện 5.000 ₫ · 2 đơn');
  });

  it('hides itself when the first read fails, the order cards stay', async () => {
    report.mockRejectedValue(new Error('down'));
    const w = mount(AdminRevenueStrip, { global: { stubs } });
    await flushPromises();
    expect(w.find('[data-testid="dashboard-revenue"]').exists()).toBe(false);
  });
});

describe('Admin platform dues period and export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listDues.mockResolvedValue(page([due('a', 10000)], 1, 1, 1));
  });

  it('reads all time first, then the chosen period', async () => {
    const w = mount(AdminPlatformDuesPage, { global: { stubs } });
    await flushPromises();
    expect(listDues.mock.calls[0][0]).not.toHaveProperty('from');
    await w.get('[data-testid="period-filter"] select').setValue('THIS_MONTH');
    await flushPromises();
    expect(listDues).toHaveBeenLastCalledWith(expect.objectContaining({ ...periodBounds('THIS_MONTH'), page: 1 }));
  });

  it('exports every page of the filters with a total row equal to the rows', async () => {
    const w = mount(AdminPlatformDuesPage, { global: { stubs } });
    await flushPromises();
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blobs.push(b as Blob); return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    listDues.mockReset();
    listDues.mockImplementation(async ({ page: p }: { page: number }) => page(p === 1 ? [due('a', 10000)] : [due('b', 25000)], p, 2, 2));
    await w.get('[data-testid="dues-export"]').trigger('click');
    await flushPromises();
    expect(listDues.mock.calls.map(([q]) => [q.page, q.limit])).toEqual([[1, 100], [2, 100]]);
    const csv = await blobs[0].text();
    expect(csv).toContain('"FH-a"');
    expect(csv).toContain('"FH-b"');
    // PO 26/12/2026: no FixHome parts column; technician and parts fee explain "Phải nộp".
    expect(csv).not.toContain('Linh kiện FixHome');
    expect(csv).toContain('"Mã đơn","Kỹ thuật viên","Tiền công (VNĐ)","Tỷ lệ phí dịch vụ","Phí dịch vụ (VNĐ)","Phí linh kiện (VNĐ)","Phải nộp (VNĐ)"');
    expect(csv).toContain('"FH-a","Thợ a",100000,"10%",10000,0,10000');
    expect(csv).toContain('"Tổng 2 công nợ","",350000,"",35000,0,35000');
    expect(toastSuccess).toHaveBeenCalledWith('Đã xuất 2 công nợ (CSV).');
  });
  it('names the technician and shows the parts fee that makes up "Phải nộp" (PO 26/12/2026)', async () => {
    listDues.mockReset();
    listDues.mockResolvedValue(page([{ ...due('a', 18000), commissionAmountSnapshot: 10000, partsFeeSnapshot: 8000 }, { ...due('b', 5000), technicianName: null, partsFeeSnapshot: null }], 1, 1, 2));
    const w = mount(AdminPlatformDuesPage, { global: { stubs } });
    await flushPromises();
    const heads = w.findAll('th').map((th) => th.text());
    expect(heads).toEqual(expect.arrayContaining(['Kỹ thuật viên', 'Phí dịch vụ', 'Phí linh kiện', 'Phải nộp']));
    expect(heads).not.toContain('Hoa hồng');
    const rows = w.findAll('tbody tr').map((tr) => tr.text().replace(/\s+/g, ' '));
    expect(rows[0]).toContain('Thợ a');
    expect(rows[0]).toContain('8.000');
    expect(rows[0]).toContain('18.000');
    expect(rows[1]).toContain('Chưa rõ');
    expect(rows[1]).toContain('—');
  });

  it('shows FixHome parts under the due of an old row only, and leaves the obsolete column out of the file', async () => {
    listDues.mockReset();
    listDues.mockImplementation(async () => page([{ ...due('a', 10000), fixHomePartsTotalSnapshot: 20000 }, due('b', 25000)], 1, 1, 2));
    const w = mount(AdminPlatformDuesPage, { global: { stubs } });
    await flushPromises();
    expect(w.findAll('th').map((th) => th.text())).not.toContain('Linh kiện FixHome (đơn cũ)');
    expect(w.findAll('[data-testid="due-fixhome-parts"]')).toHaveLength(1);
    expect(w.get('[data-testid="due-fixhome-parts"]').text()).toContain('gồm linh kiện FixHome');
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blobs.push(b as Blob); return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    await w.get('[data-testid="dues-export"]').trigger('click');
    await flushPromises();
    const csv = await blobs[0].text();
    expect(csv).not.toContain('Linh kiện FixHome');
    expect(csv).toContain('"Tổng 2 công nợ","",350000,"",35000,0,35000');
  });
});
