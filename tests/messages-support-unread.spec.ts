import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

// 28/12: the "Hỗ trợ FixHome" count follows FixHome's messages while the page stays open, without a reload.
const unread = vi.hoisted(() => vi.fn());
vi.mock('../src/api/support-cases.api', async (original) => {
  const actual = await original<typeof import('../src/api/support-cases.api')>();
  return { ...actual, supportCasesApi: { ...actual.supportCasesApi, mineUnreadThreads: unread } };
});
vi.mock('../src/api/client', async (original) => ({
  ...(await original<typeof import('../src/api/client')>()),
  default: { get: vi.fn().mockResolvedValue({ data: { data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } } }), post: vi.fn(), patch: vi.fn() },
}));

import MessagesPage from '../src/pages/chat/MessagesPage.vue';
import { chatSocketService, type ChatSocketHandlers } from '../src/services/chat-socket.service';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';

const CASE = '11111111-1111-4111-8111-111111111111';
let live: Set<ChatSocketHandlers>;
const emit = async (key: keyof ChatSocketHandlers, event?: unknown) => {
  for (const handlers of [...live]) (handlers[key] as ((e?: unknown) => void) | undefined)?.(event);
  await vi.advanceTimersByTimeAsync(200);
};
const read = (side: 'manager' | 'party') => ({ caseId: CASE, channel: 'customer', side, lastReadAt: '2026-12-28T03:00:00.000Z' });

async function openPage(role = UserRole.CUSTOMER) {
  useAuthStore().setAuth('token', { id: 'u1', fullName: 'Người dùng', email: 'u@example.test', role, status: 'ACTIVE', permissions: [] });
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:rest(.*)*', component: { render: () => null } }] });
  await router.push('/app/messages');
  const wrapper = mount(MessagesPage, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, name: () => wrapper.get('[data-testid="messages-tab-support"]').attributes('aria-label') };
}

beforeEach(() => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  localStorage.clear();
  live = new Set();
  vi.spyOn(chatSocketService, 'connect').mockResolvedValue(undefined);
  vi.spyOn(chatSocketService, 'subscribe').mockImplementation((handlers) => {
    live.add(handlers);
    return () => { live.delete(handlers); };
  });
  unread.mockReset().mockResolvedValue(0);
});
enableAutoUnmount(afterEach);
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('unread count of the support tab', () => {
  it.each([UserRole.CUSTOMER, UserRole.TECHNICIAN])('%s: a new message, then reading it elsewhere, move the count', async (role) => {
    const { name } = await openPage(role);
    expect(name()).toBeUndefined();
    unread.mockResolvedValue(2);
    await emit('onSupportChatMessage', { caseId: CASE, channel: 'customer', message: {} });
    expect(name()).toBe('Hỗ trợ FixHome, 2 yêu cầu có tin chưa đọc');
    unread.mockResolvedValue(1);
    await emit('onSupportChatRead', read('party'));
    expect(name()).toBe('Hỗ trợ FixHome, 1 yêu cầu có tin chưa đọc');
  });

  it.each(['onReconnected', 'onRealtimeResync'] as const)('%s reads it again, for messages missed meanwhile', async (event) => {
    const { name } = await openPage();
    unread.mockResolvedValue(3);
    await emit(event);
    expect(name()).toContain('3 yêu cầu');
  });

  it('asks once for a burst, not at all when only FixHome read, and stops after leaving the page', async () => {
    const { wrapper } = await openPage();
    unread.mockClear();
    const message = { caseId: CASE, channel: 'customer', message: {} };
    for (const handlers of [...live]) { handlers.onSupportChatMessage?.(message as never); handlers.onSupportChatMessage?.(message as never); }
    await vi.advanceTimersByTimeAsync(200);
    expect(unread).toHaveBeenCalledTimes(1);
    await emit('onSupportChatRead', read('manager'));
    expect(unread).toHaveBeenCalledTimes(1);
    for (const handlers of [...live]) handlers.onSupportChatMessage?.(message as never);
    wrapper.unmount();
    await emit('onSupportChatMessage', message);
    expect(unread).toHaveBeenCalledTimes(1);
  });
});
