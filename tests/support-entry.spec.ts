import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

// PO 27/12/2026: "Liên hệ hỗ trợ" one press away, and a guest comes back to the form after signing in or registering.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../src/api/client', async (original) => ({
  ...(await original<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
vi.mock('../src/components/chat/CallOverlay.vue', () => ({ default: { render: () => null } }));
vi.mock('../src/components/chat/AiAssistantWidget.vue', () => ({ default: { render: () => null } }));
vi.mock('../src/components/notifications/NotificationBellDropdown.vue', () => ({ default: { render: () => null } }));
vi.mock('../src/components/common/GoogleSignInButton.vue', () => ({
  default: { emits: ['credential'], template: '<button type="button" data-testid="google" @click="$emit(\'credential\', \'id-token\')" />' },
}));

import appRouter from '../src/router';
import PublicLayout from '../src/layouts/PublicLayout.vue';
import AuthLayout from '../src/layouts/AuthLayout.vue';
import CustomerTopHeader from '../src/components/account/CustomerTopHeader.vue';
import ChatFloatingWidget from '../src/components/chat/ChatFloatingWidget.vue';
import RegisterPage from '../src/pages/auth/RegisterPage.vue';
import LoginPage from '../src/pages/auth/LoginPage.vue';
import VerifyOtpPage from '../src/pages/auth/VerifyOtpPage.vue';
import MessagesPage from '../src/pages/chat/MessagesPage.vue';
import SupportInboxPanel from '../src/components/support/SupportInboxPanel.vue';
import { chatSocketService } from '../src/services/chat-socket.service';
import { useAuthStore } from '../src/stores/auth';
import { useChatStore } from '../src/stores/chat.store';
import { UserRole } from '../src/types';

const FORM = '/app/messages?tab=support&new=1';
const id = (value: string) => `[data-testid="${value}"]`;
const user = (role: string) => ({ id: 'u1', fullName: 'Người dùng', email: 'u@example.test', role: role as UserRole, status: 'ACTIVE', permissions: ['support:read_all', 'support:resolve'] });
const signIn = (role: UserRole) => useAuthStore().setAuth('token', user(role));

// The real route rules (roles, guest-only) with empty pages: only where the person lands matters here.
async function mountAt(component: object, path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/login', component: { render: () => null }, meta: { guestOnly: true } },
      { path: '/register', component: { render: () => null }, meta: { guestOnly: true } },
      { path: '/verify-otp', component: { render: () => null } },
      { path: '/app/:rest(.*)*', component: { render: () => null }, meta: { roles: ['CUSTOMER'] } },
      { path: '/tech/:rest(.*)*', component: { render: () => null }, meta: { roles: ['TECHNICIAN'] } },
      { path: '/:rest(.*)*', component: { render: () => null } },
    ],
  });
  await router.push(path);
  const wrapper = mount(component, { global: { plugins: [router], stubs: { TurnstileBox: { methods: { token: async () => undefined }, render: () => null } } }, attachTo: document.body });
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  vi.restoreAllMocks();
  apiClientMock.get.mockReset().mockResolvedValue({ data: { data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } } });
  apiClientMock.post.mockReset();
  vi.spyOn(chatSocketService, 'connect').mockResolvedValue(undefined);
});
enableAutoUnmount(afterEach);

describe('"Liên hệ hỗ trợ" is one press away', () => {
  it('is in the customer header', async () => {
    signIn(UserRole.CUSTOMER);
    const { wrapper } = await mountAt(CustomerTopHeader, '/app');
    const link = wrapper.get(id('header-support'));
    expect(link.attributes('href')).toBe(FORM);
    expect(link.attributes('aria-label')).toBe('Liên hệ hỗ trợ');
  });

  it('sits beside the chat button, and inside the chat list once that is open', async () => {
    signIn(UserRole.CUSTOMER);
    const { wrapper } = await mountAt(ChatFloatingWidget, '/app');
    expect(wrapper.get(id('chat-dock-support')).attributes('href')).toBe(FORM);
    useChatStore().toggleWidget(true);
    await flushPromises();
    expect(wrapper.find(id('chat-dock-support')).exists()).toBe(false);
    const inside = wrapper.get(id('chat-inbox-support'));
    expect(inside.attributes('href')).toBe(FORM);
    await inside.trigger('click');
    expect(useChatStore().isWidgetOpen).toBe(false);
  });

  it('is on the Messages page beside the order chat, not twice on the support tab', async () => {
    signIn(UserRole.CUSTOMER);
    const { wrapper, router } = await mountAt(MessagesPage, '/app/messages');
    expect(wrapper.get(id('messages-support')).attributes('href')).toBe(FORM);
    await router.push(FORM);
    await flushPromises();
    expect(wrapper.find(id('messages-support')).exists()).toBe(false);
  });

  it('leaves the technician screens as they were', async () => {
    signIn(UserRole.TECHNICIAN);
    const widget = await mountAt(ChatFloatingWidget, '/tech');
    useChatStore().toggleWidget(true);
    await flushPromises();
    expect(widget.wrapper.find(id('chat-dock-support')).exists()).toBe(false);
    expect(widget.wrapper.find(id('chat-inbox-support')).exists()).toBe(false);
    const page = await mountAt(MessagesPage, '/tech/messages');
    expect(page.wrapper.find(id('messages-support')).exists()).toBe(false);
  });

  it('is in the public header for a guest only', async () => {
    const guest = await mountAt(PublicLayout, '/');
    expect(guest.wrapper.get(id('public-header-support')).attributes('href')).toBe(FORM);
    guest.wrapper.unmount();
    signIn(UserRole.SERVICE_MANAGER);
    const staff = await mountAt(PublicLayout, '/');
    expect(staff.wrapper.find(id('public-header-support')).exists()).toBe(false);
  });
});

