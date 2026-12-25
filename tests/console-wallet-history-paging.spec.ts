import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// L08-1: the SM wallet history pages on the server's meta; the footer total is meta.total, not the rows on screen;
// an older page's late answer never replaces the page asked for last.
const { walletApi } = vi.hoisted(() => ({
  walletApi: {
    listWallets: vi.fn(), listWithdrawals: vi.fn(), getPayoutOverview: vi.fn(), getWalletConfig: vi.fn(),
    getWalletTransactions: vi.fn(), getWalletDetail: vi.fn(), getWalletTransactionSummary: vi.fn(),
  },
}));
vi.mock('../src/api/wallet.api', () => ({ walletApi }));
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
import ConsoleWalletsPage from '../src/pages/console/ConsoleWalletsPage.vue';

const walletRow = {
  id: 'w-1', technicianId: 't-1', balance: 1_000_000, updatedAt: '2026-12-20T00:00:00Z', eligibleForJobs: true,
  technician: { id: 't-1', fullName: 'Trần Văn A', phoneNumber: '0900000000', email: 't-1@example.test' },
};
const tx = (id: string, amount: number) => ({
  id, walletId: 'w-1', type: 'TOP_UP', amount, balanceBefore: 0, balanceAfter: amount, createdAt: '2026-12-20T03:00:00Z',
});
const pageOf = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => tx(`${prefix}-${i}`, 10_000 + i));
const stubs = {
  FhButton: { props: ['disabled', 'loading'], emits: ['click'], template: '<button :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>' },
  FhStatusPill: { props: ['status', 'label'], template: '<span>{{ label || status }}</span>' },
  RouterLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' },
  Teleport: true,
};
const openHistory = async (w: VueWrapper) => {
  await w.findAll('button').find((b) => b.text().includes('Xem lịch sử'))!.trigger('click');
  await flushPromises();
};
const rows = (w: VueWrapper) => w.get('[role="dialog"]').findAll('li');

