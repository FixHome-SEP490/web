import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h, inject, onMounted, type Component } from 'vue';

// PO 09/10/2026: one header pattern on public pages and in the customer area.
// The avatar opens account items only (never a list of services), repair history
// moves from the customer top bar into that menu, and the only role difference
// on public pages is the header button.
vi.mock('../src/api/client', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { data: [] } }) },
  getHttpStatus: () => undefined,
  registerAuthSessionInvalidator: vi.fn(),
  registerTokenRefreshed: vi.fn(),
}));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({ initSocket: vi.fn(), totalUnreadCount: 0 }) }));
vi.mock('../src/stores/call.store', () => ({ useCallStore: () => ({ initCallSignalling: vi.fn() }) }));
const { stub } = vi.hoisted(() => ({
  stub: (id: string) => async () => {
    const { defineComponent, h } = await import('vue');
    return { default: defineComponent({ render: () => h('div', { 'data-testid': id }) }) };
  },
}));
vi.mock('../src/components/chat/CallOverlay.vue', stub('call-overlay'));
vi.mock('../src/components/chat/ChatFloatingWidget.vue', stub('chat-widget'));
vi.mock('../src/components/chat/AiAssistantWidget.vue', stub('ai-widget'));
vi.mock('../src/components/notifications/NotificationBellDropdown.vue', stub('bell'));

import PublicLayout from '../src/layouts/PublicLayout.vue';
import CustomerLayout from '../src/layouts/CustomerLayout.vue';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';
import { accountMenuLinks, roleAreaLink, roleHeaderAction } from '../src/utils/account-menu';

const SERVICE_WORDS = /Điện lạnh|Điện nước|Máy giặt|Dịch vụ|Cách hoạt động|Phân tích sự cố/;

const BookingWidthProbe = defineComponent({
  setup() {
    const setWide = inject<(wide: boolean) => void>('customer-booking-layout-width');
    onMounted(() => setWide?.(true));
    return () => h('div');
  },
});

async function mountAs(layout: 'public' | 'customer', role: UserRole | null, page: Component = { template: '<div />' }) {
  localStorage.clear();
  setActivePinia(createPinia());
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:p(.*)*', component: page }],
  });
  await router.push(layout === 'public' ? '/' : '/app');
  await router.isReady();
  if (role) {
    // The server sends roles in lower case.
    useAuthStore().setAuth('token', {
      id: 'u1',
      fullName: 'Người dùng kiểm thử',
      email: 'u@example.test',
      role: role.toLowerCase() as UserRole,
      status: 'ACTIVE',
    });
  }
  const wrapper = mount(layout === 'public' ? PublicLayout : CustomerLayout, {
    global: { plugins: [router] },
    attachTo: document.body,
  });
  await flushPromises();
  return { wrapper, router };
}

async function openAccountMenu(wrapper: Awaited<ReturnType<typeof mountAs>>['wrapper']) {
  await wrapper.get('[data-testid="account-menu-trigger"]').trigger('click');
  return wrapper.get('[data-testid="account-menu"]');
}

