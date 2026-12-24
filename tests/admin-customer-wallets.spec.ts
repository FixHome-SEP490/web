import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// Admin: customer wallets (PO 09/10/2026): balances, history and a correction
// with a reason, confirmed first, never more than the balance.
const { list, detail, adjust } = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn(), adjust: vi.fn() }));
vi.mock('../src/api/admin-customer-wallets.api', () => ({ adminCustomerWalletsApi: { list, detail, adjust } }));
import apiClient from '../src/api/client';
import AdminCustomerWalletsPage from '../src/pages/console/admin/AdminCustomerWalletsPage.vue';

const row = { userId: 'c1', fullName: 'Trần Thị Khách', email: 'khach@fixhome.vn', phoneNumber: '0901111222', status: 'active', balance: 150000, updatedAt: null };
const wallet = (balance: number, extra: unknown[] = []) => ({
  customer: { id: 'c1', fullName: 'Trần Thị Khách', email: 'khach@fixhome.vn', phoneNumber: '0901111222', status: 'active' },
  balance,
  transactions: [
    ...extra,
    { id: 't2', type: 'refund', amount: 50000, balanceAfter: 150000, description: 'Hoàn tiền khiếu nại', createdAt: '2026-10-09T03:00:00Z' },
    { id: 't1', type: 'top_up', amount: 100000, balanceAfter: 100000, description: null, createdAt: '2026-10-08T03:00:00Z' },
  ],
});
const confirmButton = () => Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Điều chỉnh' && !b.closest('form'));

