import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// V4b W3: the customer notification list resolves the exact case before it navigates.
// A newer click, or another account signing in during that await, wins.
const { push, resolvePath, getMine } = vi.hoisted(() => ({ push: vi.fn(), resolvePath: vi.fn(), getMine: vi.fn() }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push }), useRoute: () => ({ params: {}, query: {} }) }));
const notifStore = vi.hoisted(() => ({ unreadCount: 0, markAsRead: vi.fn(), markAllAsRead: vi.fn(), fetchUnreadCount: vi.fn() }));
vi.mock('../src/stores/notifications.store', () => ({ useNotificationsStore: () => notifStore }));
vi.mock('../src/api/notifications.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/notifications.api')>();
  return {
    ...actual,
    resolveCustomerNotificationPath: resolvePath,
    notificationsApi: { ...actual.notificationsApi, getMyNotifications: getMine },
  };
});

import { useAuthStore } from '../src/stores/auth';
import CustomerNotificationsPage from '../src/pages/customer/CustomerNotificationsPage.vue';

const note = (id: string) => ({ id, title: `Tin ${id}`, message: 'Hồ sơ hỗ trợ', isRead: true, type: 'SUPPORT_CASE_UPDATED', referenceType: 'SUPPORT_CASE', referenceId: `case-${id}`, createdAt: '2030-01-01T00:00:00Z' });

async function render() {
  getMine.mockResolvedValue({ data: [note('a'), note('b')], total: 2 });
  const wrapper = mount(CustomerNotificationsPage, { global: { stubs: { 'router-link': RouterLinkStub, RouterLink: RouterLinkStub } } });
  await flushPromises();
  return wrapper;
}

describe('Customer notification click generation', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    push.mockReset(); resolvePath.mockReset(); getMine.mockReset();
  });

  it('navigates only for the newest click when an older one answers last', async () => {
    const pending = new Map<string, (p: string | null) => void>();
    resolvePath.mockImplementation((item: { id: string }) => new Promise((r) => { pending.set(item.id, r); }));
    const wrapper = await render();
    await wrapper.get('[data-testid="notification-a"]').trigger('click');
    await wrapper.get('[data-testid="notification-b"]').trigger('click');
    pending.get('b')!('/app/orders/order-b?supportCaseId=case-b#order-support');
    await flushPromises();
    pending.get('a')!('/app/orders/order-a?supportCaseId=case-a#order-support');
    await flushPromises();
    expect(push.mock.calls).toEqual([['/app/orders/order-b?supportCaseId=case-b#order-support']]);
  });

  it('drops the click when the account changes before the case is read', async () => {
    let resolve!: (p: string | null) => void;
    resolvePath.mockImplementation(() => new Promise((r) => { resolve = r; }));
    const wrapper = await render();
    await wrapper.get('[data-testid="notification-a"]').trigger('click');
    useAuthStore().token = 'another-session';
    resolve('/app/orders/order-a?supportCaseId=case-a#order-support');
    await flushPromises();
    expect(push).not.toHaveBeenCalled();
  });
});
