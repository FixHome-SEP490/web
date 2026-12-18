import { computed, onScopeDispose, ref, watch, type Ref } from 'vue';
import {
  newClientMessageId,
  normalizeSupportChatMessage,
  supportChatApi,
  supportChatFailure,
  SUPPORT_CHAT_MAX_LENGTH,
  type SupportChatChannel,
  type SupportChatChannelState,
  type SupportChatMessage,
  type SupportChatPage,
} from '../api/support-chat.api';
import { chatSocketService, type SupportChatMessageEvent, type SupportChatReadEvent } from '../services/chat-socket.service';

/** How long the send button rests after a 429; the browser cannot read Retry-After (CORS). */
export const SUPPORT_CHAT_RATE_LIMIT_MS = 5000;

export interface PendingSupportMessage {
  clientMessageId: string;
  content: string;
  state: 'sending' | 'failed';
  /** Shown under a failed bubble. */
  error: string;
  /** A failed send that must not reuse its id (409): the retry takes a new one. */
  needsNewId: boolean;
}

export interface SupportChatThreadOptions {
  caseId: Ref<string | null>;
  /** Staff read one of the case's threads; a customer or technician reads their own. */
  side: 'staff' | 'party';
  channel?: Ref<SupportChatChannel>;
  /** Signed-in user, to tell own messages on staff room events (where `mine` is always false). */
  userId: Ref<string | null | undefined>;
  /** Off while the panel is hidden: nothing is read, sockets events are ignored. */
  active?: Ref<boolean>;
  /** Initial channel state when the caller already read it (staff channel list). */
  initialState?: Ref<SupportChatChannelState | null>;
}

function byTime(left: SupportChatMessage, right: SupportChatMessage): number {
  return Date.parse(left.createdAt) - Date.parse(right.createdAt) || left.id.localeCompare(right.id);
}

/**
 * One support case thread (B7). Separate from the booking chat store: no conversation, edit, delete or call.
 * Messages are merged by id; a pending bubble is replaced by the server's message carrying its clientMessageId,
 * whether the POST answer or the socket event comes first.
 */
