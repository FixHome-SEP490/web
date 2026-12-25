import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// F01: the history's balance comes from that technician's wallet (both ways in give the same numbers); a withdrawal
// amount is never shown as a balance; unknown stays unknown; a late answer for another technician is dropped.
const { walletApi } = vi.hoisted(() => ({
  walletApi: {
    listWallets: vi.fn(), listWithdrawals: vi.fn(), getPayoutOverview: vi.fn(), getWalletConfig: vi.fn(),
    getWalletTransactions: vi.fn(), getWalletDetail: vi.fn(), getWalletTransactionSummary: vi.fn(),
  },
}));
vi.mock('../src/api/wallet.api', () => ({ walletApi }));
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
import ConsoleWalletsPage from '../src/pages/console/ConsoleWalletsPage.vue';

const tech = (id: string, name: string) => ({ id, fullName: name, phoneNumber: '0900000000', email: `${id}@example.test` });
const walletRow = { id: 'w-1', technicianId: 't-1', balance: 1_250_000, updatedAt: '2026-12-20T00:00:00Z', eligibleForJobs: true, technician: tech('t-1', 'Trần Văn A') };
const wdRow = {
  id: 'wd-1', walletId: 'w-1', technicianId: 't-1', amount: 300_000, bankName: 'VCB', bankAccountNumber: '0123456789',
  bankAccountName: 'TRAN VAN A', status: 'PENDING', requestedAt: '2026-12-20T00:00:00Z', technician: tech('t-1', 'Trần Văn A'),
};
const summary = (technicianId: string, balance: number, available: number) => ({
  id: `w-${technicianId}`, technicianId, balance, availableBalance: available, pendingWithdrawal: 300_000, processingWithdrawal: 0,
  minimumBalance: 200_000, minimumWithdrawal: 50_000, withdrawableBalance: available, eligibleForJobs: true,
});
const stubs = {
  FhButton: { props: ['disabled', 'loading'], emits: ['click'], template: '<button :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>' },
  FhStatusPill: { props: ['status', 'label'], template: '<span>{{ label || status }}</span>' },
  Teleport: true,
};
const historyButtons = (w: VueWrapper) => w.findAll('button').filter((b) => b.text().includes('Xem lịch sử'));
const header = (w: VueWrapper) => w.get('#tx-modal-title').element.parentElement!.textContent ?? '';

describe('F01 · technician wallet history balance', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    walletApi.listWallets.mockResolvedValue({ data: [walletRow], meta: { total: 1, totalPages: 1 } });
    walletApi.listWithdrawals.mockResolvedValue({ data: [wdRow], meta: { total: 1, totalPages: 1 } });
    walletApi.getPayoutOverview.mockResolvedValue({ provider: 'disabled', sourceBalance: null, paidOut: { count: 0, amount: 0 }, processing: { count: 0, amount: 0 }, pending: { count: 0, amount: 0 }, failed: { count: 0, amount: 0 } });
    walletApi.getWalletTransactions.mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } });
  });

  it('both ways in show the wallet balance and available amount, never the withdrawal amount', async () => {
    walletApi.getWalletDetail.mockResolvedValue(summary('t-1', 1_250_000, 750_000));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await historyButtons(w)[0].trigger('click');
    await flushPromises();
    const fromList = header(w);
    const summaryFromList = w.get('[data-testid="tx-wallet-summary"]').text();
    expect(w.get('[data-testid="tx-wallet-balance"]').text()).toMatch(/1\.250\.000/);
    expect(w.get('[data-testid="tx-wallet-available"]').text()).toMatch(/750\.000/);
    await w.get('button[aria-label="Đóng"]').trigger('click');

    await w.findAll('button').find((b) => b.text().includes('Yêu cầu rút tiền'))!.trigger('click');
    await flushPromises();
    await historyButtons(w)[0].trigger('click');
    await flushPromises();
    expect(w.get('[data-testid="tx-wallet-balance"]').text()).toMatch(/1\.250\.000/);
    expect(w.get('[data-testid="tx-wallet-balance"]').text()).not.toMatch(/300\.000/);
    expect(header(w).replace(/· Số TK.*/, '')).toBe(fromList.replace(/· Số TK.*/, ''));
    // Every wallet figure (reserve, withdrawable, minimum, …) matches between the two ways in, not only the balance.
    expect(w.get('[data-testid="tx-wallet-summary"]').text()).toBe(summaryFromList);
    expect(walletApi.getWalletDetail).toHaveBeenCalledWith('t-1');
  });

  it('a failed wallet read says "Chưa tải được"; loading and an empty history read differently', async () => {
    let fail: (reason: unknown) => void = () => {};
    walletApi.getWalletDetail.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await historyButtons(w)[0].trigger('click');
    await flushPromises();
    expect(w.find('[data-testid="tx-wallet-loading"]').exists()).toBe(true);
    fail(new Error('mất kết nối'));
    await flushPromises();
    expect(w.get('[data-testid="tx-wallet-unknown"]').text()).toContain('Chưa tải được');
    expect(w.find('[data-testid="tx-wallet-balance"]').exists()).toBe(false);
  });

  it('a late answer for the previous technician is dropped', async () => {
    walletApi.listWallets.mockResolvedValue({ data: [walletRow, { ...walletRow, id: 'w-2', technicianId: 't-2', technician: tech('t-2', 'Lê Thị B') }], meta: { total: 2, totalPages: 1 } });
    const pending: Record<string, (value: unknown) => void> = {};
    walletApi.getWalletDetail.mockImplementation((id: string) => new Promise((resolve) => { pending[id] = resolve; }));
    const w = mount(ConsoleWalletsPage, { global: { stubs } });
    await flushPromises();
    await historyButtons(w)[0].trigger('click');
    await w.get('button[aria-label="Đóng"]').trigger('click');
    await historyButtons(w)[1].trigger('click');
    pending['t-2'](summary('t-2', 90_000, 0));
    pending['t-1'](summary('t-1', 1_250_000, 750_000));
    await flushPromises();
    expect(header(w)).toContain('Lê Thị B');
    expect(w.get('[data-testid="tx-wallet-balance"]').text()).toMatch(/90\.000/);
    expect(w.get('[data-testid="tx-wallet-balance"]').text()).not.toMatch(/1\.250\.000/);
  });
});