describe('account menu items', () => {
  it.each(['CUSTOMER', 'TECHNICIAN', 'SERVICE_MANAGER', 'ADMIN'])('never lists services for %s', (role) => {
    for (const context of ['public', 'customer-app'] as const) {
      const links = accountMenuLinks(role, context);
      expect(links.length).toBeGreaterThan(0);
      expect(links.every((link) => !link.to.startsWith('/services'))).toBe(true);
    }
  });

  it('gives guests nothing and accepts lower-case roles from the server', () => {
    expect(accountMenuLinks(null, 'public')).toEqual([]);
    expect(roleHeaderAction(null)).toBeNull();
    expect(roleAreaLink(undefined)).toBeNull();
    expect(roleHeaderAction('customer')).toEqual({ to: '/app/bookings/new', label: 'Đặt thợ ngay' });
  });

  it.each([
    ['CUSTOMER', '/app/bookings/new', 'Đặt thợ ngay', '/app/orders', 'Đơn của tôi'],
    ['TECHNICIAN', '/tech', 'Vào trang thợ', '/tech', 'Vào trang thợ'],
    ['SERVICE_MANAGER', '/console', 'Vào trang quản lý', '/console', 'Vào trang quản lý'],
    ['ADMIN', '/console', 'Vào trang quản lý', '/console', 'Vào trang quản lý'],
  ])('%s gets its own header button and area link', (role, actionTo, actionLabel, areaTo, areaLabel) => {
    expect(roleHeaderAction(role)).toEqual({ to: actionTo, label: actionLabel });
    expect(roleAreaLink(role)).toEqual({ to: areaTo, label: areaLabel });
  });

  it('places profile first, groups items, and de-duplicates customer-app navbar items', () => {
    const onPublic = accountMenuLinks('CUSTOMER', 'public');
    expect(onPublic.map((l) => l.to)).toEqual([
      '/app/profile',
      '/app/wallet',
      '/app/vouchers',
      '/app/orders',
      '/app/history',
      '/app/messages?tab=support&new=1',
    ]);
    expect(onPublic.map((l) => l.group)).toEqual([
      'account',
      'account',
      'account',
      'activity',
      'activity',
      'activity',
    ]);

    const inApp = accountMenuLinks('CUSTOMER', 'customer-app');
    expect(inApp.map((l) => l.to)).toEqual([
      '/app/profile',
      '/app/wallet',
      '/app/vouchers',
      '/app/history',
      '/app/warranties',
      '/app/messages?tab=support&new=1',
    ]);
    expect(inApp.map((l) => l.group)).toEqual([
      'account',
      'account',
      'account',
      'activity',
      'activity',
      'activity',
    ]);
    // Notifications already lives in the bell dropdown and mobile tab bar;
    // vouchers & warranties live in the wide top bar so they only show in the menu on < lg.
    expect(inApp.find((l) => l.to === '/app/notifications')).toBeUndefined();
    expect(inApp.find((l) => l.to === '/app/vouchers')?.hiddenOnWide).toBe(true);
    expect(inApp.find((l) => l.to === '/app/warranties')?.hiddenOnWide).toBe(true);
    expect(inApp.find((l) => l.to === '/app/profile')?.hiddenOnWide).toBeFalsy();
    expect(inApp.find((l) => l.to === '/app/history')?.hiddenOnWide).toBeFalsy();

    expect(accountMenuLinks('TECHNICIAN', 'public').map((l) => l.to)).toEqual([
      '/tech/profile',
      '/tech/wallet',
      '/tech/jobs',
    ]);
  });
});

describe('customer layout booking width', () => {
  beforeEach(() => document.body.replaceChildren());

  it('keeps ordinary customer pages at their existing content width', async () => {
    const { wrapper } = await mountAs('customer', UserRole.CUSTOMER);
    const main = wrapper.get('[data-testid="customer-layout-main"]');

    expect(main.classes()).toContain('w-full');
    expect(main.classes()).not.toContain('customer-main--booking-wide');
    wrapper.unmount();
  });

  it('widens the customer container only when the booking step requests it', async () => {
    const { wrapper } = await mountAs('customer', UserRole.CUSTOMER, BookingWidthProbe);
    const main = wrapper.get('[data-testid="customer-layout-main"]');

    expect(main.classes()).toContain('customer-main--booking-wide');
    wrapper.unmount();
  });
});

