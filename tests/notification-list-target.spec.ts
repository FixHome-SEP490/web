import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// FH-P05: the notifications page opens a notice with the same function as the bell (tests/notification-bell-routes.spec.ts).
const { push, error } = vi.hoisted(() => ({ push: vi.fn(), error: vi.fn() }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push }), useRoute: () => ({ params: {}, query: {} }) }));
vi.mock('vue-sonner', () => ({ toast: { error, success: vi.fn(), info: vi.fn() } }));

import { notificationsApi, type NotificationItem } from '../src/api/notifications.api';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';
import CustomerNotificationsPage from '../src/pages/customer/CustomerNotificationsPage.vue';

async function clickRow(overrides: Partial<NotificationItem>) {
  const row: NotificationItem = {
    id: 'n1', userId: 'u1', title: 'Tin', message: 'Nội dung', type: 'INFO', isRead: true, createdAt: '2030-01-01T00:00:00Z', ...overrides,
  };
  vi.spyOn(notificationsApi, 'getMyNotifications').mockResolvedValue({ data: [row], total: 1 });
  vi.spyOn(notificationsApi, 'getUnreadCount').mockResolvedValue(0);
  const wrapper = mount(CustomerNotificationsPage, { global: { stubs: { 'router-link': RouterLinkStub, RouterLink: RouterLinkStub } } });
  await flushPromises();
  await wrapper.get('[data-testid="notification-n1"]').trigger('click');
  await flushPromises();
  wrapper.unmount();
}

describe('FH-P05 customer notifications page', () => {
  beforeEach(() => { setActivePinia(createPinia()); push.mockReset(); error.mockReset(); });

  it.each([
    ['CUSTOMER_KYC_REJECTED', 'customer_verification', '/app/kyc'],
    ['WALLET_ADJUSTED', 'CUSTOMER_WALLET_TRANSACTION', '/app/wallet'],
    ['WALLET_WITHDRAWAL_FAILED', 'CUSTOMER_WITHDRAWAL', '/app/wallet?action=withdraw'],
    ['CALL_MISSED', 'conversation', '/app/messages?id=ref-1'],
    ['ORDER_COMPLETED', 'SERVICE_ORDER', '/app/orders/ref-1'],
  ])('%s opens %s records at %s, as the bell does', async (type, referenceType, expected) => {
    await clickRow({ type, referenceType, referenceId: 'ref-1' });
    expect(push.mock.calls).toEqual([[expected]]);
    expect(error).not.toHaveBeenCalled();
  });

  it('stays on the list and says so when the type is unknown', async () => {
    await clickRow({ type: 'SOMETHING_NEW', referenceType: 'part_request', referenceId: 'ref-1' });
    expect(push).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('Chưa mở được nội dung của thông báo này.');
  });

  it('marks an unread notice read before opening it', async () => {
    const read = vi.spyOn(notificationsApi, 'markAsRead').mockResolvedValue({} as NotificationItem);
    await clickRow({ type: 'WALLET_ADJUSTED', referenceType: 'CUSTOMER_WALLET_TRANSACTION', referenceId: 'ref-1', isRead: false });
    expect(read.mock.calls).toEqual([['n1']]);
    expect(push.mock.calls).toEqual([['/app/wallet']]);
  });
});

// 28/12: the technician reads the whole history on the same page, at /tech/notifications.
describe('technician notifications page', () => {
  const mountPage = async (data: NotificationItem[], total: number) => {
    const read = vi.spyOn(notificationsApi, 'getMyNotifications').mockResolvedValue({ data, total });
    vi.spyOn(notificationsApi, 'getUnreadCount').mockResolvedValue(0);
    const wrapper = mount(CustomerNotificationsPage, { global: { stubs: { 'router-link': RouterLinkStub, RouterLink: RouterLinkStub } } });
    await flushPromises();
    return { wrapper, read };
  };
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    push.mockReset();
    error.mockReset();
    useAuthStore().setAuth('token', { id: 't1', fullName: 'Thợ', email: 't@example.test', role: UserRole.TECHNICIAN, status: 'ACTIVE', permissions: [] });
  });

  it.each([
    ['ORDER_COMPLETED', 'SERVICE_ORDER', '/tech/jobs/ref-1'],
    ['WALLET_ADJUSTED', 'WALLET_TRANSACTION', '/tech/wallet'],
    ['KYC_REJECTED', 'technician_verification', '/tech/onboarding'],
    ['CALL_MISSED', 'conversation', '/tech/messages?id=ref-1'],
  ])('%s opens %s records at %s, never a customer page', async (type, referenceType, expected) => {
    await clickRow({ type, referenceType, referenceId: 'ref-1' });
    expect(push.mock.calls).toEqual([[expected]]);
  });

  it('reads past the 25 of the bell, by page, without the filters by who sent it to a customer', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, userId: 't1', title: `Tin ${i}`, message: 'Nội dung', type: 'INFO', isRead: true, createdAt: '2030-01-01T00:00:00Z' }) as NotificationItem);
    const { wrapper, read } = await mountPage(rows, 45);
    expect(read).toHaveBeenCalledWith(1, 20);
    expect(wrapper.text()).toContain('Tin 19');
    expect(wrapper.find('[data-testid="notifications-filter-TECHNICIAN"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('phản hồi từ kỹ thuật viên');
    await wrapper.findAll('button').find((b) => b.text() === '3')!.trigger('click');
    await flushPromises();
    expect(read).toHaveBeenLastCalledWith(3, 20);
    wrapper.unmount();
  });
});
