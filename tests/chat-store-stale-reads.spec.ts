import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { ChatMessage, ConversationItem, MessagePage } from '../src/api/messaging.api';
import type { ChatSocketHandlers } from '../src/services/chat-socket.service';

// P1-07 (30/12/2026): a slow read of the chat never undoes what the socket already brought.
const { api, socket } = vi.hoisted(() => ({
  api: { listMessages: vi.fn(), listConversations: vi.fn(), getConversation: vi.fn(), markRead: vi.fn(async () => undefined), sendMessage: vi.fn() },
  socket: { handlers: {} as Record<string, (...args: unknown[]) => void> },
}));
vi.mock('../src/api/messaging.api', () => ({ isConversationClosedError: () => false, messagingApi: api }));
vi.mock('../src/services/chat-socket.service', () => ({
  chatSocketService: {
    subscribe: (handlers: ChatSocketHandlers) => { socket.handlers = handlers as never; return () => {}; },
    joinConversation: vi.fn(), forgetConversation: vi.fn(), connect: vi.fn(async () => undefined), sendTyping: vi.fn(), updateToken: vi.fn(),
  },
}));
import { useAuthStore } from '../src/stores/auth.store';
import { useChatStore } from '../src/stores/chat.store';
import { deferred } from './support/csv';

const at = (minute: number) => `2026-12-30T02:${String(minute).padStart(2, '0')}:00.000Z`;
const msg = (id: string, minute: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id, conversationId: 'a', senderId: 'tech', content: `tin ${id}`, createdAt: at(minute), editedAt: null, isDeleted: false, clientMessageId: null, ...extra,
});
const thread = (id: string, extra: Partial<ConversationItem> = {}): ConversationItem => ({
  id, bookingId: `bk-${id}`, serviceOrderId: `so-${id}`, status: 'active', serviceName: 'Sửa', counterpart: { id: 'tech', fullName: 'Thợ', avatarUrl: null, role: 'technician' },
  lastMessageAt: at(1), lastMessagePreview: 'cũ', unreadCount: 0, canSend: true, closedReason: null, ...extra,
});
const closed = { canSend: false, closedReason: 'order_completed' as const };
const page = (data: ChatMessage[], nextBefore: string | null = null): MessagePage => ({ data, nextBefore });
const ids = (store: ReturnType<typeof useChatStore>, id = 'a') => (store.messages[id] ?? []).map((m) => m.id);

async function start(threads = [thread('a'), thread('b')]) {
  api.listConversations.mockResolvedValue(threads);
  const auth = useAuthStore();
  auth.token = 'token';
  auth.user = { id: 'me', role: 'customer', fullName: 'Khách', email: 'k@example.test' } as never;
  const store = useChatStore();
  store.initSocket();
  await flushPromises();
  // A later read of the list is a new request, not the one shared at start-up.
  await new Promise((r) => setTimeout(r));
  return store;
}

beforeEach(() => {
  vi.resetAllMocks();
  api.markRead.mockResolvedValue(undefined);
  setActivePinia(createPinia());
  localStorage.clear();
});