describe('a guest comes back to the form', () => {
  it('is asked to sign in first, with the form as the way back', async () => {
    await appRouter.push(FORM);
    expect(appRouter.currentRoute.value.path).toBe('/login');
    expect(appRouter.currentRoute.value.query.redirect).toBe(FORM);
  });

  const back = `?redirect=${encodeURIComponent(FORM)}`;

  it('keeps it when moving between sign in and register', async () => {
    const { wrapper } = await mountAt(AuthLayout, `/login${back}`);
    const toRegister = wrapper.findAll('a').find((a) => a.attributes('href')?.startsWith('/register'))!;
    await toRegister.trigger('click');
    await flushPromises();
    const toLogin = wrapper.findAll('a').find((a) => a.attributes('href')?.startsWith('/login'))!;
    expect(new URL(toLogin.attributes('href')!, 'http://x').searchParams.get('redirect')).toBe(FORM);
  });

  it.each([
    ['sign in', LoginPage, '/login'],
    ['register', RegisterPage, '/register'],
  ])('lands on the form after Google %s', async (_name, page, path) => {
    vi.spyOn(useAuthStore(), 'loginWithGoogle').mockResolvedValue(user('customer') as never);
    const { wrapper, router } = await mountAt(page, `${path}${back}`);
    await wrapper.get(id('google')).trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(FORM);
  });

  it('carries it from the register form to the code page', async () => {
    vi.spyOn(useAuthStore(), 'register').mockResolvedValue({ email: 'u@example.test' } as never);
    const { wrapper, router } = await mountAt(RegisterPage, `/register${back}`);
    const inputs = wrapper.findAll('input').filter((i) => i.attributes('type') !== 'radio');
    for (const [index, value] of ['Nguyễn An', '0912345678', 'u@example.test', 'Matkhau1!', 'Matkhau1!'].entries()) await inputs[index].setValue(value);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/verify-otp');
    expect(router.currentRoute.value.query.redirect).toBe(FORM);
  });

  async function verify(role: string, query: string) {
    vi.spyOn(useAuthStore(), 'verifyRegisterOtp').mockResolvedValue(user(role) as never);
    const { wrapper, router } = await mountAt(VerifyOtpPage, `/verify-otp?email=u@example.test${query}`);
    const boxes = wrapper.findAll('form input');
    for (const box of boxes) await box.setValue('1');
    await flushPromises();
    return router.currentRoute.value.fullPath;
  }
  it('lands on the form after the code; without a way back, or as a technician, nothing changes', async () => {
    expect(await verify('customer', `&redirect=${encodeURIComponent(FORM)}`)).toBe(FORM);
    expect(await verify('customer', '')).toBe('/app');
    expect(await verify('customer', '&redirect=//evil.example')).toBe('/app');
    expect(await verify('technician', `&redirect=${encodeURIComponent(FORM)}`)).toBe('/tech/onboarding');
  });
});

describe('the service manager inbox', () => {
  it('shows a new customer request on the live event, without a reload', async () => {
    let handlers: { onSupportCaseUpdated?: (e: { caseId: string; version: number; at: string }) => void }[] = [];
    vi.spyOn(chatSocketService, 'subscribe').mockImplementation((h) => { handlers = [...handlers, h as never]; return () => undefined; });
    signIn(UserRole.SERVICE_MANAGER);
    const rows: object[] = [];
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url !== '/support/cases/inbox') throw Object.assign(new Error('404'), { response: { status: 404, data: {} } });
      return { data: { success: true, data: [...rows], meta: { page: 1, limit: 20, total: rows.length, totalPages: 1 } } };
    });
    const { wrapper } = await mountAt(SupportInboxPanel, '/console/support?tab=inbox');
    expect(wrapper.find(id('inbox-row-case-9-customer')).exists()).toBe(false);

    rows.push({
      caseId: 'case-9', channel: 'customer', caseStatus: 'open', assignment: null, context: { serviceOrderId: null, orderCode: null, bookingId: null, orderStatus: null },
      counterpart: { displayName: 'Nguyễn An' }, lastMessage: { id: 'm1', preview: 'Tôi cần giúp', createdAt: '2026-12-27T03:00:00.000Z', senderRole: 'customer' },
      unreadCount: 1, openedAt: '2026-12-27T03:00:00.000Z', isNew: false, subject: { scope: 'GENERAL', category: 'other', caseType: 'other' },
    });
    for (const h of handlers) h.onSupportCaseUpdated?.({ caseId: 'case-9', version: 0, at: '2026-12-27T03:00:00.000Z' });
    await vi.waitFor(() => expect(wrapper.find(id('inbox-row-case-9-customer')).exists()).toBe(true), { timeout: 1500 });
  });
});
