import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// P1-09 (30/12/2026): every CSV goes through one serialiser. Text a user typed never starts a formula, codes and
// phone numbers stay text with their leading zeros, money and counts stay numbers.
const { getConsoleOrdersBoardPage, listAll, list } = vi.hoisted(() => ({ getConsoleOrdersBoardPage: vi.fn(), listAll: vi.fn(), list: vi.fn() }));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { getConsoleOrdersBoardPage } }));
vi.mock('../src/api/dashboard.api', () => ({ dashboardApi: { getOperational: vi.fn(async () => ({ ordersByStatus: [] })) } }));
vi.mock('../src/api/catalog.api', () => ({ catalogApi: { getServices: vi.fn(async () => ({ data: [], meta: { totalPages: 1 } })) } }));
vi.mock('../src/api/admin-payments.api', () => ({ adminPaymentsApi: { list, listAll } }));
import ConsoleOrdersPage from '../src/pages/console/ConsoleOrdersPage.vue';
import AdminPaymentsPage from '../src/pages/console/admin/AdminPaymentsPage.vue';
import { useAuthStore } from '../src/stores/auth';
import { csvCell, toCsv } from '../src/utils/csv-export';
import { captureDownloads, parseCsv } from './support/csv';

const stubs = { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub };
const order = (extra: Record<string, unknown> = {}) => ({
  id: 'o1', code: 'FH-20261230-0001', bookingId: 'b1', serviceName: 'Sửa máy giặt', customerName: 'Khách A', customerPhone: '0901234578',
  addressSummary: '12 Lê Lợi, Quận 1', scheduledAt: '2026-12-30T03:00:00Z', createdAt: '2026-12-30T02:00:00Z', status: 'COMPLETED',
  technician: { id: 't1', fullName: 'Thợ Một (KTV-007)' }, laborTotal: 300000, partsTotal: 50000, grandTotal: 350000, paymentStatus: 'PAID', ...extra,
});

afterEach(() => vi.restoreAllMocks());

describe('csvCell', () => {
  it.each(['=1+1', '+1', '-1', '@x', ' =1+1', '\t=1+1', '\r\n=1+1', '\u00a0=1+1', '\u200b=1+1', '\tx', '\nx', '＝1+1'])('keeps %j as plain text', (text) => {
    expect(parseCsv(csvCell(text))[0]).toEqual([{ value: `'${text}`, quoted: true }]);
  });

  it.each(['0912345678', '84912345678', '0001', '12345678901234567890', '12E5'])('keeps the code or phone %s as text a spreadsheet does not turn into a number', (text) => {
    expect(csvCell(text)).toBe(`"'${text}"`);
  });

  it('leaves ordinary text, dates, percentages and numbers as they are', () => {
    for (const text of ['Sửa máy giặt', '30/12/2026', '10%', '0912 345 678', 'FH-1', 'a = b', '—', '']) expect(csvCell(text)).toBe(`"${text}"`);
    expect(csvCell(-1200)).toBe('-1200');
    expect(csvCell(0)).toBe('0');
  });

  it('keeps delimiters, quotes and line breaks inside their cell', () => {
    const rows = parseCsv(toCsv([['a,b', 'nói "có"', 'dòng 1\r\ndòng 2', 5], ['x', '', null, 0]]));
    expect(rows.map((r) => r.map((c) => c.value))).toEqual([['a,b', 'nói "có"', 'dòng 1\r\ndòng 2', '5'], ['x', '', '', '0']]);
  });
});

