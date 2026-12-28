import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// FH-P05: the notifications page opens a notice with the same function as the bell (tests/notification-bell-routes.spec.ts).
const { push, error } = vi.hoisted(() => ({ push: vi.fn(), error: vi.fn() }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push }), useRoute: () => ({ params: {}, query: {} }) }));
vi.mock('vue-sonner', () => ({ toast: { error, success: vi.fn(), info: vi.fn() } }));

import { notificationsApi, type NotificationItem } from '../src/api/notifications.api';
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
