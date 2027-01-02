import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';

// Admin: every payment attempt (PO 09/10/2026), filtered and summed, read only.
const { list, listAll, live } = vi.hoisted(() => ({ list: vi.fn(), listAll: vi.fn(), live: { reload: () => {} } }));
vi.mock('../src/api/admin-payments.api', () => ({ adminPaymentsApi: { list, listAll } }));
vi.mock('../src/composables/useLiveReload', () => ({ useLiveReload: (reload: () => void) => { live.reload = reload; } }));
import AdminPaymentsPage from '../src/pages/console/admin/AdminPaymentsPage.vue';
import { deferred } from './support/csv';

const row = {
  id: 'p1', purpose: 'invoice', amount: 400000, currency: 'VND', mode: 'LIVE', provider: 'wallet', status: 'verified',
  providerReference: null, failureCode: null, requestedAt: '2026-10-09T03:00:00Z', verifiedAt: '2026-10-09T03:00:01Z', invoiceId: 'i1',
  payerId: 'c1', payerName: 'Khach Hang 1', payerEmail: 'customer1@fixhome.vn', payerRole: 'customer', orderId: 'o1', orderCode: 'FH-1',
};
const failed = { ...row, id: 'p2', provider: 'vnpay', status: 'failed', failureCode: '24', providerReference: '1234', verifiedAt: null };
const result = (data: unknown[]) => ({ data, meta: { page: 1, limit: 20, total: data.length, totalPages: 1, summary: { verifiedAmount: 400000, verified: 1, pending: 0, failed: 1 } } });
const mountPage = async () => {
  const w = mount(AdminPaymentsPage, { global: { stubs: { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub } } });
  await flushPromises();
  return w;
};

