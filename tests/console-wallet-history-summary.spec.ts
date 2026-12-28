import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import TechnicianWalletHistoryModal from '../src/components/console/wallets/TechnicianWalletHistoryModal.vue';

// L08-7: the SM history header shows each wallet figure on its own; a figure the server did not send is
// "Chưa có dữ liệu", never 0. PO 26/12/2026: the exit security reserve is gone, so it has no figure any more.
const summary = {
  id: 'w-1', technicianId: 't-1', balance: 1_500_000, availableBalance: 1_200_000, pendingWithdrawal: 300_000,
  processingWithdrawal: 100_000, minimumBalance: 200_000, minimumWithdrawal: 50_000, withdrawableBalance: 700_000,
  eligibleForJobs: true, securityReserveHeld: 300_000,
};
const mountWith = (wallet: unknown) => mount(TechnicianWalletHistoryModal, {
  props: { open: true, technician: { id: 't-1', name: 'Trần Văn A' }, wallet: wallet as never, transactions: [] },
  global: { stubs: { Teleport: true } },
});
const cell = (w: ReturnType<typeof mountWith>, id: string) => w.get(`[data-testid="tx-wallet-${id}"]`).text();

describe('L08-7 · SM wallet history summary', () => {
  it('shows balance, available, withdrawable, minimum, pending and processing each on its own, and no reserve', () => {
    const w = mountWith(summary);
    expect(cell(w, 'balance')).toMatch(/Số dư.*1\.500\.000/);
    expect(cell(w, 'available')).toMatch(/Khả dụng.*1\.200\.000/);
    expect(cell(w, 'withdrawable')).toMatch(/Có thể rút.*700\.000/);
    expect(cell(w, 'minimum')).toMatch(/Ký quỹ tối thiểu.*200\.000/);
    expect(cell(w, 'pending')).toMatch(/Lệnh rút đang chờ xử lý.*300\.000/);
    // PO 30/09/2026: a withdrawal is paid out at once, nobody approves it.
    expect(w.get('[data-testid="tx-wallet-summary"]').text()).not.toMatch(/duyệt/);
    expect(cell(w, 'processing')).toMatch(/Đang chuyển.*100\.000/);
    expect(w.find('[data-testid="tx-wallet-reserve"]').exists()).toBe(false);
  });

  it('labels wrap instead of being cut off on a narrow screen', () => {
    const labels = mountWith(summary).findAll('[data-testid="tx-wallet-label"]');
    expect(labels).toHaveLength(6);
    for (const label of labels) expect(label.classes()).not.toContain('truncate');
  });

  it('a figure the server did not send reads "Chưa có dữ liệu", not 0', () => {
    const w = mountWith({ ...summary, processingWithdrawal: null });
    expect(cell(w, 'processing')).toContain('Chưa có dữ liệu');
    expect(cell(w, 'processing')).not.toMatch(/0\s*₫|0 đ/);
  });

  it('a summary for another technician, or a failed read, shows no figures', () => {
    expect(mountWith({ ...summary, technicianId: 't-2' }).find('[data-testid="tx-wallet-summary"]').exists()).toBe(false);
    const failed = mountWith('error');
    expect(failed.find('[data-testid="tx-wallet-summary"]').exists()).toBe(false);
    expect(failed.get('[data-testid="tx-wallet-unknown"]').text()).toContain('Chưa tải được');
  });
});