describe('Admin customer wallets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    list.mockResolvedValue({ data: [row], meta: { page: 1, limit: 20, total: 1, totalPages: 1, totalBalance: 150000 } });
    detail.mockResolvedValue(wallet(150000));
  });

  it('lists customers with their balance and the total FixHome holds', async () => {
    const w = mount(AdminCustomerWalletsPage);
    await flushPromises();
    expect(list).toHaveBeenCalledWith({ search: undefined, withBalance: undefined, page: 1, pageSize: 20 });
    expect(w.get('[data-testid="wallets-total"]').text()).toContain('150.000');
    expect(w.get('[data-testid="wallet-rows"]').text()).toContain('Trần Thị Khách');
    await w.get('[data-testid="wallet-with-balance"]').setValue(true);
    await flushPromises();
    expect(list).toHaveBeenLastCalledWith({ search: undefined, withBalance: true, page: 1, pageSize: 20 });
  });

  it('explains a wallet at 0 whose money is held for a guarantee, and says nothing when none is held', async () => {
    let w = mount(AdminCustomerWalletsPage);
    await flushPromises();
    expect(w.find('[data-testid="wallet-row-held"]').exists()).toBe(false);
    expect(w.find('[data-testid="wallets-total-held"]').exists()).toBe(false);
    w.unmount();
    list.mockResolvedValue({ data: [{ ...row, balance: 0, heldVnd: 50000 }], meta: { page: 1, limit: 20, total: 1, totalPages: 1, totalBalance: 0, totalHeldVnd: 50000 } });
    detail.mockResolvedValue({ ...wallet(0), heldVnd: 50000 });
    w = mount(AdminCustomerWalletsPage);
    await flushPromises();
    expect(w.get('[data-testid="wallet-row-held"]').text()).toMatch(/Đang giữ đảm bảo\s*50\.000/);
    expect(w.get('[data-testid="wallets-total-held"]').text()).toContain('50.000');
    await w.get('[data-testid="wallet-row-c1"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-testid="wallet-held"]').text()).toContain('50.000');
    w.unmount();
  });

  it('reads held money from the server, 0 on an older backend', async () => {
    const { adminCustomerWalletsApi: api } = await vi.importActual<typeof import('../src/api/admin-customer-wallets.api')>('../src/api/admin-customer-wallets.api');
    const get = vi.spyOn(apiClient, 'get');
    get.mockResolvedValueOnce({ data: { data: [{ ...row, heldVnd: '50000' }, row], meta: { page: 1, limit: 20, total: 2, totalPages: 1, totalBalance: 0, totalHeldVnd: 50000 } } });
    const read = await api.list({});
    expect(read.data.map((r) => r.heldVnd)).toEqual([50000, 0]);
    expect(read.meta.totalHeldVnd).toBe(50000);
    get.mockResolvedValueOnce({ data: { data: { ...wallet(0), heldVnd: 50000 } } });
    expect((await api.detail('c1')).heldVnd).toBe(50000);
    get.mockResolvedValueOnce({ data: { data: wallet(0) } });
    expect((await api.detail('c1')).heldVnd).toBe(0);
    get.mockRestore();
  });

  it('opens the history with the direction of each change', async () => {
    const w = mount(AdminCustomerWalletsPage);
    await flushPromises();
    await w.get('[data-testid="wallet-row-c1"]').trigger('click');
    await flushPromises();
    expect(detail).toHaveBeenCalledWith('c1');
    const history = w.get('[data-testid="wallet-history"]').text().replace(/\s+/g, ' ');
    expect(history).toContain('Hoàn tiền');
    expect(history).toContain('+50.000');
    expect(history).toContain('Nạp ví');
  });

  it('labels withdrawals as money out and their refunds as money in', async () => {
    detail.mockResolvedValue(wallet(150000, [
      { id: 't5', type: 'withdrawal_refund', amount: 30000, balanceAfter: 150000, description: null, createdAt: '2026-10-14T05:00:00Z' },
      { id: 't4', type: 'withdrawal', amount: 30000, balanceAfter: 120000, description: null, createdAt: '2026-10-14T04:00:00Z' },
    ]));
    const w = mount(AdminCustomerWalletsPage);
    await flushPromises();
    await w.get('[data-testid="wallet-row-c1"]').trigger('click');
    await flushPromises();
    const history = w.get('[data-testid="wallet-history"]').text().replace(/\s+/g, ' ');
    // Each label is followed by its own date and amount (no other amount between).
    expect(history).toMatch(/Hoàn tiền rút không thành công[^₫]*\+30\.000/);
    expect(history).toMatch(/Rút về ngân hàng[^₫]*−30\.000/);
  });

  it('refuses a short reason before asking and surfaces server error when debit exceeds live balance', async () => {
    adjust.mockRejectedValue({
      response: { status: 400, data: { success: false, error: { code: 'VALIDATION_FAILED', message: 'Số dư ví khách không đủ để trừ số tiền này' } } },
    });
    const w = mount(AdminCustomerWalletsPage, { attachTo: document.body });
    await flushPromises();
    await w.get('[data-testid="wallet-row-c1"]').trigger('click');
    await flushPromises();
    // Any whole amount: a step of 1000 from min 1 made the browser silently refuse 50.000 ₫ (jsdom does not check it).
    expect(w.get('[data-testid="adjust-amount"]').attributes()).toMatchObject({ min: '1', step: '1' });
    await w.get('[data-testid="adjust-amount"]').setValue('20000');
    await w.get('[data-testid="adjust-reason"]').setValue('ngắn');
    await w.get('[data-testid="adjust-form"]').trigger('submit');
    expect(w.text()).toContain('tối thiểu 10 ký tự');
    expect(adjust).not.toHaveBeenCalled();

    await w.get('[data-testid="adjust-debit"]').setValue(true);
    await w.get('[data-testid="adjust-amount"]').setValue('150001');
    await w.get('[data-testid="adjust-reason"]').setValue('Thu lại khoản cộng nhầm');
    await w.get('[data-testid="adjust-form"]').trigger('submit');
    await flushPromises();
    confirmButton()!.click();
    await flushPromises();
    expect(adjust).toHaveBeenCalledWith('c1', { type: 'DEBIT', amount: 150001, reason: 'Thu lại khoản cộng nhầm' });
    expect(w.text()).toContain('Số dư ví khách không đủ để trừ số tiền này');
    w.unmount();
  });

  it('credits after confirmation and shows the new balance', async () => {
    adjust.mockResolvedValue({ balanceAfter: 170000 });
    const w = mount(AdminCustomerWalletsPage, { attachTo: document.body });
    await flushPromises();
    await w.get('[data-testid="wallet-row-c1"]').trigger('click');
    await flushPromises();
    await w.get('[data-testid="adjust-amount"]').setValue('20000');
    await w.get('[data-testid="adjust-reason"]').setValue('Bù khoản hoàn ghi thiếu cho đơn');
    detail.mockResolvedValue(wallet(170000, [{ id: 't3', type: 'adjustment_credit', amount: 20000, balanceAfter: 170000, description: 'Quản trị viên điều chỉnh', createdAt: '2026-10-09T05:00:00Z' }]));
    await w.get('[data-testid="adjust-form"]').trigger('submit');
    await flushPromises();
    expect(adjust).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Khách nhận thông báo kèm lý do');
    confirmButton()!.click();
    await flushPromises();
    expect(adjust).toHaveBeenCalledWith('c1', { type: 'CREDIT', amount: 20000, reason: 'Bù khoản hoàn ghi thiếu cho đơn' });
    expect(w.get('[data-testid="adjust-saved"]').text()).toContain('170.000');
    expect(w.get('[data-testid="wallet-history"]').text()).toContain('FixHome cộng tiền');
    w.unmount();
  });
});
