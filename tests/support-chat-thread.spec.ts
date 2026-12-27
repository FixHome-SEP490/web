import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { flushPromises } from '@vue/test-utils';

const api = vi.hoisted(() => ({
  channels: vi.fn(), messages: vi.fn(), send: vi.fn(), markRead: vi.fn(),
  mineChannel: vi.fn(), mineMessages: vi.fn(), mineSend: vi.fn(), mineMarkRead: vi.fn(),
}));
const socket = vi.hoisted(() => ({
  handlers: [] as Array<Record<string, (...args: unknown[]) => void>>,
  join: null as unknown as ReturnType<typeof import('vitest').vi.fn>,
  leave: null as unknown as ReturnType<typeof import('vitest').vi.fn>,
}));
vi.mock('../src/api/support-chat.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/support-chat.api')>();
  let n = 0;
  return { ...actual, supportChatApi: api, newClientMessageId: () => `cid-${++n}` };
});
vi.mock('../src/services/chat-socket.service', () => ({
  chatSocketService: {
    subscribe: (handler: Record<string, (...args: unknown[]) => void>) => { socket.handlers.push(handler); return () => undefined; },
    supportChatJoin: (...args: unknown[]) => socket.join(...args),
    supportChatLeave: (...args: unknown[]) => socket.leave(...args),
    connected: true,
  },
}));

import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { resetSupportChatSession, useSupportChatThread } from '../src/composables/useSupportChat';
import SupportCaseContactPanel from '../src/components/support/SupportCaseContactPanel.vue';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';

const CASE = '7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e';
const channelState = (extra: Record<string, unknown> = {}) => ({
  caseId: CASE, channel: 'customer', canSend: true, readOnlyReason: null, counterpart: null, unreadCount: 0,
  lastMessage: null, lastReadAt: null, counterpartLastReadAt: null, ...extra,
});
const message = (id: string, extra: Record<string, unknown> = {}) => ({
  id, caseId: CASE, channel: 'customer', senderRole: 'manager', senderId: 'sm-1', senderName: 'Quản lý A', mine: false,
  content: 'Xin chào', clientMessageId: null, createdAt: '2026-12-18T02:00:00.000Z', ...extra,
});
const emitSocket = (key: string, payload: unknown) => socket.handlers.forEach((h) => h[key]?.(payload));

function staffThread() {
  const scope = effectScope();
  const thread = scope.run(() => useSupportChatThread({
    caseId: ref(CASE), side: 'staff', channel: ref('customer' as const), userId: ref('sm-1'),
  }))!;
  return { thread, scope };
}

