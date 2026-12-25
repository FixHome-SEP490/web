import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const { walletApi, smFinanceTraceApi } = vi.hoisted(() => ({
  walletApi: { getWalletTransactions: vi.fn() },
  smFinanceTraceApi: { get: vi.fn() },
}));
vi.mock('../src/api/wallet.api', () => ({ walletApi }));
vi.mock('../src/api/sm-finance-trace.api', () => ({ smFinanceTraceApi }));

import TechnicianWalletHistoryModal from '../src/components/console/wallets/TechnicianWalletHistoryModal.vue';
import { lineMovement, movementTotal, orderEarningRows, orderRefund } from '../src/utils/wallet-order-group';

const ORDER = '11111111-2222-4333-8444-555555555555';
const line = (id: string, signedAmount: number | null, orderId: string | null = ORDER, over: Record<string, unknown> = {}) => ({
  id, walletId: 'w-1', type: 'ADJUSTMENT', amount: Math.abs(signedAmount ?? 5), signedAmount, balanceBefore: 0, balanceAfter: signedAmount ?? Number.NaN,
  createdAt: '2026-12-20T03:00:00Z', referenceType: 'SERVICE_ORDER',
  link: { source: 'SERVICE_ORDER', serviceOrderId: orderId, serviceOrderCode: orderId ? 'FH-0012' : null, warrantyClaimId: null, withdrawalRequestId: null, withdrawalStatus: null, voucherEntryKind: null },
  ...over,
});
const invoice = {
  laborTotal: 300_000, partsTotal: 100_000, commissionAmount: 45_000, partsWarrantyOpsFee: 1_500, fixHomePartsTotal: 0, shippingFee: 0, grandTotal: 400_000,
};
const page = (rows: unknown[], total = rows.length) => ({ data: rows, meta: { page: 1, limit: 100, total, totalPages: 1 } });
const mountModal = (transactions: unknown[], props: Record<string, unknown> = {}) => mount(TechnicianWalletHistoryModal, {
  props: { open: true, technician: { id: 't-1', name: 'Trần Văn A' }, transactions: transactions as never, canOpenOrder: true, accessToken: 'token-sm', ...props },
  global: { stubs: { Teleport: true, RouterLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } },
});

beforeEach(() => vi.resetAllMocks());