describe('Admin payments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    list.mockResolvedValue(result([row, failed]));
  });

  it('lists payments with payer, order, provider and the verified total', async () => {
    const w = await mountPage();
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ page: 1, pageSize: 20, status: '', purpose: '' }));
    const summary = w.get('[data-testid="payments-summary"]').text().replace(/\s+/g, ' ');
    expect(summary).toContain('2 lần thanh toán');
    expect(summary).toContain('400.000');
    const first = w.get('[data-testid="payment-p1"]').text();
    for (const piece of ['Thanh toán hoá đơn', 'FH-1', 'Khach Hang 1 (Khách)', 'Ví khách', 'Đã xác nhận']) expect(first).toContain(piece);
    expect(w.findAllComponents(RouterLinkStub)[0].props('to')).toBe('/console/orders/o1');
    const second = w.get('[data-testid="payment-p2"]');
    expect(second.text()).toContain('Thất bại');
    expect(second.text()).toContain('Mã tham chiếu 1234');
    expect(second.find('.text-danger-700').exists()).toBe(true);
  });

  it('sends the filters and refuses a start day after the end day', async () => {
    const w = await mountPage();
    await w.get('[data-testid="payments-search"]').setValue('  FH-1 ');
    await w.get('[data-testid="payments-status"]').setValue('verified');
    await w.get('[data-testid="payments-purpose"]').setValue('wallet_top_up');
    await w.get('[data-testid="payments-provider"]').setValue('vnpay');
    await w.get('[data-testid="payments-from"]').setValue('2026-10-09');
    await w.get('[data-testid="payments-to"]').setValue('2026-10-01');
    await w.get('[data-testid="payments-filters"]').trigger('submit');
    expect(w.text()).toContain('Ngày bắt đầu phải trước ngày kết thúc');
    expect(list).toHaveBeenCalledTimes(1);
    await w.get('[data-testid="payments-to"]').setValue('2026-10-10');
    await w.get('[data-testid="payments-filters"]').trigger('submit');
    await flushPromises();
    expect(list).toHaveBeenLastCalledWith({ search: 'FH-1', status: 'verified', purpose: 'wallet_top_up', provider: 'vnpay', from: '2026-10-09', to: '2026-10-10', page: 1, pageSize: 20 });
    // 30/12/2026: filtered cards no longer claim to be all-time.
    expect(w.get('[data-testid="payments-summary-scope"]').text()).toBe('Theo bộ lọc đang chọn');
  });

  it('says all-time only without filters and never shows the wallet ledger key (30/12/2026)', async () => {
    list.mockResolvedValue(result([{ ...row, providerReference: 'WALLET_TX:0b417ad7-266b-4c1e-9f00-000000000000' }, failed]));
    const w = await mountPage();
    expect(w.get('[data-testid="payments-summary-scope"]').text()).toBe('Hệ thống toàn thời gian');
    expect(w.text()).not.toContain('WALLET_TX');
    expect(w.text()).toContain('1234');
  });

  it('charts the server series for the last 7 days, never a made-up curve, and has no dead create button', async () => {
    const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    list.mockResolvedValue({ ...result([row]), meta: { ...result([row]).meta, total: 10, summary: { verifiedAmount: 9_000_000, verified: 6, pending: 1, failed: 1, refunded: 1, cancelled: 1 }, trend: [{ day: today, amount: 250000, count: 2 }, { day: '2020-01-01', amount: 8_000_000, count: 4 }] } });
    const w = await mountPage();
    const text = w.text().replace(/\s+/g, ' ');
    expect(text).toContain('250.000');
    expect(text).toContain('Đã thanh toán trong 7 ngày qua');
    expect(text).not.toContain('Doanh thu đã đối soát thực tế');
    // Slices share the cards' base (10): 6 paid is 60%, and refunded plus cancelled get their own slice.
    expect(text).toContain('60%');
    expect(text).toContain('Đã hoàn hoặc huỷ');
    expect(w.findAll('button').some((b) => b.text().includes('Tạo giao dịch'))).toBe(false);
    list.mockResolvedValue({ ...result([]), meta: { ...result([]).meta, summary: { verifiedAmount: 9_000_000, verified: 0, pending: 0, failed: 0 }, trend: [] } });
    const empty = await mountPage();
    // The old chart drew 8% of the all-time total (720.000) on an empty week.
    const chart = empty.findComponent({ name: 'PaymentTrendMiniChart' }).text();
    expect(chart).not.toContain('720.000');
    expect(chart).toMatch(/(^|\D)0\s?(₫|đ)/);
  });

  it('exports every matching payment, not only the page on screen', async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ ...row, id: 'x' + i }));
    listAll.mockResolvedValue({ rows: many, total: 25 });
    const created: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => { created.push(b); return 'blob:x'; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const w = await mountPage();
    await w.findAll('button').find((b) => b.text().includes('Xuất file'))!.trigger('click');
    await flushPromises();
    expect(listAll).toHaveBeenCalledWith(expect.objectContaining({ status: '', purpose: '' }));
    const csv = await created[0].text();
    expect(csv.trim().split('\r\n')).toHaveLength(26);
  });

  it('says so when nothing matches', async () => {
    list.mockResolvedValue(result([]));
    const w = await mountPage();
    expect(w.text()).toContain('Không có thanh toán nào');
  });
});