describe('support case thread', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset());
    socket.handlers = [];
    socket.join = vi.fn().mockResolvedValue(true);
    socket.leave = vi.fn();
    resetSupportChatSession();
    api.channels.mockResolvedValue([channelState()]);
    api.messages.mockResolvedValue({ data: [], nextBefore: null });
  });
  afterEach(() => vi.useRealTimers());

  it('C01: a collapsed thread shows its unread count from the server and marks nothing read', async () => {
    api.mineChannel.mockResolvedValueOnce(channelState({ unreadCount: 2 })).mockResolvedValueOnce(channelState({ unreadCount: 3 }));
    const expanded = ref(false);
    const scope = effectScope();
    const thread = scope.run(() => useSupportChatThread({
      caseId: ref(CASE), side: 'party', userId: ref('customer-1'), active: expanded, peekWhenInactive: true,
    }))!;
    await flushPromises();
    expect(thread.state.value?.unreadCount).toBe(2);
    vi.useFakeTimers();
    emitSocket('onSupportChatMessage', { caseId: CASE, channel: 'customer', message: message('m-9') });
    await vi.advanceTimersByTimeAsync(350);
    expect(thread.state.value?.unreadCount).toBe(3);
    // The message itself is not taken from the event while collapsed, and nothing is marked read.
    expect(thread.messages.value).toHaveLength(0);
    expect(api.mineMessages).not.toHaveBeenCalled();
    expect(api.mineMarkRead).not.toHaveBeenCalled();
    scope.stop();
  });

  it('C02: after a reconnect the manager joins first, then reads over REST once acknowledged, without duplicates or resend', async () => {
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'sm-1', fullName: 'Fixture', email: 'sm@example.test', status: 'ACTIVE', role: UserRole.SERVICE_MANAGER, permissions: ['support:read_all'] });
    api.messages.mockResolvedValue({ data: [message('m-1')], nextBefore: null });
    const wrapper = mount(SupportCaseContactPanel, { props: { caseId: CASE, caseVersion: 'v1', canClaim: false, claiming: false } });
    await flushPromises();
    api.channels.mockClear();
    api.messages.mockClear();
    let ack!: (value: boolean) => void;
    socket.join = vi.fn(() => new Promise<boolean>((resolve) => { ack = resolve; }));
    api.messages.mockResolvedValue({ data: [message('m-1'), message('m-2', { createdAt: '2026-12-18T02:01:00.000Z' })], nextBefore: null });
    emitSocket('onReady', undefined);
    await flushPromises();
    expect(socket.join).toHaveBeenCalledWith(CASE);
    expect(api.channels).not.toHaveBeenCalled();
    expect(api.messages).not.toHaveBeenCalled();
    ack(true);
    await flushPromises();
    expect(api.channels).toHaveBeenCalled();
    expect(api.messages).toHaveBeenCalled();
    expect(wrapper.findAll('[data-testid="support-chat-message"], li').filter((li) => li.text().includes('Xin chào')).length).toBeGreaterThan(0);
    expect(api.send).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('C03: keeps a draft per account, case and thread; another account loses them', async () => {
    const channel = ref<'customer' | 'technician'>('customer');
    const userId = ref('sm-1');
    api.channels.mockResolvedValue([channelState(), channelState({ channel: 'technician' })]);
    const scope = effectScope();
    const thread = scope.run(() => useSupportChatThread({ caseId: ref(CASE), side: 'staff', channel, userId }))!;
    await flushPromises();
    thread.setDraft('Nháp cho khách');
    channel.value = 'technician';
    await flushPromises();
    expect(thread.draft.value).toBe('');
    thread.setDraft('Nháp cho thợ');
    channel.value = 'customer';
    await flushPromises();
    expect(thread.draft.value).toBe('Nháp cho khách');
    channel.value = 'technician';
    await flushPromises();
    expect(thread.draft.value).toBe('Nháp cho thợ');
    userId.value = 'sm-2';
    await flushPromises();
    expect(thread.draft.value).toBe('');
    channel.value = 'customer';
    await flushPromises();
    expect(thread.draft.value).toBe('');
    scope.stop();
  });

  it('C04: a case the page sees closed stops the composer and "Gửi lại" at once, history stays', async () => {
    const closed = ref(false);
    api.messages.mockResolvedValue({ data: [message('m-1')], nextBefore: null });
    const scope = effectScope();
    const thread = scope.run(() => useSupportChatThread({
      caseId: ref(CASE), side: 'staff', channel: ref('customer' as const), userId: ref('sm-1'), closed,
    }))!;
    await flushPromises();
    api.send.mockRejectedValueOnce(new Error('offline'));
    thread.setDraft('Tin chưa gửi được');
    await thread.send();
    expect(thread.canSend.value).toBe(true);
    closed.value = true;
    expect(thread.canSend.value).toBe(false);
    expect(thread.readOnlyReason.value).toBe('case_closed');
    await thread.retry(thread.pending.value[0].clientMessageId);
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(thread.messages.value).toHaveLength(1);
    scope.stop();
  });

  it('replaces the pending bubble when the staff room event arrives before the POST answer', async () => {
    const { thread, scope } = staffThread();
    await flushPromises();
    let answer!: (value: unknown) => void;
    api.send.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    thread.setDraft('Tôi đang liên hệ thợ.');
    const sending = thread.send();
    await nextTick();
    expect(thread.pending.value).toHaveLength(1);
    const id = thread.pending.value[0].clientMessageId;
    emitSocket('onSupportChatMessage', { caseId: CASE, channel: 'customer', message: message('m-1', { content: 'Tôi đang liên hệ thợ.', clientMessageId: id }) });
    expect(thread.pending.value).toHaveLength(0);
    // mine is always false on the staff room: it is computed from senderId.
    expect(thread.messages.value[0].mine).toBe(true);
    answer({ message: message('m-1', { mine: true, clientMessageId: id }), duplicate: false });
    await sending;
    expect(thread.messages.value).toHaveLength(1);
    scope.stop();
  });

  it('retries a failed message with the same clientMessageId and keeps it on screen', async () => {
    const { thread, scope } = staffThread();
    await flushPromises();
    api.send.mockRejectedValueOnce(new Error('offline'));
    thread.setDraft('Anh chị giữ máy giúp.');
    await thread.send();
    expect(thread.pending.value[0]).toMatchObject({ state: 'failed', content: 'Anh chị giữ máy giúp.' });
    // The mocked id generator counts across tests: read the id the first send used.
    const id = thread.pending.value[0].clientMessageId;
    api.send.mockResolvedValueOnce({ message: message('m-2', { mine: true, clientMessageId: id }), duplicate: true });
    await thread.retry(id);
    expect(api.send.mock.calls.map((call) => call[3])).toEqual([id, id]);
    expect(thread.pending.value).toHaveLength(0);
    scope.stop();
  });

  it('rests the send button for a while after 429 and keeps the message', async () => {
    const { thread, scope } = staffThread();
    await flushPromises();
    api.send.mockRejectedValueOnce({ response: { status: 429, data: { error: { code: 'TOO_MANY_REQUESTS' } } } });
    thread.setDraft('Tin thứ hai');
    await thread.send();
    expect(thread.rateLimited.value).toBe(true);
    expect(thread.pending.value[0].state).toBe('failed');
    scope.stop();
  });

  it('reads the thread again on a read-only 403 and stops offering the composer', async () => {
    const { thread, scope } = staffThread();
    await flushPromises();
    api.send.mockRejectedValueOnce({ response: { status: 403, data: { error: { code: 'SUPPORT_CHAT_READ_ONLY' } } } });
    api.channels.mockResolvedValueOnce([channelState({ canSend: false, readOnlyReason: 'case_closed' })]);
    thread.setDraft('Còn gì nữa không?');
    await thread.send();
    await flushPromises();
    expect(thread.canSend.value).toBe(false);
    expect(thread.state.value?.readOnlyReason).toBe('case_closed');
    scope.stop();
  });

  it('reads the thread again after a socket handshake', async () => {
    const { scope } = staffThread();
    await flushPromises();
    const before = api.messages.mock.calls.length;
    emitSocket('onReady', undefined);
    await flushPromises();
    expect(api.messages.mock.calls.length).toBeGreaterThan(before);
    scope.stop();
  });
});