describe('messages: the socket is ahead of a slow read', () => {
  it('keeps a new message, an edit and a deletion that arrived while the thread was being read', async () => {
    const store = await start();
    const slow = deferred<MessagePage>();
    api.listMessages.mockReturnValue(slow.promise);
    void store.selectConversation('a');
    socket.handlers.onMessageUpdated(msg('m1', 1, { content: 'đã sửa', editedAt: at(5) }));
    socket.handlers.onMessageDeleted(msg('m2', 2, { content: '', isDeleted: true }));
    socket.handlers.onMessageNew(msg('m4', 4));
    slow.resolve(page([msg('m3', 3), msg('m2', 2), msg('m1', 1)]));
    await flushPromises();
    expect(ids(store)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(store.messages.a[0].content).toBe('đã sửa');
    expect(store.messages.a[1].isDeleted).toBe(true);
  });

  it('shows a message once when the read already holds it, in its newest version', async () => {
    const store = await start();
    const slow = deferred<MessagePage>();
    api.listMessages.mockReturnValue(slow.promise);
    void store.selectConversation('a');
    socket.handlers.onMessageNew(msg('m1', 1));
    slow.resolve(page([msg('m1', 1, { content: 'bản mới', editedAt: at(3) })]));
    await flushPromises();
    expect(ids(store)).toEqual(['m1']);
    expect(store.messages.a[0].content).toBe('bản mới');
    // The event of an older version, delivered late, changes nothing either.
    socket.handlers.onMessageUpdated(msg('m1', 1, { content: 'bản giữa', editedAt: at(2) }));
    expect(store.messages.a[0].content).toBe('bản mới');
  });

  it('reads again after a reconnect without dropping a photo still being sent, nor doubling a sent message', async () => {
    const store = await start();
    api.listMessages.mockResolvedValue(page([msg('m1', 1)]));
    await store.selectConversation('a');
    const sent = msg('m2', 2, { senderId: 'me', clientMessageId: 'web_1' });
    store.messages.a = [...store.messages.a, msg('web_1', 2, { senderId: 'me', clientMessageId: 'web_1' }), msg('web_2', 3, { senderId: 'me', clientMessageId: 'web_2', upload: { state: 'uploading', progress: 0.5 } })];
    api.listMessages.mockResolvedValue(page([sent, msg('m1', 1)]));
    socket.handlers.onReconnected();
    await flushPromises();
    expect(ids(store)).toEqual(['m1', 'm2', 'web_2']);
  });

  it('the older of two reads of a thread is ignored when it answers last', async () => {
    const store = await start();
    api.listMessages.mockResolvedValue(page([msg('m1', 1)]));
    await store.selectConversation('a');
    const older = deferred<MessagePage>();
    const newer = deferred<MessagePage>();
    api.listMessages.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    void store.loadMessages('a', true);
    void store.loadMessages('a', true);
    newer.resolve(page([msg('m3', 3), msg('m2', 2)], at(2)));
    await flushPromises();
    older.resolve(page([msg('m1', 1)], null));
    await flushPromises();
    expect(ids(store)).toEqual(['m2', 'm3']);
    api.listMessages.mockResolvedValue(page([msg('m1', 1)]));
    await store.loadOlderMessages('a');
    expect(api.listMessages).toHaveBeenLastCalledWith('a', { limit: 30, before: at(2) });
    expect(ids(store)).toEqual(['m1', 'm2', 'm3']);
  });

  it('older pages keep edits made meanwhile and repeat no message', async () => {
    const store = await start();
    api.listMessages.mockResolvedValue(page([msg('m3', 3), msg('m2', 2)], at(2)));
    await store.selectConversation('a');
    const slow = deferred<MessagePage>();
    api.listMessages.mockReturnValue(slow.promise);
    void store.loadOlderMessages('a');
    socket.handlers.onMessageDeleted(msg('m1', 1, { isDeleted: true, content: '' }));
    slow.resolve(page([msg('m2', 2), msg('m1', 1)]));
    await flushPromises();
    expect(ids(store)).toEqual(['m1', 'm2', 'm3']);
    expect(store.messages.a[0].isDeleted).toBe(true);
  });
});

describe('switching threads while a read is running', () => {
  it('leaves the thread on screen, its loading state and the unread count of the one left alone', async () => {
    const store = await start([thread('a', { unreadCount: 2 }), thread('b')]);
    const slowA = deferred<MessagePage>();
    const slowB = deferred<MessagePage>();
    api.listMessages.mockImplementation((id: string) => (id === 'a' ? slowA.promise : slowB.promise));
    void store.selectConversation('a');
    void store.selectConversation('b');
    slowA.resolve(page([msg('m1', 1)]));
    await flushPromises();
    expect(store.loadingMessages).toBe(true);
    expect(store.activeMessages).toEqual([]);
    expect(api.markRead).not.toHaveBeenCalledWith('a');
    slowB.resolve(page([msg('n1', 1, { conversationId: 'b' })]));
    await flushPromises();
    expect(store.loadingMessages).toBe(false);
    expect(store.activeMessages.map((m) => m.id)).toEqual(['n1']);
    expect(ids(store)).toEqual(['m1']);
    expect(store.conversations.find((c) => c.id === 'a')?.unreadCount).toBe(2);
  });
});

describe('open or closed: the newest answer decides', () => {
  it('an older list does not reopen a thread that closed meanwhile, and leaves the others current', async () => {
    const store = await start();
    const slow = deferred<ConversationItem[]>();
    api.listConversations.mockReturnValue(slow.promise);
    void store.fetchConversations();
    api.getConversation.mockResolvedValue(thread('a', closed));
    socket.handlers.onConversationUpdated({ conversationId: 'a' });
    await flushPromises();
    slow.resolve([thread('a'), thread('b', { serviceName: 'Mới' })]);
    await flushPromises();
    expect(store.conversations.find((c) => c.id === 'a')).toMatchObject(closed);
    expect(store.conversations.find((c) => c.id === 'b')).toMatchObject({ canSend: true, serviceName: 'Mới' });
  });

  it('of two reads of one thread the later one wins in either order', async () => {
    const store = await start();
    const first = deferred<ConversationItem>();
    const second = deferred<ConversationItem>();
    api.getConversation.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    socket.handlers.onConversationUpdated({ conversationId: 'a' });
    socket.handlers.onConversationUpdated({ conversationId: 'a' });
    second.resolve(thread('a', closed));
    await flushPromises();
    first.resolve(thread('a'));
    await flushPromises();
    expect(store.conversations.find((c) => c.id === 'a')).toMatchObject(closed);
  });

  it('a warranty claim that reopens the thread on the server opens it here too', async () => {
    const store = await start([thread('a', closed)]);
    api.getConversation.mockResolvedValue(thread('a'));
    socket.handlers.onConversationUpdated({ conversationId: 'a' });
    await flushPromises();
    expect(store.conversations[0]).toMatchObject({ canSend: true, closedReason: null });
    // And through the list, as after a reconnect.
    store.conversations = [thread('a', closed)];
    api.listConversations.mockResolvedValue([thread('a')]);
    await store.fetchConversations();
    expect(store.conversations[0]).toMatchObject({ canSend: true, closedReason: null });
  });

  it('a slow list keeps the preview and unread count of a message that came after it was asked for', async () => {
    const store = await start();
    const slow = deferred<ConversationItem[]>();
    api.listConversations.mockReturnValue(slow.promise);
    void store.fetchConversations();
    socket.handlers.onMessageNew(msg('m9', 9, { conversationId: 'b' }));
    slow.resolve([thread('a', { ...closed }), thread('b')]);
    await flushPromises();
    expect(store.conversations.map((c) => c.id)).toEqual(['b', 'a']);
    expect(store.conversations[0]).toMatchObject({ lastMessagePreview: 'tin m9', lastMessageAt: at(9), unreadCount: 1 });
    expect(store.conversations[1]).toMatchObject(closed);
  });

  it('an answer for the account that signed out is not shown to the next one', async () => {
    const store = await start([]);
    const slow = deferred<ConversationItem[]>();
    api.listConversations.mockReturnValue(slow.promise);
    void store.fetchConversations();
    useAuthStore().user = { id: 'other', role: 'customer', fullName: 'Khác', email: 'o@example.test' } as never;
    slow.resolve([thread('a')]);
    await flushPromises();
    expect(store.conversations).toEqual([]);
  });
});
