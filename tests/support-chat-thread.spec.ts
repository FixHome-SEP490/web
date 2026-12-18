import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { flushPromises } from '@vue/test-utils';

const api = vi.hoisted(() => ({
  channels: vi.fn(), messages: vi.fn(), send: vi.fn(), markRead: vi.fn(),
  mineChannel: vi.fn(), mineMessages: vi.fn(), mineSend: vi.fn(), mineMarkRead: vi.fn(),
}));
const socket = vi.hoisted(() => ({ handlers: [] as Array<Record<string, (...args: unknown[]) => void>> }));
vi.mock('../src/api/support-chat.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/support-chat.api')>();
  let n = 0;
  return { ...actual, supportChatApi: api, newClientMessageId: () => `cid-${++n}` };
});
vi.mock('../src/services/chat-socket.service', () => ({
  chatSocketService: {
    subscribe: (handler: Record<string, (...args: unknown[]) => void>) => { socket.handlers.push(handler); return () => undefined; },
  },
}));

import { useSupportChatThread } from '../src/composables/useSupportChat';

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
    api.channels.mockResolvedValue([channelState()]);
    api.messages.mockResolvedValue({ data: [], nextBefore: null });
  });
  afterEach(() => vi.useRealTimers());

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
