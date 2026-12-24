import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import TechnicianWalletHistoryModal from '../src/components/console/wallets/TechnicianWalletHistoryModal.vue';
import { formatWalletTxType } from '../src/utils/formatters';

// L08-9/L08-10: honest ledger labels. An adjustment names no actor; a line reads "Đã ghi sổ", not a payout result;
// the raw reference id is never printed; only a SERVICE_ORDER line links to its order, and only for a viewer
// holding both order:read_related and invoice:read_related. Other references never get a guessed link.
const ORDER_ID = '11111111-2222-4333-8444-555555555555';
const ACTOR_ID = '99999999-8888-4777-8666-555555555555';
const line = (over: Record<string, unknown>) => ({
  id: String(over.id), walletId: 'w-1', type: 'ADJUSTMENT', amount: 50_000, balanceBefore: 100_000, balanceAfter: 150_000,
  createdAt: '2026-12-20T03:00:00Z', referenceType: null, referenceId: null, description: null, ...over,
});
// L08: the server resolves each line's link; ids it cannot vouch for are null.
const link = (source: string, over: Record<string, unknown> = {}) => ({
  source, serviceOrderId: null, serviceOrderCode: null, warrantyClaimId: null,
  withdrawalRequestId: null, withdrawalStatus: null, voucherEntryKind: null, ...over,
});
const transactions = [
  line({ id: 'a1', referenceType: 'ADMIN_ADJUSTMENT', referenceId: ACTOR_ID, description: 'Bù phí đi lại', link: link('ADMIN_ADJUSTMENT') }),
  line({ id: 'a2', balanceBefore: 150_000, balanceAfter: 100_000, referenceType: 'WARRANTY_CLAIM', referenceId: 'claim-1', link: link('WARRANTY_CLAIM') }),
  line({ id: 'o1', type: 'ONLINE_EARNING', referenceType: 'SERVICE_ORDER', referenceId: ORDER_ID, link: link('SERVICE_ORDER', { serviceOrderId: ORDER_ID }) }),
  line({ id: 'v1', referenceType: 'VOUCHER_FUNDING', referenceId: 'fund-1', link: link('VOUCHER_FUNDING', { voucherEntryKind: 'CASH_TECH_CREDIT' }) }),
  line({ id: 'w1', type: 'WITHDRAW', balanceBefore: 150_000, balanceAfter: 100_000, referenceType: 'WITHDRAWAL_REQUEST', referenceId: 'wd-1', link: link('WITHDRAWAL_REQUEST') }),
  line({ id: 'x1', type: 'TOP_UP', referenceType: 'SOMETHING_NEW', referenceId: 'ref-x', link: link('UNKNOWN') }),
];
const mountWith = (canOpenOrder: boolean) => mount(TechnicianWalletHistoryModal, {
  props: { open: true, technician: { id: 't-1', name: 'Trần Văn A' }, transactions: transactions as never, canOpenOrder },
  global: { stubs: { Teleport: true, RouterLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } },
});
const items = (w: ReturnType<typeof mountWith>) => w.findAll('li');

describe('L08-10 · honest wallet line labels', () => {
  it('never says an adjustment was made by Admin, here or on the technician page', () => {
    const w = mountWith(true);
    expect(w.text()).not.toMatch(/Admin/);
    expect(items(w)[0].text()).toContain('Điều chỉnh tăng số dư');
    expect(items(w)[1].text()).toContain('Điều chỉnh giảm số dư');
    expect(formatWalletTxType('ADJUSTMENT', { balanceBefore: 1, balanceAfter: 2 }).label).not.toMatch(/Admin/);
  });

  it('shows "Đã ghi sổ" on every line and never prints a raw reference id', async () => {
    const w = mountWith(true);
    // An order's lines sit inside its group until it is opened.
    await w.get('[data-testid="tx-order-toggle"]').trigger('click');
    expect(w.findAll('[data-testid="tx-recorded"]')).toHaveLength(transactions.length);
    expect(w.text()).not.toMatch(/Thành công|Đã trừ/);
    for (const id of [ACTOR_ID, ORDER_ID, 'claim-1', 'fund-1', 'wd-1', 'ref-x']) expect(w.text()).not.toContain(id);
    expect(items(w)[0].text()).toContain('Bù phí đi lại');
  });

  it('names the source only from the stored reference type', () => {
    const w = mountWith(false);
    expect(items(w)[1].get('[data-testid="tx-source"]').text()).toContain('Bảo hành');
    expect(items(w)[2].get('[data-testid="tx-source"]').text()).toContain('Đơn sửa chữa');
    expect(items(w)[3].get('[data-testid="tx-source"]').text()).toContain('Voucher');
    expect(items(w)[4].get('[data-testid="tx-source"]').text()).toContain('Yêu cầu rút tiền');
    expect(items(w)[0].find('[data-testid="tx-source"]').exists()).toBe(false);
    expect(items(w)[5].find('[data-testid="tx-source"]').exists()).toBe(false);
  });
});

describe('L08-9 · link to the order', () => {
  it('links only the SERVICE_ORDER line, to that order, when the viewer may read order and invoice', () => {
    const w = mountWith(true);
    const links = w.findAll('[data-testid="tx-order-link"]');
    expect(links).toHaveLength(1);
    expect(links[0].attributes('href')).toBe(`/console/orders/${ORDER_ID}`);
    expect(items(w)[2].find('[data-testid="tx-order-link"]').exists()).toBe(true);
  });

  it('shows the order as plain text without the permissions', () => {
    const w = mountWith(false);
    expect(w.find('[data-testid="tx-order-link"]').exists()).toBe(false);
    expect(w.find('a').exists()).toBe(false);
  });
});