describe('L08-1 · SM wallet history paging', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    walletApi.listWallets.mockResolvedValue({ data: [walletRow], meta: { total: 1, totalPages: 1 } });
    walletApi.listWithdrawals.mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } });
    walletApi.getPayoutOverview.mockResolvedValue({ provider: 'disabled', sourceBalance: null, paidOut: { count: 0, amount: 0 }, processing: { count: 0, amount: 0 }, pending: { count: 0, amount: 0 }, failed: { count: 0, amount: 0 } });
    walletApi.getWalletDetail.mockResolvedValue({
      id: 'w-1', technicianId: 't-1', balance: 1_000_000, availableBalance: 1_000_000, pendingWithdrawal: 0, processingWithdrawal: 0,
      minimumBalance: 200_000, minimumWithdrawal: 50_000, withdrawableBalance: 800_000, eligibleForJobs: true, securityReserveHeld: 0,
    });
  });

  it('shows the server total in the footer and reads the next page from the server', async () => {
    walletApi.getWalletTransactions.mockImplementation((_id: string, q: { page: number }) =>
      Promise.resolve({ data: pageOf(`p${q.page}`, q.page === 3 ? 17 : 20), meta: { page: q.page, limit: 20, total: 57, totalPages: 3 } }));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    expect(walletApi.getWalletTransactions).toHaveBeenCalledWith('t-1', { page: 1, limit: 20 });
    expect(rows(w)).toHaveLength(20);
    expect(w.get('[data-testid="tx-total"]').text()).toContain('57');
    expect(w.get('[data-testid="tx-total"]').text()).not.toMatch(/\b20\b/);

    await w.get('[role="dialog"] [data-testid="pagination-page-3"]').trigger('click');
    await flushPromises();
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 3, limit: 20 });
    expect(rows(w)).toHaveLength(17);
    expect(w.get('[data-testid="tx-total"]').text()).toContain('57');
  });

  it('a failed first read offers "Thử lại", which reads page 1 again (coordinator 24/12)', async () => {
    walletApi.getWalletTransactions
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ data: pageOf('p1', 3), meta: { page: 1, limit: 20, total: 3, totalPages: 1 } });
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    const error = w.get('[role="dialog"] [data-testid="console-load-error"]');
    expect(error.attributes('role')).toBe('alert');
    await error.findAll('button').find((b) => b.text() === 'Thử lại')!.trigger('click');
    await flushPromises();
    expect(walletApi.getWalletTransactions).toHaveBeenCalledTimes(2);
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20 });
    expect(w.find('[role="dialog"] [data-testid="console-load-error"]').exists()).toBe(false);
    expect(rows(w)).toHaveLength(3);
  });

  it('keeps the pager still while a page loads and drops a late page after reopening', async () => {
    const pending: Array<{ page: number; resolve: (value: unknown) => void }> = [];
    walletApi.getWalletTransactions.mockImplementation((_id: string, q: { page: number }) =>
      new Promise((resolve) => { pending.push({ page: q.page, resolve }); }));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    pending[0].resolve({ data: pageOf('first', 20), meta: { page: 1, limit: 20, total: 60, totalPages: 3 } });
    await flushPromises();
    await w.get('[role="dialog"] [data-testid="pagination-page-2"]').trigger('click');
    await flushPromises();
    expect(w.get('[role="dialog"] [data-testid="pagination-next"]').attributes('disabled')).toBeDefined();
    expect(w.get('[data-testid="tx-total"]').text()).toContain('60');

    await w.get('button[aria-label="Đóng"]').trigger('click');
    await openHistory(w);
    const reopened = pending[pending.length - 1];
    expect(reopened.page).toBe(1);
    reopened.resolve({ data: pageOf('again', 20), meta: { page: 1, limit: 20, total: 61, totalPages: 4 } });
    pending[1].resolve({ data: pageOf('late', 5), meta: { page: 2, limit: 20, total: 99, totalPages: 5 } });
    await flushPromises();
    expect(rows(w)).toHaveLength(20);
    expect(w.get('[data-testid="tx-total"]').text()).toContain('61');
    expect(w.get('[role="dialog"] [data-testid="pagination-page-1"]').attributes('aria-current')).toBe('page');
  });

  it('a failed later page keeps the pager so the SM can go back to another page', async () => {
    walletApi.getWalletTransactions.mockImplementation((_id: string, q: { page: number }) =>
      q.page === 3
        ? Promise.reject(new Error('mất kết nối'))
        : Promise.resolve({ data: pageOf(`p${q.page}`, 20), meta: { page: q.page, limit: 20, total: 57, totalPages: 3 } }));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    await w.get('[role="dialog"] [data-testid="pagination-page-3"]').trigger('click');
    await flushPromises();
    expect(rows(w)).toHaveLength(0);
    expect(w.get('[data-testid="tx-total"]').text()).toContain('57');
    const back = w.get('[role="dialog"] [data-testid="pagination-page-1"]');
    expect(back.attributes('disabled')).toBeUndefined();
    await back.trigger('click');
    await flushPromises();
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20 });
    expect(rows(w)).toHaveLength(20);
  });

  it('a failed read says "Chưa tải được", never a total of 0', async () => {
    walletApi.getWalletTransactions.mockRejectedValue(new Error('mất kết nối'));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    const total = w.get('[data-testid="tx-total"]').text();
    expect(total).toContain('Chưa tải được');
    expect(total).not.toMatch(/\b0\b/);
  });
});