export function useSupportChatThread(options: SupportChatThreadOptions) {
  const state = ref<SupportChatChannelState | null>(options.initialState?.value ?? null);
  const byId = ref(new Map<string, SupportChatMessage>());
  const pending = ref<PendingSupportMessage[]>([]);
  const nextBefore = ref<string | null>(null);
  const loading = ref(false);
  const loadingOlder = ref(false);
  const loadError = ref('');
  /** 404: the case has no such thread (technician delay, not this party's case). The caller hides the chat. */
  const notFound = ref(false);
  /** 401/403 other than read-only: everything shown is cleared. */
  const lostAccess = ref(false);
  const draft = ref('');
  const rateLimitedUntil = ref(0);
  const now = ref(Date.now());
  let generation = 0;
  let rateTimer: ReturnType<typeof setTimeout> | null = null;

  const active = computed(() => options.active?.value ?? true);
  const channel = computed<SupportChatChannel | null>(() => options.channel?.value ?? state.value?.channel ?? null);
  const messages = computed(() => [...byId.value.values()].sort(byTime));
  const canSend = computed(() => !!state.value?.canSend && !lostAccess.value);
  const rateLimited = computed(() => rateLimitedUntil.value > now.value);
  const draftLength = computed(() => draft.value.trim().length);
  const draftTooLong = computed(() => draftLength.value > SUPPORT_CHAT_MAX_LENGTH);

  function key(): string {
    return `${options.caseId.value ?? ''}:${channel.value ?? ''}`;
  }

  function resetView() {
    byId.value = new Map();
    pending.value = [];
    nextBefore.value = null;
    loadError.value = '';
    notFound.value = false;
    lostAccess.value = false;
  }

  function own(message: SupportChatMessage): SupportChatMessage {
    // Staff room events carry mine=false for everyone; REST and party events are already right.
    if (options.side === 'staff' && !message.mine && message.senderId && message.senderId === options.userId.value) {
      return { ...message, mine: true };
    }
    return message;
  }

  function merge(list: SupportChatMessage[]) {
    const next = new Map(byId.value);
    for (const raw of list) {
      const message = own(raw);
      next.set(message.id, message);
      if (message.clientMessageId) pending.value = pending.value.filter((item) => item.clientMessageId !== message.clientMessageId);
    }
    byId.value = next;
  }

  async function readState(): Promise<SupportChatChannelState | null> {
    const id = options.caseId.value;
    if (!id) return null;
    if (options.side === 'party') return supportChatApi.mineChannel(id);
    const all = await supportChatApi.channels(id);
    return all.find((item) => item.channel === channel.value) ?? null;
  }

  async function readPage(before: string | null): Promise<SupportChatPage> {
    const id = options.caseId.value!;
    if (options.side === 'party') return supportChatApi.mineMessages(id, { before });
    return supportChatApi.messages(id, channel.value!, { before });
  }

  function onLoadFailure(failure: unknown) {
    const kind = supportChatFailure(failure);
    if (kind === 'not_found') { notFound.value = true; return; }
    if (kind === 'forbidden' || kind === 'unauthorized') { resetView(); lostAccess.value = true; return; }
    loadError.value = 'Không tải được tin nhắn.';
  }

  /** Reads the thread state and its newest page; keeps pending bubbles and the draft. */
  async function load(withState = true) {
    const id = options.caseId.value;
    if (!id || !active.value || (options.side === 'staff' && !channel.value)) return;
    const run = ++generation;
    const owner = key();
    loading.value = true;
    loadError.value = '';
    try {
      const [nextState, page] = await Promise.all([withState ? readState() : Promise.resolve(state.value), readPage(null)]);
      if (run !== generation || owner !== key()) return;
      if (!nextState) { notFound.value = true; return; }
      state.value = nextState;
      merge(page.data);
      if (!nextBefore.value || byId.value.size <= page.data.length) nextBefore.value = page.nextBefore;
      notFound.value = false;
      void markRead();
    } catch (failure) {
      if (run === generation && owner === key()) onLoadFailure(failure);
    } finally {
      if (run === generation) loading.value = false;
    }
  }

  async function loadOlder() {
    if (!nextBefore.value || loadingOlder.value || !options.caseId.value) return;
    const owner = key();
    loadingOlder.value = true;
    try {
      const page = await readPage(nextBefore.value);
      if (owner !== key()) return;
      merge(page.data);
      nextBefore.value = page.nextBefore;
    } catch (failure) {
      if (owner === key()) onLoadFailure(failure);
    } finally {
      loadingOlder.value = false;
    }
  }

  let readPending = false;
  async function markRead() {
    const id = options.caseId.value;
    if (!id || !active.value || readPending || !state.value?.unreadCount) return;
    readPending = true;
    try {
      if (options.side === 'party') await supportChatApi.mineMarkRead(id);
      else await supportChatApi.markRead(id, channel.value!);
      if (state.value) state.value = { ...state.value, unreadCount: 0 };
    } catch {
      // Unread counts are advisory; the next read tries again.
    } finally {
      readPending = false;
    }
  }

  function startRateLimit() {
    rateLimitedUntil.value = Date.now() + SUPPORT_CHAT_RATE_LIMIT_MS;
    now.value = Date.now();
    if (rateTimer) clearTimeout(rateTimer);
    rateTimer = setTimeout(() => { now.value = Date.now(); }, SUPPORT_CHAT_RATE_LIMIT_MS + 50);
  }

  async function deliver(item: PendingSupportMessage) {
    const id = options.caseId.value;
    if (!id) return;
    const owner = key();
    item.state = 'sending';
    item.error = '';
    pending.value = [...pending.value];
    try {
      const result = options.side === 'party'
        ? await supportChatApi.mineSend(id, item.content, item.clientMessageId)
        : await supportChatApi.send(id, channel.value!, item.content, item.clientMessageId);
      if (owner !== key()) return;
      merge([{ ...result.message, mine: true, clientMessageId: result.message.clientMessageId ?? item.clientMessageId }]);
      pending.value = pending.value.filter((entry) => entry.clientMessageId !== item.clientMessageId);
    } catch (failure) {
      if (owner !== key()) return;
      const kind = supportChatFailure(failure);
      item.state = 'failed';
      if (kind === 'rate_limited') {
        startRateLimit();
        item.error = 'Gửi quá nhanh. Thử lại sau ít giây.';
      } else if (kind === 'read_only') {
        item.error = 'Chưa gửi được: cuộc trò chuyện chỉ còn xem.';
        void load(true);
      } else if (kind === 'client_id_reused') {
        item.needsNewId = true;
        item.error = 'Chưa gửi được. Bấm Gửi lại.';
      } else if (kind === 'not_found') {
        notFound.value = true;
        item.error = 'Chưa gửi được.';
      } else if (kind === 'forbidden' || kind === 'unauthorized') {
        resetView();
        lostAccess.value = true;
        return;
      } else if (kind === 'invalid') {
        item.error = `Tin nhắn cần 1–${SUPPORT_CHAT_MAX_LENGTH} ký tự.`;
      } else {
        item.error = 'Chưa gửi được.';
      }
      pending.value = [...pending.value];
    }
  }

  async function send() {
    const content = draft.value.trim();
    if (!content || draftTooLong.value || !canSend.value || rateLimited.value) return;
    const item: PendingSupportMessage = { clientMessageId: newClientMessageId(), content, state: 'sending', error: '', needsNewId: false };
    pending.value = [...pending.value, item];
    draft.value = '';
    await deliver(item);
  }

  async function retry(clientMessageId: string) {
    const item = pending.value.find((entry) => entry.clientMessageId === clientMessageId);
    if (!item || item.state === 'sending' || rateLimited.value || !canSend.value) return;
    if (item.needsNewId) {
      item.clientMessageId = newClientMessageId();
      item.needsNewId = false;
    }
    await deliver(item);
  }

  function setDraft(value: string) {
    draft.value = value;
  }

  function discard(clientMessageId: string) {
    pending.value = pending.value.filter((entry) => entry.clientMessageId !== clientMessageId);
  }

  function onSocketMessage(event: SupportChatMessageEvent) {
    if (!active.value || event.caseId !== options.caseId.value) return;
    if (options.side === 'staff' && event.channel !== channel.value) return;
    let message: SupportChatMessage;
    try {
      message = normalizeSupportChatMessage(event.message);
    } catch {
      return;
    }
    if (message.caseId !== options.caseId.value) return;
    merge([message]);
    if (!own(message).mine) {
      if (state.value) state.value = { ...state.value, unreadCount: state.value.unreadCount + 1, lastMessage: { id: message.id, senderRole: message.senderRole, preview: message.content.slice(0, 120), createdAt: message.createdAt } };
      void markRead();
    }
  }

  function onSocketRead(event: SupportChatReadEvent) {
    if (!state.value || event.caseId !== options.caseId.value) return;
    if (options.side === 'staff' && event.channel !== channel.value) return;
    const counterpartSide = options.side === 'staff' ? 'party' : 'manager';
    if (event.side === counterpartSide) state.value = { ...state.value, counterpartLastReadAt: event.lastReadAt };
  }

  const unsubscribe = chatSocketService.subscribe({
    onSupportChatMessage: onSocketMessage,
    onSupportChatRead: onSocketRead,
    // Anything said while the socket was down is read again; pending bubbles and the draft stay.
    onReady: () => { if (active.value) void load(true); },
  });
  onScopeDispose(() => {
    unsubscribe();
    if (rateTimer) clearTimeout(rateTimer);
    generation += 1;
  });

  watch([() => options.caseId.value, channel], () => {
    generation += 1;
    resetView();
    state.value = options.initialState?.value ?? null;
    draft.value = '';
    void load(true);
  });
  watch(active, (on) => { if (on) void load(true); }, { immediate: true });

  return {
    state, messages, pending, nextBefore, loading, loadingOlder, loadError, notFound, lostAccess,
    draft, draftLength, draftTooLong, canSend, rateLimited,
    load, loadOlder, send, retry, discard, markRead, setDraft,
  };
}

export type SupportChatThread = ReturnType<typeof useSupportChatThread>;
