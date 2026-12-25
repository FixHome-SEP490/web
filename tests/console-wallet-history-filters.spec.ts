import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import TechnicianWalletHistoryModal from '../src/components/console/wallets/TechnicianWalletHistoryModal.vue';
import { ledgerFilters, ledgerPickProblem, EMPTY_LEDGER_PICK } from '../src/utils/wallet-ledger-filters';

// L08 (contract ae8e032): dates go as ISO instants with +07:00, [from, to) with the last day counted in full;
// order by serviceOrderId or orderCode; every filter change goes back to page 1 with its own summary; a refused date
// says why in Vietnamese; later pages stop at the summary's asOf; links come only from the server's resolver.
const { walletApi } = vi.hoisted(() => ({
  walletApi: {
    listWallets: vi.fn(), listWithdrawals: vi.fn(), getPayoutOverview: vi.fn(), getWalletConfig: vi.fn(),
    getWalletTransactions: vi.fn(), getWalletDetail: vi.fn(), getWalletTransactionSummary: vi.fn(),
  },
}));
vi.mock('../src/api/wallet.api', () => ({ walletApi }));
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
import ConsoleWalletsPage from '../src/pages/console/ConsoleWalletsPage.vue';

const ORDER_ID = '11111111-2222-4333-8444-555555555555';
const walletRow = {
  id: 'w-1', technicianId: 't-1', balance: 1_000_000, updatedAt: '2026-12-20T00:00:00Z', eligibleForJobs: true,
  technician: { id: 't-1', fullName: 'Trần Văn A', phoneNumber: '0900000000', email: 't-1@example.test' },
};
const tx = (id: string) => ({
  id, walletId: 'w-1', type: 'TOP_UP', amount: 10_000, balanceBefore: 0, balanceAfter: 10_000, createdAt: '2026-12-20T03:00:00Z',
});
const page = (count: number, total = count, totalPages = 1) => ({
  data: Array.from({ length: count }, (_, i) => tx(`t${i}`)), meta: { page: 1, limit: 20, total, totalPages },
});
const summary = (over: Record<string, unknown> = {}) => ({
  walletId: 'w-1', technicianId: 't-1', asOf: '2026-12-24T02:00:00.000Z', currentBalance: 465_000, balanceBeforeLedger: 0,
  period: { dateFrom: null, dateTo: null, count: 57, openingBalance: 500_000, credits: 315_000, debits: 350_000, net: -35_000, closingBalance: 465_000 },
  filtered: null, integrity: 'OK', inconsistentRows: 0, ...over,
});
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
const dialog = (w: VueWrapper) => w.get('[role="dialog"]');
const apply = async (w: VueWrapper, pick: { from?: string; to?: string; order?: string }) => {
  if (pick.from !== undefined) await dialog(w).get('[data-testid="tx-date-from"]').setValue(pick.from);
  if (pick.to !== undefined) await dialog(w).get('[data-testid="tx-date-to"]').setValue(pick.to);
  if (pick.order !== undefined) await dialog(w).get('[data-testid="tx-order"]').setValue(pick.order);
  await dialog(w).get('[data-testid="tx-pick-form"]').trigger('submit');
  await flushPromises();
};
const asSm = async (permissions: string[]) => {
  const { useAuthStore } = await import('../src/stores/auth');
  useAuthStore().user = { id: 'sm-1', role: 'SERVICE_MANAGER', permissions } as never;
};

describe('L08 · ledger filter helpers', () => {
  it('sends 00:00 Vietnam time with its offset, and the day after the last day as the exclusive end', () => {
    expect(ledgerFilters({ dateFrom: '2026-12-24', dateTo: '2026-12-31', order: '' }, 'ALL'))
      .toEqual({ dateFrom: '2026-12-24T00:00:00+07:00', dateTo: '2027-01-01T00:00:00+07:00' });
    expect(ledgerFilters({ ...EMPTY_LEDGER_PICK, dateTo: '2028-02-28' }, 'ALL').dateTo).toBe('2028-02-29T00:00:00+07:00');
  });

  it('an id goes as serviceOrderId, anything else as the exact orderCode, never both', () => {
    expect(ledgerFilters({ ...EMPTY_LEDGER_PICK, order: ` ${ORDER_ID.toUpperCase()} ` }, 'PLATFORM_FEE'))
      .toEqual({ type: 'PLATFORM_FEE', serviceOrderId: ORDER_ID.toUpperCase() });
    expect(ledgerFilters({ ...EMPTY_LEDGER_PICK, order: ' FH-2026-0012 ' }, 'ALL')).toEqual({ orderCode: 'FH-2026-0012' });
  });

  it('refuses a start after the end before asking the server', () => {
    expect(ledgerPickProblem({ dateFrom: '2026-12-25', dateTo: '2026-12-24', order: '' })).toContain('không được sau');
    expect(ledgerPickProblem({ dateFrom: '2026-12-24', dateTo: '2026-12-24', order: '' })).toBeNull();
  });
});