describe('public header', () => {
  beforeEach(() => document.body.replaceChildren());

  it('shows a guest the sign-in link and booking button, without an account menu', async () => {
    const { wrapper } = await mountAs('public', null);
    expect(wrapper.find('[data-testid="account-menu-trigger"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="header-role-action"]').exists()).toBe(false);
    expect(wrapper.find('header a[href="/login"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it.each([
    [UserRole.TECHNICIAN, '/tech', 'Vào trang thợ', ['menu-jobs', 'menu-wallet', 'menu-profile']],
    [UserRole.SERVICE_MANAGER, '/console', 'Vào trang quản lý', ['menu-orders']],
    [UserRole.ADMIN, '/console', 'Vào trang quản lý', ['menu-orders']],
  ])('gives %s one role button and an account-only menu', async (role, actionTo, actionLabel, items) => {
    const { wrapper, router } = await mountAs('public', role);
    const action = wrapper.get('[data-testid="header-role-action"]');
    expect(action.text()).toBe(actionLabel);
    if (role === UserRole.TECHNICIAN) expect(wrapper.text()).not.toContain('Vào trang quản lý');

    const menu = await openAccountMenu(wrapper);
    expect(menu.text()).not.toMatch(SERVICE_WORDS);
    expect(menu.text()).toContain('Đăng xuất');
    for (const id of items) expect(menu.find(`[data-testid="${id}"]`).exists()).toBe(true);
    const narrow = menu.get('[data-testid="menu-role-action"]');
    expect(narrow.attributes('href')).toBe(actionTo);
    expect(narrow.classes()).toContain('sm:hidden');

    await action.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe(actionTo);
    wrapper.unmount();
  });

  it('gives a signed-in CUSTOMER the unified customer navbar on public pages too', async () => {
    const { wrapper, router } = await mountAs('public', UserRole.CUSTOMER);
    const action = wrapper.get('[data-testid="header-role-action"]');
    expect(action.text()).toBe('Đặt thợ ngay');
    expect(wrapper.find('[data-testid="header-ai-booking"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Vào trang quản lý');
    // Polish 390 / 200%: the wordmark yields below 440px and the AI label below xl, so the menu never slides under
    // the action buttons (seen at 390 and ≈720px).
    const wordmark = wrapper.findAll('header span').find((span) => span.text() === 'FixHome')!;
    expect(wordmark.classes()).toEqual(expect.arrayContaining(['hidden', 'min-[440px]:inline']));
    const aiLabel = wrapper.get('[data-testid="header-ai-booking"]').findAll('span').find((span) => span.text() === 'Chẩn đoán bằng AI')!;
    expect(aiLabel.classes()).toEqual(expect.arrayContaining(['hidden', 'xl:inline']));
    expect(aiLabel.classes()).not.toContain('sm:inline');

    const topNav = wrapper.get('header nav');
    expect(topNav.findAll('a').map((a) => a.attributes('href'))).toEqual([
      '/app',
      '/app/orders',
      '/app/warranties',
      '/app/messages',
      '/app/vouchers',
      '/',
    ]);

    const menu = await openAccountMenu(wrapper);
    expect(menu.text()).not.toMatch(SERVICE_WORDS);
    expect(menu.text()).toContain('Đăng xuất');
    for (const id of ['menu-history', 'menu-wallet', 'menu-profile']) {
      expect(menu.find(`[data-testid="${id}"]`).exists()).toBe(true);
    }

    await action.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/app/bookings/new');
    wrapper.unmount();
  });

  it('keeps the phone menu to site navigation only', async () => {
    const { wrapper } = await mountAs('public', null);
    await wrapper.get('button[aria-controls="public-mobile-menu"]').trigger('click');
    const nav = wrapper.get('#public-mobile-menu');
    expect(nav.text()).toContain('Dịch vụ');
    expect(nav.text()).not.toMatch(/Đăng xuất|Vào trang quản lý|Tài khoản/);
    wrapper.unmount();
  });

  it('closes the account menu on Escape and on a click outside', async () => {
    const { wrapper } = await mountAs('public', UserRole.CUSTOMER);
    await openAccountMenu(wrapper);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(wrapper.find('[data-testid="account-menu"]').exists()).toBe(false);
    await openAccountMenu(wrapper);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flushPromises();
    expect(wrapper.find('[data-testid="account-menu"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('logs out from the account menu', async () => {
    const { wrapper, router } = await mountAs('public', UserRole.CUSTOMER);
    const auth = useAuthStore();
    const logout = vi.spyOn(auth, 'logout').mockResolvedValue(undefined);
    await router.push('/services');
    const menu = await openAccountMenu(wrapper);
    await menu.get('[data-testid="menu-logout"]').trigger('click');
    await flushPromises();
    expect(logout).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.path).toBe('/');
    wrapper.unmount();
  });
});

describe('customer header', () => {
  beforeEach(() => document.body.replaceChildren());

  it('moves repair history from the top bar into the account menu', async () => {
    const { wrapper } = await mountAs('customer', UserRole.CUSTOMER);
    const topNav = wrapper.get('header nav');
    expect(topNav.text()).not.toContain('Lịch sử sửa chữa');
    expect(topNav.findAll('a').map((a) => a.attributes('href'))).toEqual([
      '/app',
      '/app/orders',
      '/app/warranties',
      '/app/messages',
      '/app/vouchers',
      '/',
    ]);
    const menu = await openAccountMenu(wrapper);
    const history = menu.get('[data-testid="menu-history"]');
    expect(history.attributes('href')).toBe('/app/history');
    expect(history.classes()).not.toContain('lg:hidden');
    expect(menu.get('[data-testid="menu-wallet"]').attributes('href')).toBe('/app/wallet');
    expect(menu.get('[data-testid="menu-vouchers"]').classes()).toContain('lg:hidden');
    expect(menu.get('[data-testid="menu-warranties"]').classes()).toContain('lg:hidden');
    expect(menu.find('[data-testid="menu-notifications"]').exists()).toBe(false);
    expect(menu.text()).not.toMatch(SERVICE_WORDS);
    // The role badge belongs to public pages; inside the app everyone is a customer.
    expect(menu.text()).not.toContain('Khách hàng');
    wrapper.unmount();
  });

  it('renders display-only profile header, places Hồ sơ cá nhân first, separates groups, and supports menu keyboard navigation', async () => {
    const { wrapper } = await mountAs('customer', UserRole.CUSTOMER);
    const trigger = wrapper.get('[data-testid="account-menu-trigger"]');
    expect(trigger.attributes('aria-haspopup')).toBe('menu');
    expect(trigger.attributes('aria-expanded')).toBe('false');

    const menu = await openAccountMenu(wrapper);
    expect(trigger.attributes('aria-expanded')).toBe('true');
    expect(menu.attributes('role')).toBe('menu');

    // Profile header displays user name/email without acting as a navigation link
    expect(menu.text()).toContain('Người dùng kiểm thử');
    expect(menu.text()).toContain('u@example.test');
    expect(menu.find('a').attributes('data-testid')).toBe('menu-profile');

    const items = menu.findAll('[role="menuitem"]');
    expect(items.map((item) => item.attributes('data-testid'))).toEqual([
      'menu-profile',
      'menu-wallet',
      'menu-vouchers',
      'menu-history',
      'menu-warranties',
      'menu-support',
      'menu-logout',
    ]);
    expect(menu.find('[role="separator"]').exists()).toBe(true);

    // ArrowDown / ArrowUp / Home / End navigation
    const profileEl = items[0].element as HTMLElement;
    const walletEl = items[1].element as HTMLElement;
    const logoutEl = items[items.length - 1].element as HTMLElement;
    profileEl.focus();
    expect(document.activeElement).toBe(profileEl);

    await menu.trigger('keydown', { key: 'ArrowDown' });
    expect(document.activeElement).toBe(walletEl);

    await menu.trigger('keydown', { key: 'End' });
    expect(document.activeElement).toBe(logoutEl);

    await menu.trigger('keydown', { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[items.length - 2].element);

    await menu.trigger('keydown', { key: 'Home' });
    expect(document.activeElement).toBe(profileEl);

    // Escape closes the menu and restores focus to the trigger
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(wrapper.find('[data-testid="account-menu"]').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);
    wrapper.unmount();
  });
});
