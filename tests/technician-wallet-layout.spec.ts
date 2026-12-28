import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';

/**
 * The wallet screen after the layout clean-up (PO 10/10/2026): every money
 * action appears once, refresh is a quiet icon, and a failed list says so in
 * plain words with a way to try again.
 */

const { walletApi, cooperation } = vi.hoisted(() => ({
  cooperation: { getMine: vi.fn() },
  walletApi: {
    getMyWallet: vi.fn(),
    getMyTransactions: vi.fn(),
    getMyWithdrawals: vi.fn(),
    getMyBankAccount: vi.fn(),
    listBanks: vi.fn(),
    saveMyBankAccount: vi.fn(),
    requestWithdrawal: vi.fn(),
    topUp: vi.fn(),
  },
}));

vi.mock('../src/api/wallet.api', () => ({ walletApi }));
vi.mock('../src/api/technician-cooperation.api', () => ({ technicianCooperationSelfApi: cooperation }));
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

import TechnicianWalletPage from '../src/pages/technician/TechnicianWalletPage.vue';
import { createTestQueryClient, installQueryClient } from './support/query-client';

const WALLET = {
  id: 'w-1',
  technicianId: 't-1',
  balance: 850_000,
  pendingWithdrawal: 0,
  processingWithdrawal: 0,
  minimumBalance: 200_000,
  minimumWithdrawal: 10_000,
  availableBalance: 850_000,
  withdrawableBalance: 650_000,
  eligibleForJobs: true,
};

const stubs = {
  FhButton: {
    props: ['disabled', 'loading', 'variant', 'size'],
    emits: ['click'],
    template: '<button :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>',
  },
  FhStatusPill: { props: ['status', 'label'], template: '<span>{{ label || status }}</span>' },
  FhSkeleton: { template: '<div data-testid="skeleton" />' },
};

async function mountPage(): Promise<VueWrapper> {
  const wrapper = mount(TechnicianWalletPage, { global: { stubs } });
  await flushPromises();
  return wrapper;
}

const buttonsWith = (wrapper: VueWrapper, text: string) =>
  wrapper.findAll('button').filter((b) => b.text().includes(text));