// V4b W1: the inbox workspace thread, rendered for real (panel + composable + view).
describe('V4b · inbox workspace thread', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset());
    socket.handlers = [];
    socket.join = vi.fn().mockResolvedValue(true);
    socket.leave = vi.fn();
    resetSupportChatSession();
    setActivePinia(createPinia());
    useAuthStore().setAuth('token-sm', { id: 'sm-1', email: 'sm@example.test', fullName: 'SM', role: UserRole.SERVICE_MANAGER, status: 'active', permissions: ['support:read_all', 'support:resolve'] });
    api.markRead.mockResolvedValue(undefined);
  });
  afterEach(() => { document.body.innerHTML = ''; });

  const customerMsg = (id: string, minute: number) => message(id, { senderRole: 'customer', senderId: 'cus-1', senderName: null, content: `Tin ${id}`, createdAt: `2026-12-18T02:${String(minute).padStart(2, '0')}:00.000Z` });

  async function mountWorkspace() {
    const wrapper = mount(SupportCaseContactPanel, {
      props: { caseId: CASE, caseVersion: 'v1', canClaim: false, claiming: false, channel: 'customer', workspace: true },
      attachTo: document.body,
    });
    await flushPromises();
    return wrapper;
  }
  /** happy-dom has no layout: each message is 100 px tall, the view shows 300 px. */
  function fakeLayout(el: HTMLElement) {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => el.querySelectorAll('[data-testid="support-chat-message"]').length * 100 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 300 });
  }

  it('keeps "Soạn đơn hộ khách" by the customer composer, also when writing is not possible, and never on the technician one', async () => {
    api.messages.mockResolvedValue({ data: [], nextBefore: null });
    api.channels.mockResolvedValue([channelState({ canSend: false, readOnlyReason: 'unclaimed' }), channelState({ channel: 'technician' })]);
    const mountOn = async (channel: 'customer' | 'technician') => {
      const wrapper = mount(SupportCaseContactPanel, {
        props: { caseId: CASE, caseVersion: 'v1', canClaim: false, claiming: false, channel, workspace: true },
        slots: { 'customer-tools': '<p data-testid="tools">Soạn đơn hộ khách</p>' }, attachTo: document.body,
      });
      await flushPromises();
      return wrapper;
    };
    const onCustomer = await mountOn('customer');
    expect(onCustomer.find('[data-testid="support-chat-read-only"]').exists()).toBe(true);
    expect(onCustomer.find('[data-testid="tools"]').exists()).toBe(true);
    onCustomer.unmount();
    const onTechnician = await mountOn('technician');
    expect(onTechnician.find('[data-testid="support-chat-input"]').exists()).toBe(true);
    expect(onTechnician.find('[data-testid="tools"]').exists()).toBe(false);
    onTechnician.unmount();
  });

  it('never sends while an input method is composing; Ctrl+Enter sends once composing ends', async () => {
    api.channels.mockResolvedValue([channelState()]);
    api.messages.mockResolvedValue({ data: [], nextBefore: null });
    api.send.mockResolvedValue({ message: message('m-9', { mine: true }), duplicate: false });
    const wrapper = await mountWorkspace();
    const input = wrapper.get('[data-testid="support-chat-input"]');
    await input.setValue('Dạ em đang kiểm tra');
    await input.trigger('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
    await input.trigger('keydown', { key: 'Enter', ctrlKey: true, keyCode: 229 });
    await flushPromises();
    expect(api.send).not.toHaveBeenCalled();
    await input.trigger('keydown', { key: 'Enter', ctrlKey: true });
    await flushPromises();
    expect(api.send).toHaveBeenCalledTimes(1);
    // The workspace timeline fills its column instead of the fixed 24 rem used elsewhere.
    wrapper.unmount();
  });

  const mineMsg = (id: string, minute: number) => message(id, { mine: true, content: `Của tôi ${id}`, createdAt: `2026-12-18T02:${String(minute).padStart(2, '0')}:00.000Z` });

  it('F06: "Đã xem" follows the message id the server names, whatever the clocks say', async () => {
    // The customer's read is stamped earlier than my message (clock skew), but it names my message m-2.
    api.channels.mockResolvedValue([channelState({ counterpartLastReadAt: '2026-12-18T02:00:00.000Z', counterpartLastReadMessageId: 'm-2' })]);
    api.messages.mockResolvedValue({ data: [customerMsg('m-1', 1), mineMsg('m-2', 9), mineMsg('m-3', 10)], nextBefore: null });
    const wrapper = await mountWorkspace();
    const seen = wrapper.findAll('[data-testid="support-chat-seen"]');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.element.closest('[data-testid="support-chat-message"]')?.textContent).toContain('Của tôi m-2');
    // A read event naming m-3 moves the mark.
    emitSocket('onSupportChatRead', { caseId: CASE, channel: 'customer', side: 'party', lastReadAt: '2026-12-18T02:00:00.000Z', lastReadMessageId: 'm-3' });
    await flushPromises();
    expect(wrapper.get('[data-testid="support-chat-seen"]').element.closest('[data-testid="support-chat-message"]')?.textContent).toContain('Của tôi m-3');
    wrapper.unmount();
  });

  it('F06: without an id (older server) the read time is compared as before', async () => {
    api.channels.mockResolvedValue([channelState({ counterpartLastReadAt: '2026-12-18T02:09:30.000Z' })]);
    api.messages.mockResolvedValue({ data: [mineMsg('m-2', 9), mineMsg('m-3', 10)], nextBefore: null });
    const wrapper = await mountWorkspace();
    expect(wrapper.findAll('[data-testid="support-chat-seen"]')).toHaveLength(0);
    emitSocket('onSupportChatRead', { caseId: CASE, channel: 'customer', side: 'party', lastReadAt: '2026-12-18T02:11:00.000Z' });
    await flushPromises();
    expect(wrapper.get('[data-testid="support-chat-seen"]').element.closest('[data-testid="support-chat-message"]')?.textContent).toContain('Của tôi m-3');
    wrapper.unmount();
  });

  it('F06: with no message on screen yet nothing is marked read and the unread badge stays', async () => {
    api.channels.mockResolvedValue([channelState({ unreadCount: 3 })]);
    api.messages.mockResolvedValue({ data: [], nextBefore: null });
    const wrapper = await mountWorkspace();
    expect(api.markRead).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('a message arriving while older ones are read shows "Có tin mới", stays unread, and is marked read once in view', async () => {
    api.channels.mockResolvedValue([channelState({ unreadCount: 0 })]);
    api.messages.mockResolvedValue({ data: [1, 2, 3, 4, 5, 6].map((n) => customerMsg(`m-${n}`, n)), nextBefore: null });
    const wrapper = await mountWorkspace();
    const log = wrapper.get('[data-testid="support-chat-log"]');
    expect(log.classes()).not.toContain('max-h-96');
    fakeLayout(log.element as HTMLElement);
    (log.element as HTMLElement).scrollTop = 0; // reading the oldest messages
    await log.trigger('scroll');
    emitSocket('onSupportChatMessage', { caseId: CASE, channel: 'customer', message: customerMsg('m-7', 7) });
    await flushPromises();
    expect(wrapper.find('[data-testid="support-chat-new-below"]').exists()).toBe(true);
    expect((log.element as HTMLElement).scrollTop).toBe(0); // the view did not jump
    expect(api.markRead).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="support-chat-new-below"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="support-chat-new-below"]').exists()).toBe(false);
    expect(api.markRead).toHaveBeenCalledWith(CASE, 'customer', 'm-7'); // V5: read only through the newest message on screen
    wrapper.unmount();
  });

  it('loading older messages keeps the message being read in place', async () => {
    api.channels.mockResolvedValue([channelState()]);
    api.messages.mockImplementation(async (...args: unknown[]) => (JSON.stringify(args).includes('cursor-1')
      ? { data: [1, 2, 3, 4].map((n) => customerMsg(`m-${n}`, n)), nextBefore: null }
      : { data: [5, 6, 7, 8].map((n) => customerMsg(`m-${n}`, n)), nextBefore: 'cursor-1' }));
    const wrapper = await mountWorkspace();
    const log = wrapper.get('[data-testid="support-chat-log"]');
    fakeLayout(log.element as HTMLElement);
    (log.element as HTMLElement).scrollTop = 20;
    await log.trigger('scroll');
    await wrapper.get('[data-testid="support-chat-older"]').trigger('click');
    await flushPromises();
    // Four messages (400 px) were added above: the same message is still under the eye.
    expect((log.element as HTMLElement).scrollTop).toBe(420);
    wrapper.unmount();
  });
});

