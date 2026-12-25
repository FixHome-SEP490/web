import { describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const get = vi.hoisted(() => vi.fn());
vi.mock('../src/api/sm-finance-trace.api', () => ({ smFinanceTraceApi: { get } }));

import SmWarrantyMoneyBlock from '../src/components/console/SmWarrantyMoneyBlock.vue';

const props = { orderId: 'o1', claimId: 'c1', accessToken: 'tok', sessionKey: 's', canRead: true };
const mountBlock = (p: Record<string, unknown> = {}) => mount(SmWarrantyMoneyBlock, {
  props: { ...props, ...p },
  global: { stubs: { FhMoney: { props: ['amount'], template: '<span>{{ amount }} ₫</span>' }, 'router-link': { template: '<a><slot /></a>' } } },
});

describe('SM warranty money block', () => {
  it('shows only the claim money: advance, replacement pay, parts charge and what FixHome bore', async () => {
    get.mockResolvedValueOnce({ warranty: { claims: [
      { id: 'other', status: 'resolved', handoverCount: 0, refundAmount: null, handovers: [], walletTransactions: [{ id: 'x', kind: 'unfixed_charge', direction: 'debit', amount: 1, createdAt: null }] },
      { id: 'c1', status: 'resolved', handoverCount: 1, refundAmount: 500000, handovers: [{ sequence: 1, advanceAmount: 100000, charged: true, refundedAt: null, platformCoveredAmount: 250000 }], walletTransactions: [{ id: 't1', kind: 'replacement_payout', direction: 'credit', amount: 550000, createdAt: null }, { id: 't2', kind: 'parts_charge', direction: 'debit', amount: 200000, createdAt: null }] },
    ] } });
    const wrapper = mountBlock();
    await flushPromises();
    const text = wrapper.text();
    expect(text).toContain('Trả thợ mới (công và linh kiện)');
    expect(text).toContain('Trừ ví thợ gốc phần linh kiện (theo tiền thợ nhận)');
    expect(text).toContain('FixHome chịu');
    expect(text).toContain('250000');
    expect(text).not.toContain('Trừ thợ gốc');
  });

  it('does not fetch without permission', async () => {
    get.mockClear();
    const wrapper = mountBlock({ canRead: false });
    await flushPromises();
    expect(get).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="warranty-money-block"]').exists()).toBe(false);
  });
});