describe('Ví kỹ thuật viên: bố cục gọn', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    walletApi.getMyWallet.mockReset();
    walletApi.getMyTransactions.mockReset();
    walletApi.getMyWallet.mockResolvedValue({ ...WALLET });
    walletApi.getMyTransactions.mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } });
    walletApi.getMyWithdrawals.mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } });
    walletApi.getMyBankAccount.mockResolvedValue(null);
    walletApi.listBanks.mockResolvedValue([]);
    cooperation.getMine.mockReset();
    cooperation.getMine.mockResolvedValue({ state: 'ACTIVE' });
  });

  it('shows a skeleton, not a spinner line, while the wallet loads', async () => {
    walletApi.getMyWallet.mockReturnValue(new Promise(() => {}));
    const wrapper = mount(TechnicianWalletPage, { global: { stubs } });
    await flushPromises();

    expect(wrapper.findAll('[data-testid="skeleton"]').length).toBeGreaterThan(0);
    expect(wrapper.text()).not.toContain('Đang tải thông tin ví');
  });

  describe('SM-07: cooperation state and deposit state', () => {
    const RouterLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
    const mountWith = async (over: Record<string, unknown>) => {
      walletApi.getMyWallet.mockResolvedValue({ ...WALLET, ...over });
      const wrapper = mount(TechnicianWalletPage, { global: { stubs: { ...stubs, 'router-link': RouterLink, RouterLink } } });
      await flushPromises();
      return wrapper;
    };
    const exited = { cooperationState: 'EXITED', eligibleForJobs: false, minimumReleased: false, retainedBalance: 150_000, obligationsClearedAt: null,
      balance: 150_000, availableBalance: 150_000, withdrawableBalance: 0 };

    it('EXITED with old work: "Đã dừng hợp tác", what stays back and why, a link to it, no deposit and no top-up prompt', async () => {
      const wrapper = await mountWith(exited);
      expect(wrapper.get('[data-testid="wallet-job-state"]').text()).toBe('Đã dừng hợp tác');
      expect(wrapper.text()).not.toMatch(/Dưới mức ký quỹ|ngưỡng nhận việc|Nạp thêm/i);
      expect(wrapper.find('[data-testid="wallet-below-threshold"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="wallet-retained"]').text()).toContain('150.000');
      expect(wrapper.get('[data-testid="wallet-retained-why"]').text()).toContain('tới khi đơn, bảo hành và yêu cầu bảo hành cũ kết thúc');
      expect(wrapper.get('[data-testid="wallet-obligations-link"]').attributes('href')).toBe('/tech/cooperation#nghia-vu');
    });

    it('holds even when the separate cooperation read failed', async () => {
      cooperation.getMine.mockRejectedValue(new Error('offline'));
      const wrapper = await mountWith(exited);
      expect(wrapper.get('[data-testid="wallet-job-state"]').text()).toBe('Đã dừng hợp tác');
    });

    it('EXITED and cleared: the server time, everything withdrawable, nothing kept back', async () => {
      const wrapper = await mountWith({ ...exited, minimumReleased: true, retainedBalance: 0, withdrawableBalance: 150_000, obligationsClearedAt: '2026-12-26T03:00:00.000Z' });
      expect(wrapper.get('[data-testid="wallet-cooperation-exited"]').text()).toContain('đã thanh lý lúc 10:00 26/12/2026');
      expect(wrapper.find('[data-testid="wallet-retained-why"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="wallet-job-state"]').text()).toBe('Đã dừng hợp tác');
    });

    it('EXITED and cleared with an empty wallet does not offer to withdraw nothing, and no line speaks of the deposit', async () => {
      const wrapper = await mountWith({ ...exited, balance: 0, availableBalance: 0, minimumReleased: true, retainedBalance: 0, obligationsClearedAt: '2026-12-26T03:00:00.000Z' });
      expect(wrapper.get('[data-testid="wallet-cooperation-exited"]').text()).toMatch(/đã thanh lý lúc 10:00 26\/12\/2026\.$/);
      expect(wrapper.text()).not.toMatch(/ký quỹ/i);
    });

    it('ACTIVE below the minimum still says "Dưới mức ký quỹ" and asks for a top-up', async () => {
      const wrapper = await mountWith({ cooperationState: 'ACTIVE', eligibleForJobs: false, balance: 150_000, availableBalance: 150_000, withdrawableBalance: 0, retainedBalance: 150_000 });
      expect(wrapper.get('[data-testid="wallet-job-state"]').text()).toBe('Dưới mức ký quỹ');
      expect(wrapper.get('[data-testid="wallet-below-threshold"]').text()).toContain('Nạp thêm để nhận việc lại');
      expect(wrapper.find('[data-testid="wallet-retained"]').exists()).toBe(false);
    });

    it('ACTIVE above the minimum is unchanged', async () => {
      const wrapper = await mountWith({});
      expect(wrapper.get('[data-testid="wallet-job-state"]').text()).toBe('Đủ điều kiện nhận việc');
    });
  });

  it('refresh is one icon button with a label for screen readers', async () => {
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="tech-wallet-header-artwork"]').attributes('src')).toBe('/images/ui/wallet-3d.png');
    const refresh = wrapper.findAll('button[aria-label="Làm mới"]');

    expect(refresh).toHaveLength(1);
    expect(refresh[0].text()).toBe('');
    expect(buttonsWith(wrapper, 'Làm mới')).toHaveLength(0);

    await refresh[0].trigger('click');
    await flushPromises();
    expect(walletApi.getMyWallet).toHaveBeenCalledTimes(2);
  });

  it('a negative, ineligible wallet shows one warning and a single top-up button', async () => {
    walletApi.getMyWallet.mockResolvedValue({ ...WALLET, balance: -50_000, eligibleForJobs: false, withdrawableBalance: 0 });
    const wrapper = await mountPage();

    expect(wrapper.text()).toContain('Số dư đang âm');
    expect(wrapper.text()).not.toContain('Số dư dưới ngưỡng nhận việc (ký quỹ)');
    // The ledger filter chip "Nạp tiền" is a filter, not a top-up action.
    expect(buttonsWith(wrapper, 'Nạp tiền vào ví')).toHaveLength(1);
    expect(buttonsWith(wrapper, 'Nạp tiền ngay')).toHaveLength(0);
    expect(buttonsWith(wrapper, 'Thanh toán công nợ')).toHaveLength(0);
  });

  it('an ineligible wallet says why in one line, without a second top-up button', async () => {
    walletApi.getMyWallet.mockResolvedValue({ ...WALLET, balance: 100_000, eligibleForJobs: false, withdrawableBalance: 0 });
    const wrapper = await mountPage();

    expect(wrapper.text()).toContain('Số dư dưới ngưỡng nhận việc (ký quỹ)');
    expect(wrapper.text()).toContain('bạn tạm không nhận lời mời mới');
    // The ledger filter chip "Nạp tiền" is a filter, not a top-up action.
    expect(buttonsWith(wrapper, 'Nạp tiền vào ví')).toHaveLength(1);
    expect(buttonsWith(wrapper, 'Nạp tiền ngay')).toHaveLength(0);
  });

  it('after stopping cooperation, the below-threshold notice no longer asks to top up to take jobs again', async () => {
    walletApi.getMyWallet.mockResolvedValue({ ...WALLET, balance: 100_000, eligibleForJobs: false, withdrawableBalance: 0 });
    cooperation.getMine.mockResolvedValue({ state: 'EXITED' });
    const wrapper = await mountPage();

    expect(wrapper.find('[data-testid="wallet-below-threshold"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Nạp thêm để nhận việc lại');
    const exited = wrapper.get('[data-testid="wallet-cooperation-exited"]');
    expect(exited.attributes('role')).toBe('status');
    expect(exited.text()).toBe('Bạn đã dừng hợp tác với FixHome nên không nhận đơn mới.');
  });

  it('a failed cooperation read keeps the below-threshold notice (no guess)', async () => {
    walletApi.getMyWallet.mockResolvedValue({ ...WALLET, balance: 100_000, eligibleForJobs: false, withdrawableBalance: 0 });
    cooperation.getMine.mockRejectedValue(new Error('Network Error'));
    const wrapper = await mountPage();

    expect(wrapper.find('[data-testid="wallet-cooperation-exited"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="wallet-below-threshold"]').text()).toContain('Nạp thêm để nhận việc lại');
  });

  it('shows each balance figure once', async () => {
    const wrapper = await mountPage();
    const text = wrapper.text();

    expect(text.split('Có thể rút').length - 1).toBe(1);
    expect(text.split('Ngưỡng nhận việc (ký quỹ)').length - 1).toBe(1);
    expect(text.split('Đang chuyển về ngân hàng').length - 1).toBe(1);
  });

  it('says on screen why withdrawing is blocked, not only in a tooltip', async () => {
    walletApi.getMyWallet.mockResolvedValue({ ...WALLET, processingWithdrawal: 50_000 });
    const wrapper = await mountPage();

    expect(wrapper.text()).toContain('Bạn có lệnh rút đang được chuyển về ngân hàng.');
  });

  it('a failed history list shows a plain line and retries', async () => {
    walletApi.getMyTransactions
      .mockRejectedValueOnce({ response: { status: 500, data: { error: { code: 'INTERNAL', message: 'Internal server error' } } } })
      .mockResolvedValueOnce({ data: [], meta: { total: 0, totalPages: 1 } });
    const wrapper = await mountPage();

    expect(wrapper.text()).toContain('Không thể tải biến động số dư. Vui lòng thử lại.');
    expect(wrapper.text()).not.toMatch(/Internal server error|INTERNAL|500/);

    await buttonsWith(wrapper, 'Thử lại')[0].trigger('click');
    await flushPromises();
    expect(walletApi.getMyTransactions).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('Chưa có biến động số dư.');
  });

  it('keeps the top-up form open after an error so the amount can be fixed', async () => {
    const wrapper = await mountPage();
    await buttonsWith(wrapper, 'Nạp tiền vào ví')[0].trigger('click');

    const amount = wrapper.get('#topup-amount');
    await amount.setValue(5_000);
    await buttonsWith(wrapper, 'Nạp tiền qua VNPay')[0].trigger('click');

    expect(wrapper.text()).toContain('Số tiền nạp tối thiểu là 10.000 ₫');
    expect(wrapper.find('#topup-amount').exists()).toBe(true);
    expect(walletApi.topUp).not.toHaveBeenCalled();
  });

  it('a ledger line for a repair job is a real button that opens the job', async () => {
    walletApi.getMyTransactions.mockResolvedValue({
      data: [
        {
          id: 'tx-1',
          type: 'ONLINE_EARNING',
          amount: 300_000,
          balanceAfter: 1_150_000,
          referenceType: 'SERVICE_ORDER',
          referenceId: 'so-9',
          description: 'Thu nhập đơn online',
          createdAt: '2026-10-09T03:00:00Z',
        },
      ],
      meta: { total: 1, totalPages: 1 },
    });
    const wrapper = await mountPage();
    const row = wrapper.findAll('button[title="Mở đơn sửa chữa liên quan"]');

    expect(row).toHaveLength(1);
    expect(row[0].text()).toContain('Số dư sau');
  });

  // L06: the security reserve shows only when the server says a positive amount; the caption says what was taken out.
  it('shows "Khoản bảo đảm đang giữ" only when securityReserveHeld > 0', async () => {
    for (const securityReserveHeld of [undefined, null, 0]) {
      walletApi.getMyWallet.mockResolvedValue({ ...WALLET, securityReserveHeld });
      const wrapper = await mountPage();
      expect(wrapper.find('[data-testid="wallet-security-reserve"]').exists()).toBe(false);
      expect(wrapper.text()).not.toContain('Khoản bảo đảm đang giữ');
      wrapper.unmount();
      // Each case reads its own wallet, not the previous answer from the cache.
      installQueryClient(createTestQueryClient());
    }
    walletApi.getMyWallet.mockResolvedValue({ ...WALLET, securityReserveHeld: 300_000 });
    const wrapper = await mountPage();
    const row = wrapper.get('[data-testid="wallet-security-reserve"]');
    expect(row.text()).toContain('Khoản bảo đảm đang giữ');
    expect(row.text()).toContain('300.000');
    expect(wrapper.text()).toContain('Ngưỡng nhận việc (ký quỹ)');
    wrapper.unmount();
  });

  it('the withdraw caption names the threshold kept back, and never a security reserve (PO 26/12/2026)', async () => {
    walletApi.getMyBankAccount.mockResolvedValue({ bankBin: '970436', bankName: 'VCB', accountNumber: '0123456789', accountName: 'NGUYEN VAN A' });
    walletApi.getMyWallet.mockResolvedValue({ ...WALLET, securityReserveHeld: 0 });
    const wrapper = await mountPage();
    await buttonsWith(wrapper, 'Rút tiền về ngân hàng')[0].trigger('click');
    await flushPromises();
    const caption = document.body.querySelector('[data-testid="withdraw-caption"]') ?? wrapper.find('[data-testid="withdraw-caption"]').element;
    expect(caption?.textContent).toContain('Đã trừ ngưỡng nhận việc (ký quỹ) 200.000');
    expect(caption?.textContent).not.toContain('khoản bảo đảm');
    wrapper.unmount();
  });

  it('once an exit is in force the caption says the whole balance can be withdrawn', async () => {
    walletApi.getMyBankAccount.mockResolvedValue({ bankBin: '970436', bankName: 'VCB', accountNumber: '0123456789', accountName: 'NGUYEN VAN A' });
    walletApi.getMyWallet.mockResolvedValue({ ...WALLET, eligibleForJobs: false, withdrawableBalance: WALLET.availableBalance });
    const wrapper = await mountPage();
    await buttonsWith(wrapper, 'Rút tiền về ngân hàng')[0].trigger('click');
    await flushPromises();
    const caption = document.body.querySelector('[data-testid="withdraw-caption"]') ?? wrapper.find('[data-testid="withdraw-caption"]').element;
    expect(caption?.textContent).toContain('rút được cả số dư');
    expect(caption?.textContent).not.toContain('Đã trừ ngưỡng');
    wrapper.unmount();
  });
});