describe('L08 · SM wallet history filters', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    walletApi.listWallets.mockResolvedValue({ data: [walletRow], meta: { total: 1, totalPages: 1 } });
    walletApi.listWithdrawals.mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } });
    walletApi.getPayoutOverview.mockResolvedValue({ provider: 'disabled', sourceBalance: null, paidOut: { count: 0, amount: 0 }, processing: { count: 0, amount: 0 }, pending: { count: 0, amount: 0 }, failed: { count: 0, amount: 0 } });
    walletApi.getWalletDetail.mockRejectedValue(new Error('không cần cho phần này'));
    walletApi.getWalletTransactionSummary.mockResolvedValue(summary());
    await asSm(['order:read_related', 'invoice:read_related']);
  });

  it('dates go back to page 1 as +07:00 instants, and the summary is read with the same filters, without paging', async () => {
    walletApi.getWalletTransactions.mockResolvedValue(page(20, 57, 3));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    await dialog(w).get('[data-testid="pagination-page-2"]').trigger('click');
    await flushPromises();

    await apply(w, { from: '2026-12-01', to: '2026-12-24' });
    const range = { dateFrom: '2026-12-01T00:00:00+07:00', dateTo: '2026-12-25T00:00:00+07:00' };
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20, ...range });
    expect(walletApi.getWalletTransactionSummary).toHaveBeenLastCalledWith('t-1', range);
    expect(dialog(w).get('[data-testid="tx-total"]').text()).toContain('khớp bộ lọc');
  });

  it('an order code or id is sent under the contract name; a type chip keeps the order filter and goes to page 1', async () => {
    walletApi.getWalletTransactions.mockResolvedValue(page(2));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    await apply(w, { order: 'FH-2026-0012' });
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20, orderCode: 'FH-2026-0012' });

    await dialog(w).get('[data-testid="tx-type-filter"]').findAll('button').find((b) => b.text() === 'Phí nền tảng')!.trigger('click');
    await flushPromises();
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20, type: 'PLATFORM_FEE', orderCode: 'FH-2026-0012' });

    await apply(w, { order: ORDER_ID });
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20, type: 'PLATFORM_FEE', serviceOrderId: ORDER_ID });
    expect(walletApi.getWalletTransactionSummary).toHaveBeenLastCalledWith('t-1', { type: 'PLATFORM_FEE', serviceOrderId: ORDER_ID });

    await dialog(w).get('[data-testid="tx-pick-clear"]').trigger('click');
    await flushPromises();
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20, type: 'PLATFORM_FEE' });
  });

  it('offers no order filter without both order and invoice reading', async () => {
    await asSm(['order:read_related']);
    walletApi.getWalletTransactions.mockResolvedValue(page(1));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    expect(dialog(w).find('[data-testid="tx-order"]').exists()).toBe(false);
    expect(dialog(w).find('[data-testid="tx-date-from"]').exists()).toBe(true);
    expect(dialog(w).get('[data-testid="tx-link-problem"]').text()).toContain('chưa có quyền xem hóa đơn liên quan,');
  });

  it('the server answer on links wins over the rights saved at login, and is asked again for each history', async () => {
    await asSm(['order:read_related', 'invoice:read_related']);
    const answer = page(1);
    walletApi.getWalletTransactions.mockResolvedValue({ ...answer, meta: { ...answer.meta, linksAvailable: false } });
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    expect(dialog(w).find('[data-testid="tx-order"]').exists()).toBe(false);
    expect(dialog(w).get('[data-testid="tx-link-problem"]').text()).toContain('quyền xem đơn liên quan và quyền xem hóa đơn liên quan');
    walletApi.getWalletTransactions.mockResolvedValue({ ...answer, meta: { ...answer.meta, linksAvailable: true } });
    await openHistory(w);
    expect(dialog(w).find('[data-testid="tx-order"]').exists()).toBe(true);
    expect(dialog(w).find('[data-testid="tx-link-problem"]').exists()).toBe(false);
  });

  it('a start after the end is stopped with a Vietnamese reason, and nothing is sent', async () => {
    walletApi.getWalletTransactions.mockResolvedValue(page(1));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    const calls = walletApi.getWalletTransactions.mock.calls.length;
    await apply(w, { from: '2026-12-24', to: '2026-12-01' });
    expect(dialog(w).get('[data-testid="tx-pick-problem"]').text()).toContain('“Từ ngày” không được sau “Đến ngày”');
    expect(walletApi.getWalletTransactions).toHaveBeenCalledTimes(calls);
  });

  it('a 400 on the dates says so in Vietnamese and keeps "Thử lại"', async () => {
    walletApi.getWalletTransactions
      .mockResolvedValueOnce(page(1))
      .mockRejectedValueOnce(Object.assign(new Error('Bad Request'), { response: { status: 400 } }));
    walletApi.getWalletTransactionSummary.mockResolvedValueOnce(summary())
      .mockRejectedValueOnce(Object.assign(new Error('Bad Request'), { response: { status: 400 } }));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    await apply(w, { from: '2026-12-01' });
    const error = dialog(w).get('[data-testid="console-load-error"]');
    expect(error.text()).toContain('Khoảng ngày lọc không hợp lệ');
    expect(error.text()).not.toMatch(/Bad Request|400/);
    expect(error.findAll('button').some((b) => b.text() === 'Thử lại')).toBe(true);
    expect(dialog(w).get('[data-testid="tx-period-unknown"]').text()).toContain('Chưa có dữ liệu');
  });

  it('later pages stop at the summary asOf, so new lines do not shift them', async () => {
    walletApi.getWalletTransactions.mockResolvedValue(page(20, 57, 3));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 1, limit: 20 });
    await dialog(w).get('[data-testid="pagination-page-2"]').trigger('click');
    await flushPromises();
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 2, limit: 20, dateTo: '2026-12-24T02:00:00.000Z' });

    // A picked end before asOf stays as picked.
    await apply(w, { to: '2026-12-10' });
    await dialog(w).get('[data-testid="pagination-page-2"]').trigger('click');
    await flushPromises();
    expect(walletApi.getWalletTransactions).toHaveBeenLastCalledWith('t-1', { page: 2, limit: 20, dateTo: '2026-12-11T00:00:00+07:00' });
  });

  it('a late summary for the previous filter is dropped', async () => {
    let late: (v: unknown) => void = () => {};
    walletApi.getWalletTransactions.mockResolvedValue(page(1));
    walletApi.getWalletTransactionSummary
      .mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }))
      .mockResolvedValueOnce(summary({ period: { ...summary().period, count: 3 } }));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await openHistory(w);
    await apply(w, { from: '2026-12-20' });
    late(summary({ period: { ...summary().period, count: 999 } }));
    await flushPromises();
    expect(dialog(w).get('[data-testid="tx-period-count"]').text()).toContain('3');
    expect(dialog(w).get('[data-testid="tx-period-count"]').text()).not.toContain('999');
  });
});