// TH-04 (01/01/2027): the page shows the filters asked last, whatever order the answers arrive in.
describe('Admin payments: answers out of order', () => {
  type Answer = ReturnType<typeof answer>;
  const answer = (code: string, over: { page?: number; total?: number; amount?: number } = {}) => ({
    data: [{ ...row, id: code, orderCode: code }],
    meta: {
      page: over.page ?? 1, limit: 20, total: over.total ?? 1, totalPages: Math.ceil((over.total ?? 1) / 20),
      summary: { verifiedAmount: over.amount ?? 1000, verified: 1, pending: 0, failed: 0, refunded: 0, cancelled: 0 },
      trend: [{ day: '2027-01-01', amount: over.amount ?? 1000, count: 1 }],
    },
  });
  /** Every read waits: answer them in any order. */
  const heldReads = () => {
    const reads: { asked: Record<string, unknown>; done: ReturnType<typeof deferred<Answer>> }[] = [];
    list.mockImplementation((asked: Record<string, unknown>) => {
      const done = deferred<Answer>();
      reads.push({ asked, done });
      return done.promise;
    });
    return reads;
  };
  type Page = Awaited<ReturnType<typeof mountPage>>;
  const type = (w: Page, text: string) => w.get('[data-testid="payments-search"]').setValue(text);
  const submit = (w: Page) => w.get('[data-testid="payments-filters"]').trigger('submit');
  const ask = async (w: Page, text: string) => { await type(w, text); await submit(w); };
  const scope = (w: Page) => w.get('[data-testid="payments-summary-scope"]').text();
  const pager = (w: Page) => w.findComponent({ name: 'FhPagination' });
  const isLoading = (w: Page) => pager(w).exists() ? pager(w).props('disabled') : !w.find('[data-testid^="payment-FH"]').exists();
  const shows = (w: Page, code: string, amount: string) => {
    expect(w.find(`[data-testid="payment-${code}"]`).exists()).toBe(true);
    expect(w.findAll('[data-testid^="payment-FH"]')).toHaveLength(1);
    expect(w.get('[data-testid="payments-summary"]').text()).toContain(amount);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    list.mockReset();
    list.mockResolvedValue(answer('FH-0'));
  });

  it('a slow answer for filter A does not replace rows, totals, chart or page of filter B', async () => {
    const w = await mountPage();
    const reads = heldReads();
    await ask(w, 'FH-A');
    await ask(w, 'FH-B');
    reads[1].done.resolve(answer('FH-B', { total: 41, amount: 222000 }));
    await flushPromises();
    reads[0].done.resolve(answer('FH-A', { page: 3, total: 99, amount: 111000 }));
    await flushPromises();
    shows(w, 'FH-B', '222.000');
    expect(w.findComponent({ name: 'PaymentTrendMiniChart' }).props('trend')).toEqual([{ day: '2027-01-01', amount: 222000, count: 1 }]);
    expect(pager(w).props()).toMatchObject({ page: 1, total: 41, totalPages: 3 });
  });

  it('a late failure of filter A shows no error over filter B', async () => {
    const w = await mountPage();
    const reads = heldReads();
    await ask(w, 'FH-A');
    await ask(w, 'FH-B');
    reads[1].done.resolve(answer('FH-B', { amount: 222000 }));
    await flushPromises();
    reads[0].done.reject(new Error('down'));
    await flushPromises();
    shows(w, 'FH-B', '222.000');
    expect(w.find('[role="alert"]').exists()).toBe(false);
  });

  it.each(['answer', 'failure'])('stays loading until filter B answers when the %s of A comes first', async (kind) => {
    list.mockResolvedValue(answer('FH-0', { total: 41 }));
    const w = await mountPage();
    const reads = heldReads();
    await ask(w, 'FH-A');
    await ask(w, 'FH-B');
    if (kind === 'answer') reads[0].done.resolve(answer('FH-A', { total: 41 }));
    else reads[0].done.reject(new Error('down'));
    await flushPromises();
    expect(isLoading(w)).toBe(true);
    expect(w.text()).not.toContain('FH-A');
    expect(w.find('[role="alert"]').exists()).toBe(false);
    reads[1].done.resolve(answer('FH-B', { total: 41 }));
    await flushPromises();
    expect(isLoading(w)).toBe(false);
  });

  it('a slow filtered answer does not come back after a reset, and the scope says all-time', async () => {
    const w = await mountPage();
    const reads = heldReads();
    await ask(w, 'FH-A');
    await w.findComponent({ name: 'PaymentRecentActivities' }).vm.$emit('view-all');
    expect(reads[1].asked).toMatchObject({ search: undefined, page: 1 });
    reads[1].done.resolve(answer('FH-ALL', { amount: 333000 }));
    await flushPromises();
    reads[0].done.resolve(answer('FH-A'));
    await flushPromises();
    shows(w, 'FH-ALL', '333.000');
    expect(scope(w)).toBe('Hệ thống toàn thời gian');
  });

  it('the scope label follows the answer on screen, not the text being typed', async () => {
    const w = await mountPage();
    const reads = heldReads();
    await ask(w, 'FH-A');
    await type(w, '');
    reads[0].done.resolve(answer('FH-A'));
    await flushPromises();
    expect(scope(w)).toBe('Theo bộ lọc đang chọn');
  });

  it('a live re-read and the next page use the filters asked, not the ones being typed', async () => {
    const w = await mountPage();
    const reads = heldReads();
    await ask(w, 'FH-A');
    reads[0].done.resolve(answer('FH-A', { total: 41 }));
    await flushPromises();
    await type(w, 'FH-DRAFT');
    live.reload();
    expect(reads[1].asked).toMatchObject({ search: 'FH-A', page: 1 });
    await pager(w).vm.$emit('update:page', 2);
    expect(reads[2].asked).toMatchObject({ search: 'FH-A', page: 2 });
    reads[2].done.resolve(answer('FH-A2', { page: 2, total: 41, amount: 222000 }));
    await flushPromises();
    reads[1].done.resolve(answer('FH-A', { total: 41 }));
    await flushPromises();
    shows(w, 'FH-A2', '222.000');
    expect(pager(w).props('page')).toBe(2);
    live.reload();
    expect(reads[3].asked).toMatchObject({ search: 'FH-A', page: 2 });
  });

  it('a live re-read of A that ends after B was asked changes nothing of B', async () => {
    const w = await mountPage();
    const reads = heldReads();
    await ask(w, 'FH-A');
    live.reload();
    await ask(w, 'FH-B');
    live.reload();
    expect(reads.map((r) => r.asked.search)).toEqual(['FH-A', 'FH-A', 'FH-B', 'FH-B']);
    reads[3].done.resolve(answer('FH-B', { total: 41, amount: 222000 }));
    await flushPromises();
    // The live read already brought B: nothing is left to wait for.
    expect(isLoading(w)).toBe(false);
    reads[1].done.resolve(answer('FH-A'));
    reads[0].done.reject(new Error('down'));
    reads[2].done.reject(new Error('down'));
    await flushPromises();
    shows(w, 'FH-B', '222.000');
    expect(w.find('[role="alert"]').exists()).toBe(false);
  });

  it('a live re-read that fails keeps the rows, and leaves the visible read of the same filters running', async () => {
    const w = await mountPage();
    const reads = heldReads();
    live.reload();
    reads[0].done.reject(new Error('down'));
    await flushPromises();
    shows(w, 'FH-0', '1.000');
    await ask(w, 'FH-B');
    live.reload();
    reads[2].done.reject(new Error('down'));
    await flushPromises();
    expect(w.find('[role="alert"]').exists()).toBe(false);
    reads[1].done.resolve(answer('FH-B', { amount: 222000 }));
    await flushPromises();
    shows(w, 'FH-B', '222.000');
  });

  it('an older live answer does not replace a newer one of the same filters', async () => {
    const w = await mountPage();
    const reads = heldReads();
    live.reload();
    live.reload();
    reads[1].done.resolve(answer('FH-NEW', { amount: 222000 }));
    await flushPromises();
    reads[0].done.resolve(answer('FH-OLD'));
    await flushPromises();
    shows(w, 'FH-NEW', '222.000');
  });

  it('a refused date range keeps its message while the last asked filters finish, and live reads stay on them', async () => {
    const w = await mountPage();
    const reads = heldReads();
    await ask(w, 'FH-A');
    await w.get('[data-testid="payments-from"]').setValue('2027-01-09');
    await w.get('[data-testid="payments-to"]').setValue('2027-01-01');
    await submit(w);
    expect(reads).toHaveLength(1);
    reads[0].done.resolve(answer('FH-A', { amount: 111000 }));
    await flushPromises();
    shows(w, 'FH-A', '111.000');
    live.reload();
    expect(reads[1].asked).toMatchObject({ search: 'FH-A', from: undefined, to: undefined });
    reads[1].done.resolve(answer('FH-A', { amount: 111000 }));
    await flushPromises();
    expect(w.text()).toContain('Ngày bắt đầu phải trước ngày kết thúc');
  });
});
