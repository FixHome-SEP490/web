import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';

// D4: a service manager gets a technician's phone and email masked and searches by name only; an Admin is unchanged.
const { walletApi, downloadCsv, cooperationList } = vi.hoisted(() => ({
  walletApi: { listWallets: vi.fn(), listWithdrawals: vi.fn(), getPayoutOverview: vi.fn(), getWalletConfig: vi.fn() },
  downloadCsv: vi.fn(),
  cooperationList: vi.fn(),
}));
vi.mock('../src/api/wallet.api', () => ({ walletApi }));
vi.mock('../src/utils/csv-export', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/utils/csv-export')>()), downloadCsv }));
vi.mock('../src/api/technician-cooperation.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/technician-cooperation.api')>()),
  technicianCooperationApi: { list: cooperationList, detail: vi.fn(), decide: vi.fn() },
}));
import ConsoleWalletsPage from '../src/pages/console/ConsoleWalletsPage.vue';
import TechnicianCooperationTab from '../src/components/console/TechnicianCooperationTab.vue';

const technician = { id: 't-1', fullName: 'Thợ Mẫu', phoneNumber: '09****123', email: 't***@example.test' };
const signIn = (role: UserRole) => useAuthStore().setAuth('token-x', {
  id: 'staff-1', email: 'staff@example.test', fullName: 'Nhân viên', role, status: 'active', permissions: ['technician_cooperation:read'],
});

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  vi.resetAllMocks();
  walletApi.listWallets.mockResolvedValue({ data: [{ id: 'w-1', technicianId: 't-1', balance: 1, updatedAt: '2026-12-20T00:00:00Z', eligibleForJobs: true, technician }], meta: { total: 1, totalPages: 1 } });
  walletApi.listWithdrawals.mockResolvedValue({ data: [{ id: 'wd-1', walletId: 'w-1', technicianId: 't-1', amount: 10_000, bankName: 'Ngân hàng mẫu', bankAccountNumber: '***789', bankAccountName: 'THO MAU', status: 'PENDING', requestedAt: '2026-12-20T00:00:00Z', technician }], meta: { total: 1, totalPages: 1 } });
  walletApi.getPayoutOverview.mockRejectedValue(new Error('not needed'));
  walletApi.getWalletConfig.mockRejectedValue(new Error('not needed'));
  cooperationList.mockResolvedValue({ items: [], total: 0 });
});

describe('technician contact on staff money and cooperation lists (D4)', () => {
  it.each([
    [UserRole.SERVICE_MANAGER, 'Tìm theo họ tên...', false, 'Họ tên'],
    [UserRole.ADMIN, 'Tìm theo tên, email, số điện thoại...', true, 'Tên, email hoặc số điện thoại'],
  ])('%s: search words and the phone column of the export', async (role, placeholder, hasPhone, cooperationPlaceholder) => {
    signIn(role);
    const wrapper = mount(ConsoleWalletsPage, { global: { stubs: { RouterLink: true } } });
    await flushPromises();
    expect(wrapper.get('input[type="search"]').attributes('placeholder')).toBe(placeholder);
    expect(wrapper.text()).toContain('09****123');
    await wrapper.findAll('button').find((b) => b.text().includes('Yêu cầu rút tiền'))!.trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="withdrawals-export"]').trigger('click');
    await flushPromises();
    const rows = downloadCsv.mock.calls[0][1] as unknown[][];
    const [header, first, total] = rows.slice(2);
    expect(header.includes('Số điện thoại')).toBe(hasPhone);
    expect(first.includes('09****123')).toBe(hasPhone);
    expect(first).toHaveLength(header.length);
    expect(total.indexOf(10_000)).toBe(header.indexOf('Số tiền (VNĐ)'));
    wrapper.unmount();
    const tab = mount(TechnicianCooperationTab);
    await flushPromises();
    expect(tab.html()).toContain(`placeholder="${cooperationPlaceholder}"`);
    tab.unmount();
  });
});

it('says why a technician is not eligible: he stopped cooperating, or his balance is low (P2-01)', async () => {
  const row = (id: string, balance: number) => ({ id, technicianId: id, balance, minimumBalance: 200_000, updatedAt: '2026-12-20T00:00:00Z', eligibleForJobs: false, technician });
  const labels = async (balance: number) => {
    walletApi.listWallets.mockResolvedValue({ data: [row('w-2', balance)], meta: { total: 1, totalPages: 1 } });
    signIn(UserRole.ADMIN);
    const wrapper = mount(ConsoleWalletsPage, { global: { stubs: { RouterLink: true } } });
    await flushPromises();
    const text = wrapper.text();
    wrapper.unmount();
    return [text.includes('Đã dừng hợp tác'), text.includes('Dưới mức ký quỹ')];
  };
  expect(await labels(500_000)).toEqual([true, false]);
  expect(await labels(100_000)).toEqual([false, true]);
});