describe('L08 · period summary and line links in the history', () => {
  const mountModal = (props: Record<string, unknown>) => mount(TechnicianWalletHistoryModal, {
    props: { open: true, technician: { id: 't-1', name: 'Trần Văn A' }, transactions: [], ...props } as never,
    global: { stubs: { Teleport: true, RouterLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } },
  });
  const cell = (w: VueWrapper, id: string) => w.get(`[data-testid="${id}"]`).text();

  it('shows the period figures as sent, and the filtered subset apart from the period', () => {
    const w = mountModal({
      ledgerSummary: summary({
        period: { dateFrom: '2026-11-30T17:00:00.000Z', dateTo: '2026-12-31T17:00:00.000Z', count: 57, openingBalance: 500_000, credits: 315_000, debits: 350_000, net: -35_000, closingBalance: 465_000 },
        filtered: { filters: { type: 'PLATFORM_FEE' }, count: 12, credits: 0, debits: 420_000, net: -420_000 },
      }),
    });
    expect(cell(w, 'tx-period')).toContain('01/12/2026 – 31/12/2026');
    expect(cell(w, 'tx-period-opening')).toMatch(/Số dư đầu kỳ.*500\.000/);
    expect(cell(w, 'tx-period-credits')).toMatch(/315\.000/);
    expect(cell(w, 'tx-period-debits')).toMatch(/350\.000/);
    expect(cell(w, 'tx-period-net')).toMatch(/-35\.000/);
    expect(cell(w, 'tx-period-closing')).toMatch(/Số dư cuối kỳ.*465\.000/);
    expect(cell(w, 'tx-period-count')).toContain('57');
    expect(cell(w, 'tx-filtered')).toContain('không phải kết quả cả kỳ');
    expect(cell(w, 'tx-filtered-count')).toContain('12');
    expect(cell(w, 'tx-filtered-debits')).toMatch(/420\.000/);
  });

  it('an inconsistent ledger reads "Chưa có dữ liệu" for opening and closing, never 0, and says why', () => {
    const w = mountModal({
      ledgerSummary: summary({
        integrity: 'LEDGER_INCONSISTENT', inconsistentRows: 2, balanceBeforeLedger: null,
        period: { dateFrom: null, dateTo: null, count: 5, openingBalance: null, credits: 100_000, debits: 0, net: 100_000, closingBalance: null },
      }),
    });
    expect(cell(w, 'tx-period-inconsistent')).toContain('2 dòng');
    expect(cell(w, 'tx-period-opening')).toContain('Chưa có dữ liệu');
    expect(cell(w, 'tx-period-closing')).toContain('Chưa có dữ liệu');
    expect(cell(w, 'tx-period-opening')).not.toMatch(/\b0\b/);
    expect(cell(w, 'tx-period')).toContain('Toàn bộ lịch sử ví');
    expect(w.find('[data-testid="tx-filtered"]').exists()).toBe(false);
  });

  it('a failed summary, or one for another technician, shows no figure', () => {
    expect(cell(mountModal({ ledgerSummary: 'error' }), 'tx-period-unknown')).toContain('Chưa có dữ liệu');
    expect(cell(mountModal({ ledgerSummary: summary({ technicianId: 't-2' }) }), 'tx-period-unknown')).toContain('Chưa có dữ liệu');
  });

  it('groups warranty and voucher lines under the order the server resolved, only with the permissions', () => {
    const line = (id: string, link: Record<string, unknown>) => ({
      ...tx(id), type: 'ADJUSTMENT', referenceType: link.source, referenceId: 'raw-ref',
      link: { serviceOrderId: null, serviceOrderCode: null, warrantyClaimId: null, withdrawalRequestId: null, withdrawalStatus: null, voucherEntryKind: null, ...link },
    });
    const transactions = [
      line('c1', { source: 'WARRANTY_CLAIM', serviceOrderId: ORDER_ID, serviceOrderCode: 'FH-0012', warrantyClaimId: 'claim-1' }),
      line('r1', { source: 'VOUCHER_REFUND', serviceOrderId: ORDER_ID, serviceOrderCode: 'FH-0012', voucherEntryKind: 'SUBSIDY_REVERSAL' }),
      line('c2', { source: 'WARRANTY_CLAIM' }),
      { ...line('wd', { source: 'WITHDRAWAL_REQUEST', withdrawalRequestId: 'wd-1', withdrawalStatus: 'PROCESSING' }), type: 'WITHDRAW' },
    ];
    const w = mountModal({ transactions, canOpenOrder: true });
    const links = w.findAll('[data-testid="tx-order-link"]');
    expect(links).toHaveLength(1);
    expect(links[0].attributes('href')).toBe(`/console/orders/${ORDER_ID}`);
    expect(links[0].text()).toBe('FH-0012');
    expect(w.findAll('li')).toHaveLength(3);
    expect(w.findAll('li')[0].text()).toContain('2 bút toán trong trang này');
    expect(w.findAll('li')[1].find('a').exists()).toBe(false);
    expect(w.get('[data-testid="tx-withdrawal-status"]').text()).toContain('đang chuyển về ngân hàng');
    expect(w.text()).not.toContain('raw-ref');

    expect(mountModal({ transactions, canOpenOrder: false }).find('a').exists()).toBe(false);
  });
});