describe('orders export file', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'a1', fullName: 'Quản Trị', email: 'a@example.test', role: 'ADMIN' } as never);
  });

  const exportOrders = async (items: unknown[]) => {
    getConsoleOrdersBoardPage.mockResolvedValue({ items, total: items.length, page: 1, pageSize: 20 });
    const downloads = captureDownloads();
    const w = mount(ConsoleOrdersPage, { global: { stubs } });
    await flushPromises();
    await w.findAll('button').find((b) => b.text().includes('Xuất dữ liệu'))!.trigger('click');
    await flushPromises();
    const rows = await downloads.rows();
    const head = rows.findIndex((r) => r[0].value === 'STT');
    return { w, rows, head: rows[head], body: rows.slice(head + 1) };
  };

  it('has 15 cells on every order row, text neutralised, codes and phones as text, money as numbers', async () => {
    const { w, head, body } = await exportOrders([
      order({ customerName: '=1+1', addressSummary: ' @nhà "số 5", ngõ 3\nQuận 1', serviceName: '+dịch vụ' }),
      order({ id: 'o2', code: '00012', customerPhone: '02812345678' }),
    ]);
    expect(body).toHaveLength(3);
    for (const line of [head, ...body]) expect(line).toHaveLength(15);
    const cell = (row: number, label: string) => body[row][head.findIndex((h) => h.value === label)];
    expect(cell(0, 'Tên khách hàng').value).toBe("'=1+1");
    expect(cell(0, 'Tên dịch vụ').value).toBe("'+dịch vụ");
    expect(cell(0, 'Địa chỉ khách hàng').value).toBe(`' @nhà "số 5", ngõ 3\nQuận 1`);
    expect(cell(0, 'Mã đơn hàng')).toEqual({ value: 'FH-20261230-0001', quoted: true });
    expect(cell(0, 'Số điện thoại')).toEqual({ value: '0901 234 578', quoted: true });
    expect(cell(0, 'Mã KTV').value).toBe('KTV-007');
    expect(cell(1, 'Mã đơn hàng')).toEqual({ value: "'00012", quoted: true });
    expect(cell(1, 'Số điện thoại')).toEqual({ value: "'02812345678", quoted: true });
    for (const [label, value] of [['STT', '1'], ['Tiền công (VNĐ)', '300000'], ['Tiền linh kiện (VNĐ)', '50000'], ['Tổng tiền (VNĐ)', '350000']]) {
      expect(cell(0, label)).toEqual({ value, quoted: false });
    }
    expect(cell(2, 'Tổng tiền (VNĐ)')).toEqual({ value: '700000', quoted: false });
    w.unmount();
  });

  it('writes no cell as a spreadsheet expression', async () => {
    const { w, rows } = await exportOrders([order(), order({ id: 'o2', customerPhone: null, technician: undefined })]);
    for (const line of rows) for (const c of line) expect(c.value).not.toMatch(/^\s*[=+\-@]/);
    w.unmount();
  });
});

describe('payments export file', () => {
  it('neutralises the payer, escapes the email and keeps the reference as text', async () => {
    const payment = {
      id: 'p1', purpose: 'invoice', amount: 400000, currency: 'VND', provider: 'vnpay', status: 'verified', providerReference: '00123',
      requestedAt: '2026-12-30T03:00:00Z', verifiedAt: null, payerId: 'c1', payerName: '=1+1', payerEmail: 'a"b@example.test', payerRole: 'customer', orderId: 'o1', orderCode: 'FH-1',
    };
    list.mockResolvedValue({ data: [payment], meta: { page: 1, limit: 20, total: 1, totalPages: 1, summary: { verifiedAmount: 0, verified: 1, pending: 0, failed: 0 }, trend: [] } });
    listAll.mockResolvedValue({ rows: [payment], total: 1 });
    const downloads = captureDownloads();
    const w = mount(AdminPaymentsPage, { global: { stubs } });
    await flushPromises();
    await w.findAll('button').find((b) => b.text().includes('Xuất file'))!.trigger('click');
    await flushPromises();
    const [head, row] = await downloads.rows();
    expect(row).toHaveLength(head.length);
    const cell = (label: string) => row[head.findIndex((h) => h.value === label)];
    expect(cell('Người thanh toán').value).toBe("'=1+1");
    expect(cell('Email').value).toBe('a"b@example.test');
    expect(cell('Mã tham chiếu')).toEqual({ value: "'00123", quoted: true });
    expect(cell('Số tiền (VNĐ)')).toEqual({ value: '400000', quoted: false });
    w.unmount();
  });
});