describe('wallet history grouped by order', () => {
  it('one group per order at its newest line; top-ups and withdrawals stay on their own', () => {
    const w = mountModal([line('a', 50_000), line('t', 20_000, null, { type: 'TOP_UP' }), line('b', -10_000), line('w', -5_000, null, { type: 'WITHDRAW' })]);
    const rows = w.findAll('li');
    expect(rows).toHaveLength(3);
    expect(rows[0].text()).toContain('FH-0012');
    expect(rows[0].text()).toContain('2 bút toán trong trang này');
    expect(rows[0].get('[data-testid="tx-order-total"]').text()).toMatch(/\+40\.000\s₫\s*trong trang này/);
    expect(rows[1].find('[data-testid="tx-order-group"]').exists()).toBe(false);
    expect(rows[1].text()).toContain('Nạp tiền vào ví');
    expect(walletApi.getWalletTransactions).not.toHaveBeenCalled();
  });

  it('opening reads every line of the order and the invoice breakdown, never added to the movement', async () => {
    walletApi.getWalletTransactions.mockResolvedValue(page([line('a', 50_000), line('b', -10_000), line('older', -4_000)]));
    smFinanceTraceApi.get.mockResolvedValue({ invoice });
    const w = mountModal([line('a', 50_000), line('b', -10_000)]);
    await w.get('[data-testid="tx-order-toggle"]').trigger('click');
    await flushPromises();
    expect(walletApi.getWalletTransactions).toHaveBeenCalledWith('t-1', { page: 1, limit: 100, serviceOrderId: ORDER });
    expect(smFinanceTraceApi.get).toHaveBeenCalledWith(ORDER, expect.objectContaining({ accessToken: 'token-sm' }), false);
    expect(w.get('[data-testid="tx-order-total"]').text()).toMatch(/\+36\.000\s₫\s*cả đơn/);
    expect(w.findAll('[data-testid="tx-order-panel"] [data-testid="tx-line"]')).toHaveLength(3);
    expect(w.get('[data-testid="tx-order-labor"]').text()).toContain('300.000');
    expect(w.get('[data-testid="tx-order-parts"]').text()).toContain('100.000');
    expect(w.get('[data-testid="tx-order-platformFee"]').text()).toContain('46.500');
    expect(w.get('[data-testid="tx-order-net"]').text()).toContain('353.500');
  });

  it('a partial or failed read keeps "trong trang này" and offers a retry; the failed part alone is read again', async () => {
    walletApi.getWalletTransactions.mockResolvedValueOnce(page([line('a', 50_000)], 9)).mockResolvedValueOnce(page([], 9));
    smFinanceTraceApi.get.mockResolvedValue({ invoice: null });
    const w = mountModal([line('a', 50_000)]);
    await w.get('[data-testid="tx-order-toggle"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-testid="tx-order-total"]').text()).toContain('trong trang này');
    for (const key of ['labor', 'parts', 'platformFee', 'net']) expect(w.get(`[data-testid="tx-order-${key}"] dd`).text()).toBe('—');
    walletApi.getWalletTransactions.mockResolvedValueOnce(page([line('a', 50_000)]));
    await w.get('[data-testid="tx-order-lines-error"] button').trigger('click');
    await flushPromises();
    expect(w.get('[data-testid="tx-order-total"]').text()).toContain('cả đơn');
    expect(smFinanceTraceApi.get).toHaveBeenCalledTimes(1);
  });

  it('drops a late answer once another page of the list is shown', async () => {
    let late!: (value: unknown) => void;
    walletApi.getWalletTransactions.mockReturnValue(new Promise((resolve) => { late = resolve; }));
    smFinanceTraceApi.get.mockReturnValue(new Promise(() => undefined));
    const w = mountModal([line('a', 50_000)]);
    await w.get('[data-testid="tx-order-toggle"]').trigger('click');
    await w.setProps({ transactions: [line('b', -10_000)] as never });
    late(page([line('a', 50_000), line('b', -10_000)]));
    await flushPromises();
    expect(w.get('[data-testid="tx-order-total"]').text()).toMatch(/-10\.000\s₫\s*trong trang này/);
    expect(w.find('[data-testid="tx-order-panel"]').exists()).toBe(false);
  });

  it('an unknown figure stays unknown, never 0', () => {
    expect(lineMovement(line('a', null) as never)).toBeNull();
    expect(movementTotal([line('a', 5), line('b', null)] as never)).toBeNull();
    const rows = orderEarningRows({ ...invoice, commissionAmount: null } as never);
    expect(rows.find((r) => r.key === 'platformFee')?.value).toBeNull();
    expect(rows.find((r) => r.key === 'net')?.value).toBeNull();
    const all = orderEarningRows({ ...invoice, fixHomePartsTotal: 60_000, shippingFee: 20_000 } as never);
    expect(all.find((r) => r.key === 'net')?.value).toBe(273_500);
    expect(all.map((r) => r.key)).toEqual(['labor', 'parts', 'platformFee', 'fixHomeParts', 'shipping', 'net']);
  });

  it('an order the SM asked for opens by itself, with the refund on its own line', async () => {
    walletApi.getWalletTransactions.mockResolvedValue(page([line('a', 50_000)]));
    const refunds = { customerWalletTransactions: [{ id: 'r1', amount: 30_000 }, { id: 'r2', amount: 20_000 }] };
    smFinanceTraceApi.get.mockResolvedValue({ invoice, refunds });
    const w = mountModal([line('a', 50_000)], { pick: { dateFrom: '', dateTo: '', order: 'FH-0012' } });
    await flushPromises();
    expect(w.get('[data-testid="tx-order-refund"]').text()).toMatch(/50\.000\s₫\s*\(2 lần/);
    expect(w.get('[data-testid="tx-order-net"]').text()).toContain('353.500');
    expect(w.get('[data-testid="tx-order-platformFee"]').text()).toContain('Hoa hồng');
    expect(smFinanceTraceApi.get).toHaveBeenCalledTimes(1);
  });

  it('no refund recorded or sent shows no refund line; an unreadable amount is unknown', () => {
    expect(orderRefund(undefined)).toBeNull();
    expect(orderRefund({ customerWalletTransactions: [] })).toBeNull();
    expect(orderRefund({ customerWalletTransactions: [{ id: 'r', amount: null, createdAt: null, warrantyClaimId: null }] })).toEqual({ count: 1, amount: null });
  });

  it('top-ups, withdrawals and adjustments say they belong to no order; an order line never does', () => {
    const none = (id: string, source: string) => line(id, 5_000, null, { referenceType: source, link: { ...line(id, 1, null).link, source } });
    const w = mountModal([none('t', 'TOP_UP'), none('w', 'WITHDRAWAL_REQUEST'), none('x', 'ADMIN_ADJUSTMENT'), line('u', 5_000, null)]);
    expect(w.findAll('li').map((li) => li.find('[data-testid="tx-no-order"]').exists())).toEqual([true, true, true, false]);
    expect(w.find('a').exists()).toBe(false);
  });
});