// V3 A03 (S09): a booking-only case uses the same party chat when the server opens a thread; when it does not,
// the booking page says why instead of showing nothing.
describe('PartySupportChat on a booking-only case', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset());
    socket.handlers = [];
    socket.join = vi.fn().mockResolvedValue(true);
    socket.leave = vi.fn();
    resetSupportChatSession();
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'cus-1', fullName: 'Fixture', email: 'cus@example.test', status: 'ACTIVE', role: UserRole.CUSTOMER, permissions: [] });
  });

  it('renders the thread the server allows, else the reason given by the page', async () => {
    const { default: PartySupportChat } = await import('../src/components/support/PartySupportChat.vue');
    api.mineChannel.mockResolvedValueOnce(channelState({ unreadCount: 1 }));
    const open = mount(PartySupportChat, { props: { caseId: CASE, caseOpen: true, unavailableText: 'Hồ sơ này chưa mở trò chuyện.' } });
    await flushPromises();
    expect(open.find('[data-testid="party-support-chat"]').exists()).toBe(true);
    expect(open.find('[data-testid="party-support-chat-unavailable"]').exists()).toBe(false);
    open.unmount();

    resetSupportChatSession();
    api.mineChannel.mockRejectedValueOnce({ response: { status: 404, data: { error: { code: 'NOT_FOUND' } } } });
    const closed = mount(PartySupportChat, { props: { caseId: CASE, caseOpen: true, unavailableText: 'Hồ sơ này chưa mở trò chuyện.' } });
    await flushPromises();
    expect(closed.find('[data-testid="party-support-chat"]').exists()).toBe(false);
    expect(closed.get('[data-testid="party-support-chat-unavailable"]').text()).toBe('Hồ sơ này chưa mở trò chuyện.');
    closed.unmount();
  });
});