// L08-2: filter on the server's transaction type; another type is another list (page 1, its own total).
describe('L08-2 · SM wallet history type filter', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    walletApi.listWallets.mockResolvedValue({ data: [walletRow], meta: { total: 1, totalPages: 1 } });
    walletApi.listWithdrawals.mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } });
    walletApi.getPayoutOverview.mockResolvedValue({ provider: 'disabled', sourceBalance: null, paidOut: { count: 0, amount: 0 }, processing: { count: 0, amount: 0 }, pending: { count: 0, amount: 0 }, failed: { count: 0, amount: 0 } });
    walletApi.getWalletDetail.mockRejectedValue(new Error('không cần cho phần này'));
  });

  const chip = (w: VueWrapper, label: string) =>
    w.get('[data-testid="tx-type-filter"]').findAll('button').find((b) => b.text() === label)!;

  it('sends the type, goes back to page 1 and labels the total as the filtered one', async () => {
    walletApi.getWalletTransactions.mockImplementation((_id: string, q: { page: number; type?: string }) =>
      Promise.resolve(q.type === 'WITHDRAW'
        ? { data: pageOf('wd', 3), meta: { page: 1, limit: 20, total: 3, totalPages: 1 } }
        : { data: pageOf(`p${q.page}`, 20), meta: { page: q.page, limit: 20, total: 57, totalPages: 3 } }));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    expect(chip(w, 'Tất cả').attributes('aria-pressed')).toBe('true');
    await w.get('[role="dialog"] [data-testid="pagination-page-2"]').trigger('click');
    await flushPromises();

    await chip(w, 'Rút tiền').trigger('click');
    await flushPromises();
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20, type: 'WITHDRAW' });
    expect(chip(w, 'Rút tiền').attributes('aria-pressed')).toBe('true');
    expect(rows(w)).toHaveLength(3);
    const total = w.get('[data-testid="tx-total"]').text();
    expect(total).toContain('Rút tiền');
    expect(total).toContain('3');
    expect(total).not.toContain('57');

    await chip(w, 'Tất cả').trigger('click');
    await flushPromises();
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20 });
    expect(w.get('[data-testid="tx-total"]').text()).toContain('Tổng số giao dịch');
  });

  it('an empty filtered list says so, and a reopened history starts unfiltered', async () => {
    walletApi.getWalletTransactions.mockImplementation((_id: string, q: { type?: string }) =>
      Promise.resolve(q.type ? { data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } } : { data: pageOf('all', 2), meta: { page: 1, limit: 20, total: 2, totalPages: 1 } }));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    await chip(w, 'Điều chỉnh').trigger('click');
    await flushPromises();
    expect(w.get('[role="dialog"]').text()).toContain('Không có giao dịch loại «Điều chỉnh»');
    expect(w.get('[role="dialog"]').text()).not.toContain('Chưa có giao dịch nào');

    await w.get('button[aria-label="Đóng"]').trigger('click');
    await openHistory(w);
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20 });
    expect(chip(w, 'Tất cả').attributes('aria-pressed')).toBe('true');
  });
});

// L08-9: the page decides the link from fresh permissions: both order:read_related and invoice:read_related.
describe('L08-9 · order link permission on the wallets page', () => {
  const orderLine = { ...tx('o-1', 30_000), type: 'ONLINE_EARNING', referenceType: 'SERVICE_ORDER', referenceId: 'order-1',
    link: { source: 'SERVICE_ORDER', serviceOrderId: 'order-1', serviceOrderCode: null, warrantyClaimId: null, withdrawalRequestId: null, withdrawalStatus: null, voucherEntryKind: null } };
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    walletApi.listWallets.mockResolvedValue({ data: [walletRow], meta: { total: 1, totalPages: 1 } });
    walletApi.listWithdrawals.mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } });
    walletApi.getPayoutOverview.mockResolvedValue({ provider: 'disabled', sourceBalance: null, paidOut: { count: 0, amount: 0 }, processing: { count: 0, amount: 0 }, pending: { count: 0, amount: 0 }, failed: { count: 0, amount: 0 } });
    walletApi.getWalletDetail.mockRejectedValue(new Error('không cần cho phần này'));
    walletApi.getWalletTransactions.mockResolvedValue({ data: [orderLine], meta: { page: 1, limit: 20, total: 1, totalPages: 1 } });
  });

  const asSm = async (permissions: string[]) => {
    const { useAuthStore } = await import('../src/stores/auth');
    useAuthStore().user = { id: 'sm-1', role: 'SERVICE_MANAGER', permissions } as never;
  };

  it('links with both permissions', async () => {
    await asSm(['order:read_related', 'invoice:read_related']);
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    expect(w.get('[data-testid="tx-order-link"]').attributes('href')).toBe('/console/orders/order-1');
  });

  it('does not link with only the order permission', async () => {
    await asSm(['order:read_related']);
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    expect(w.find('[data-testid="tx-order-link"]').exists()).toBe(false);
    expect(w.get('[data-testid="tx-source"]').text()).toContain('Đơn sửa chữa');
  });
});
