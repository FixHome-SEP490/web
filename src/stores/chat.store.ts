// src/stores/chat.store.ts
import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import {
  isConversationClosedError,
  messagingApi,
  type ConversationItem,
  type ChatMessage,
} from '../api/messaging.api';
import { chatSocketService, type TypingEvent } from '../services/chat-socket.service';
import { registerTokenRefreshed } from '../api/client';
import { useAuthStore } from './auth.store';
import { coalesce } from '../utils/coalesce';
import { prepareVideo, VideoPrepError, videoProblemText } from '../lib/video-prep';
import { uploadErrorText, uploadWithRetry, UploadCancelledError } from '../lib/upload-retry';

export const useChatStore = defineStore('chat', () => {
  const authStore = useAuthStore();

  // State
  const conversations = ref<ConversationItem[]>([]);
  const activeConversationId = ref<string | null>(null);
  const messages = ref<Record<string, ChatMessage[]>>({});
  const nextBeforeMap = ref<Record<string, string | null>>({});
  const loadingConversations = ref(false);
  const loadingMessages = ref(false);
  const loadingMore = ref(false);
  const isWidgetOpen = ref(false);
  /**
   * The AI assistant panel. It lives here, next to the chat panel, because only
   * one floating panel may be open at a time: opening either closes the other,
   * whatever path opened it.
   */
  const isAiPanelOpen = ref(false);
  watch(isWidgetOpen, (open) => {
    if (open) isAiPanelOpen.value = false;
  });
  watch(isAiPanelOpen, (open) => {
    if (open) isWidgetOpen.value = false;
  });
  const isSocketConnected = ref(false);
  const isInitialized = ref(false);

  // Typing tracking per conversation
  const typingMap = ref<Record<string, { isTyping: boolean; userName?: string }>>({});
  const typingTimeoutMap = new Map<string, ReturnType<typeof setTimeout>>();

  // Getters
  const totalUnreadCount = computed(() => {
    return conversations.value.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  });

  const activeConversation = computed<ConversationItem | null>(() => {
    if (!activeConversationId.value) return null;
    return conversations.value.find((c) => c.id === activeConversationId.value) || null;
  });

  const activeMessages = computed<ChatMessage[]>(() => {
    if (!activeConversationId.value) return [];
    return messages.value[activeConversationId.value] || [];
  });

  const isCounterpartTyping = computed<boolean>(() => {
    if (!activeConversationId.value) return false;
    return typingMap.value[activeConversationId.value]?.isTyping ?? false;
  });

  // A read can answer after the socket already brought something newer. Every read takes a number when it starts and
  // every live change takes one too, so an older answer never undoes a newer message, edit, deletion or closing.
  let clock = 0;
  const messagesReadAt = new Map<string, number>();
  const conversationReadAt = new Map<string, number>();
  /** The last live change of a thread's preview or unread count. */
  const conversationTouchedAt = new Map<string, number>();
  let listReadAt = 0;
  let latestMessagesRead = 0;
  /** Edits and deletions that arrive while a thread is being read: its answer may still hold the old version. */
  const runningReads = new Map<string, number>();
  const changesDuringRead = new Map<string, Map<string, ChatMessage>>();

  const timeOf = (value: string | null | undefined) => (value ? new Date(value).getTime() : 0);
  const byTime = (a: ChatMessage, b: ChatMessage) => timeOf(a.createdAt) - timeOf(b.createdAt);
  const sameMessage = (a: ChatMessage, b: ChatMessage) =>
    a.id === b.id || (!!a.clientMessageId && a.clientMessageId === b.clientMessageId);
  const isSending = (m: ChatMessage) => m.id === m.clientMessageId;
  /** False once another account signed in while the read was running. */
  const sameViewer = (viewerId: string | undefined) => !viewerId || viewerId === authStore.user?.id;

  /** The newer version of one message; the file picked on this device stays shown with it. */
  function newerMessage(current: ChatMessage, incoming: ChatMessage): ChatMessage {
    const keepCurrent = !isSending(current) && (current.isDeleted !== incoming.isDeleted
      ? current.isDeleted
      : timeOf(current.editedAt) > timeOf(incoming.editedAt));
    if (keepCurrent) return current;
    return current.localPreviewUrl && !incoming.isDeleted ? { ...incoming, localPreviewUrl: current.localPreviewUrl } : incoming;
  }

  function beginRead(conversationId: string) {
    runningReads.set(conversationId, (runningReads.get(conversationId) ?? 0) + 1);
  }

  function endRead(conversationId: string) {
    const left = (runningReads.get(conversationId) ?? 1) - 1;
    if (left > 0) {
      runningReads.set(conversationId, left);
      return;
    }
    runningReads.delete(conversationId);
    changesDuringRead.delete(conversationId);
  }

  function applyMessageChange(msg: ChatMessage) {
    if (runningReads.has(msg.conversationId)) {
      const changes = changesDuringRead.get(msg.conversationId) ?? new Map<string, ChatMessage>();
      const known = changes.get(msg.id);
      changes.set(msg.id, known ? newerMessage(known, msg) : msg);
      changesDuringRead.set(msg.conversationId, changes);
    }
    const list = messages.value[msg.conversationId];
    if (list) messages.value[msg.conversationId] = list.map((m) => (m.id === msg.id ? newerMessage(m, msg) : m));
  }

  /** Puts a page read from the server together with what is already here; `keep` says which local messages it lacks stay. */
  function mergePage(conversationId: string, page: ChatMessage[], keep: (m: ChatMessage) => boolean) {
    const local = messages.value[conversationId] || [];
    const changes = changesDuringRead.get(conversationId);
    const read = page.map((m) => {
      const change = changes?.get(m.id);
      const latest = change ? newerMessage(m, change) : m;
      const mine = local.find((l) => sameMessage(l, m));
      return mine ? newerMessage(mine, latest) : latest;
    });
    const others = local.filter((l) => !page.some((m) => sameMessage(l, m)) && keep(l));
    // Chronological: oldest at top, newest at bottom.
    messages.value[conversationId] = [...read, ...others].sort(byTime);
  }

  function touchConversation(conversationId: string) {
    conversationTouchedAt.set(conversationId, ++clock);
  }

  /** A thread as read from the server, unless a later read or a live change already says otherwise. */
  function newerConversation(read: ConversationItem, startedAt: number): ConversationItem {
    const local = conversations.value.find((c) => c.id === read.id);
    if (local && (conversationReadAt.get(read.id) ?? 0) > startedAt) return local;
    conversationReadAt.set(read.id, startedAt);
    const touchedSince = (conversationTouchedAt.get(read.id) ?? 0) > startedAt;
    if (!local || !touchedSince || timeOf(read.lastMessageAt) > timeOf(local.lastMessageAt)) return read;
    return { ...read, lastMessageAt: local.lastMessageAt, lastMessagePreview: local.lastMessagePreview, unreadCount: local.unreadCount };
  }

  // Actions
  function initSocket() {
    if (isInitialized.value) return;
    isInitialized.value = true;

    // Hook into token refresh
    registerTokenRefreshed((newToken) => {
      chatSocketService.updateToken(newToken);
    });

    chatSocketService.subscribe({
      onStatusChange(connected) {
        isSocketConnected.value = connected;
      },
      onReconnected() {
        void fetchConversations();
        if (activeConversationId.value) {
          void loadMessages(activeConversationId.value, true);
        }
      },
      onMessageNew(msg: ChatMessage) {
        handleIncomingMessage(msg);
      },
      onMessageUpdated(msg: ChatMessage) {
        handleUpdatedMessage(msg);
      },
      onMessageDeleted(msg: ChatMessage) {
        handleDeletedMessage(msg);
      },
      onConversationUpdated(payload) {
        void handleConversationUpdated(payload.conversationId);
      },
      onTyping(event: TypingEvent) {
        handleTypingEvent(event);
      },
    });

    if (authStore.token) {
      void chatSocketService.connect(authStore.token);
      void fetchConversations();
    }
  }

  function handleIncomingMessage(msg: ChatMessage) {
    const list = messages.value[msg.conversationId] || [];
    if (list.some((m) => sameMessage(m, msg))) {
      messages.value[msg.conversationId] = list.map((m) => (sameMessage(m, msg) ? newerMessage(m, msg) : m));
    } else {
      messages.value[msg.conversationId] = [...list, msg].sort(byTime);
    }

    // Update conversation metadata
    const conv = conversations.value.find((c) => c.id === msg.conversationId);
    if (conv) {
      touchConversation(conv.id);
      conv.lastMessageAt = msg.createdAt;
      conv.lastMessagePreview = msg.isDeleted ? 'Tin nhắn đã được gỡ' : msg.content;

      const isMe = msg.senderId === authStore.user?.id;
      const isActiveScreen = activeConversationId.value === msg.conversationId && isWidgetOpen.value;

      if (!isMe) {
        if (isActiveScreen) {
          void markAsRead(msg.conversationId);
        } else {
          conv.unreadCount = (conv.unreadCount || 0) + 1;
        }
      }

      // Re-order conversations with newest activity first
      conversations.value = [
        conv,
        ...conversations.value.filter((c) => c.id !== msg.conversationId),
      ];
    } else {
      // Unknown conversation, refresh full list
      void fetchConversations();
    }
  }

  function handleUpdatedMessage(msg: ChatMessage) {
    applyMessageChange(msg);
    const conv = conversations.value.find((c) => c.id === msg.conversationId);
    if (conv && conv.lastMessageAt === msg.createdAt) {
      touchConversation(conv.id);
      conv.lastMessagePreview = msg.content;
    }
  }

  function handleDeletedMessage(msg: ChatMessage) {
    applyMessageChange(msg);
    const conv = conversations.value.find((c) => c.id === msg.conversationId);
    if (conv && conv.lastMessageAt === msg.createdAt) {
      touchConversation(conv.id);
      conv.lastMessagePreview = 'Tin nhắn đã được gỡ';
    }
  }

  async function handleConversationUpdated(conversationId: string) {
    const startedAt = ++clock;
    const viewerId = authStore.user?.id;
    try {
      const read = await messagingApi.getConversation(conversationId);
      if (!sameViewer(viewerId)) return;
      const updated = newerConversation(read, startedAt);
      const index = conversations.value.findIndex((c) => c.id === conversationId);
      if (index >= 0) {
        conversations.value[index] = updated;
      } else {
        conversations.value.unshift(updated);
      }
    } catch {
      void fetchConversations();
    }
  }

  function handleTypingEvent(event: TypingEvent) {
    if (event.userId === authStore.user?.id) return;

    typingMap.value[event.conversationId] = {
      isTyping: event.isTyping,
    };

    const existingTimeout = typingTimeoutMap.get(event.conversationId);
    if (existingTimeout) clearTimeout(existingTimeout);

    if (event.isTyping) {
      const timer = setTimeout(() => {
        typingMap.value[event.conversationId] = { isTyping: false };
      }, 3000);
      typingTimeoutMap.set(event.conversationId, timer);
    }
  }

  // The socket set-up and the layout both ask when a page opens: one request serves them.
  const readConversations = coalesce(async () => {
    const startedAt = ++clock;
    const viewerId = authStore.user?.id;
    return { data: await messagingApi.listConversations(), startedAt, viewerId };
  });
  async function fetchConversations() {
    if (!authStore.isAuthenticated) return;
    try {
      loadingConversations.value = true;
      const { data, startedAt, viewerId } = await readConversations();
      if (!sameViewer(viewerId) || startedAt < listReadAt) return;
      listReadAt = startedAt;
      const readTimes = new Map(data.map((c) => [c.id, c.lastMessageAt]));
      const added = conversations.value.filter((c) => !readTimes.has(c.id) && (conversationReadAt.get(c.id) ?? 0) > startedAt);
      const merged = [...added, ...data.map((c) => newerConversation(c, startedAt))];
      // The server's order, with the threads that moved while it was being read in front.
      const moved = merged.filter((c) => c.lastMessageAt !== readTimes.get(c.id));
      moved.sort((a, b) => timeOf(b.lastMessageAt) - timeOf(a.lastMessageAt));
      conversations.value = [...moved, ...merged.filter((c) => !moved.includes(c))];
    } catch (err) {
      console.error('Failed to load conversations:', err);
    } finally {
      loadingConversations.value = false;
    }
  }

  async function selectConversation(conversationId: string) {
    const switching = activeConversationId.value !== conversationId;
    if (activeConversationId.value && switching) {
      chatSocketService.forgetConversation(activeConversationId.value);
    }

    activeConversationId.value = conversationId;
    chatSocketService.joinConversation(conversationId);

    // BUG DETECTOR 156: while another conversation was open this one's room was
    // left, so messages sent meanwhile never arrived. Reload it on every switch.
    await loadMessages(conversationId, switching);
    // Left before it loaded: nothing of it was seen, so it stays unread.
    if (activeConversationId.value !== conversationId) return;
    await markAsRead(conversationId);
  }

  async function loadMessages(conversationId: string, force = false) {
    if (!force && messages.value[conversationId]?.length) {
      return;
    }

    const startedAt = ++clock;
    const viewerId = authStore.user?.id;
    latestMessagesRead = startedAt;
    beginRead(conversationId);
    try {
      loadingMessages.value = true;
      const page = await messagingApi.listMessages(conversationId, { limit: 30 });
      if (!sameViewer(viewerId) || (messagesReadAt.get(conversationId) ?? 0) > startedAt) return;
      messagesReadAt.set(conversationId, startedAt);
      // Messages older than this page come back with "load older"; newer or still sending ones stay.
      const oldest = Math.min(...page.data.map((m) => timeOf(m.createdAt)));
      mergePage(conversationId, page.data, (m) => isSending(m) || !page.data.length || timeOf(m.createdAt) >= oldest);
      nextBeforeMap.value[conversationId] = page.nextBefore;
    } catch (err) {
      console.error('Failed to load messages:', err);
    } finally {
      endRead(conversationId);
      if (latestMessagesRead === startedAt) loadingMessages.value = false;
    }
  }

  async function loadOlderMessages(conversationId: string) {
    const before = nextBeforeMap.value[conversationId];
    if (!before || loadingMore.value) return;

    const viewerId = authStore.user?.id;
    beginRead(conversationId);
    try {
      loadingMore.value = true;
      const page = await messagingApi.listMessages(conversationId, { limit: 30, before });
      // The thread was read again meanwhile and starts elsewhere now: this page no longer joins it.
      if (!sameViewer(viewerId) || nextBeforeMap.value[conversationId] !== before) return;
      mergePage(conversationId, page.data, () => true);
      nextBeforeMap.value[conversationId] = page.nextBefore;
    } catch (err) {
      console.error('Failed to load older messages:', err);
    } finally {
      endRead(conversationId);
      loadingMore.value = false;
    }
  }

  async function sendMessage(content: string) {
    const convId = activeConversationId.value;
    if (!convId || !content.trim()) return;

    const trimmed = content.trim();
    const clientMessageId = `web_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // Optimistic message
    const optimisticMsg: ChatMessage = {
      id: clientMessageId,
      conversationId: convId,
      senderId: authStore.user?.id || '',
      content: trimmed,
      createdAt: new Date().toISOString(),
      editedAt: null,
      isDeleted: false,
      clientMessageId,
    };

    const currentList = messages.value[convId] || [];
    messages.value[convId] = [...currentList, optimisticMsg];

    // Stop typing indicator immediately when sending
    sendTyping(false);

    try {
      const persisted = await messagingApi.sendMessage(convId, trimmed, clientMessageId);
      // Replace optimistic message with persisted one
      messages.value[convId] = (messages.value[convId] || []).map((m) =>
        m.clientMessageId === clientMessageId ? newerMessage(m, persisted) : m,
      );
      // Update preview in list
      const conv = conversations.value.find((c) => c.id === convId);
      if (conv) {
        touchConversation(convId);
        conv.lastMessageAt = persisted.createdAt;
        conv.lastMessagePreview = persisted.content;
      }
    } catch (err) {
      // Revert or mark error
      messages.value[convId] = (messages.value[convId] || []).filter(
        (m) => m.clientMessageId !== clientMessageId,
      );
      // The order completed meanwhile: reload the thread so the composer locks.
      if (isConversationClosedError(err)) void handleConversationUpdated(convId);
      throw err;
    }
  }

  /**
   * A photo or short video, with an optional caption (PO 18/10/2026). The bubble
   * shows the local file at once and turns into the stored one when the upload ends.
   */
  /** What a bubble still sending needs to be sent again, by its client id. */
  const outgoing = new Map<string, { convId: string; file: File; caption: string; prepared?: File; controller?: AbortController }>();

  function patchOutgoing(convId: string, clientMessageId: string, change: Partial<ChatMessage>) {
    messages.value[convId] = (messages.value[convId] || []).map((m) =>
      m.clientMessageId === clientMessageId && m.id === clientMessageId ? { ...m, ...change } : m,
    );
  }

  /**
   * Sends a photo or short video (PO 18/10/2026: weak connections). The bubble
   * shows the local file at once with how far it is: a video is first made light
   * on the device, then goes up with progress and is retried when the connection
   * drops. If it still fails, the bubble stays with Thử lại / Bỏ instead of
   * vanishing; sending again uses the same client id, so it is never stored twice.
   * The composer stays free meanwhile.
   */
  async function sendAttachment(file: File, caption = '') {
    const convId = activeConversationId.value;
    if (!convId) return;
    const clientMessageId = `web_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const kind: 'image' | 'video' = file.type.startsWith('video/') ? 'video' : 'image';
    const localPreviewUrl = URL.createObjectURL(file);
    const optimisticMsg: ChatMessage = {
      id: clientMessageId,
      conversationId: convId,
      senderId: authStore.user?.id || '',
      content: caption.trim(),
      createdAt: new Date().toISOString(),
      editedAt: null,
      isDeleted: false,
      clientMessageId,
      attachment: { kind, mimeType: file.type, sizeBytes: file.size },
      localPreviewUrl,
      upload: { state: kind === 'video' ? 'preparing' : 'uploading', progress: 0 },
    };
    messages.value[convId] = [...(messages.value[convId] || []), optimisticMsg];
    sendTyping(false);
    outgoing.set(clientMessageId, { convId, file, caption });
    await deliverAttachment(clientMessageId);
  }

  async function deliverAttachment(clientMessageId: string) {
    const job = outgoing.get(clientMessageId);
    if (!job) return;
    const { convId, caption } = job;
    const kind: 'image' | 'video' = job.file.type.startsWith('video/') ? 'video' : 'image';
    const controller = new AbortController();
    job.controller = controller;
    try {
      if (kind === 'video' && !job.prepared) {
        patchOutgoing(convId, clientMessageId, { upload: { state: 'preparing', progress: 0 } });
        const prepared = await prepareVideo(job.file, {
          signal: controller.signal,
          onProgress: (progress) => patchOutgoing(convId, clientMessageId, { upload: { state: 'preparing', progress } }),
        });
        job.prepared = prepared.file;
      }
      if (controller.signal.aborted) return;
      patchOutgoing(convId, clientMessageId, { upload: { state: 'uploading', progress: 0 } });
      let shown = 0;
      const persisted = await uploadWithRetry(
        ({ onProgress, signal }) => messagingApi.sendAttachment(convId, job.prepared ?? job.file, caption, clientMessageId, { onProgress, signal }),
        {
          signal: controller.signal,
          onProgress: (progress) => {
            shown = Math.max(shown, progress);
            patchOutgoing(convId, clientMessageId, { upload: { state: 'uploading', progress: shown } });
          },
        },
      );
      outgoing.delete(clientMessageId);
      // Keep showing the local file until this bubble unmounts; the stored copy loads on the next visit.
      messages.value[convId] = (messages.value[convId] || []).map((m) =>
        m.clientMessageId === clientMessageId ? newerMessage(m, persisted) : m,
      );
      const conv = conversations.value.find((c) => c.id === convId);
      if (conv) {
        touchConversation(convId);
        conv.lastMessageAt = persisted.createdAt;
        conv.lastMessagePreview = persisted.content || (kind === 'video' ? 'Đã gửi một video' : 'Đã gửi một ảnh');
      }
    } catch (err) {
      if (controller.signal.aborted || err instanceof UploadCancelledError) return;
      if (isConversationClosedError(err)) {
        discardAttachment(clientMessageId);
        void handleConversationUpdated(convId);
        throw err;
      }
      const error = err instanceof VideoPrepError ? videoProblemText(err.problem) : uploadErrorText(err);
      patchOutgoing(convId, clientMessageId, { upload: { state: 'failed', progress: 0, error } });
    }
  }

  /** Sends a failed photo or video again (same client id: stored once). */
  function retryAttachment(clientMessageId: string) {
    return deliverAttachment(clientMessageId);
  }

  /** Drops a photo or video that is still sending or failed. */
  function discardAttachment(clientMessageId: string) {
    const job = outgoing.get(clientMessageId);
    if (!job) return;
    job.controller?.abort();
    outgoing.delete(clientMessageId);
    const bubble = (messages.value[job.convId] || []).find((m) => m.clientMessageId === clientMessageId && m.id === clientMessageId);
    if (bubble?.localPreviewUrl) URL.revokeObjectURL(bubble.localPreviewUrl);
    messages.value[job.convId] = (messages.value[job.convId] || []).filter((m) => !(m.clientMessageId === clientMessageId && m.id === clientMessageId));
  }

  async function editMessage(messageId: string, content: string) {
    const convId = activeConversationId.value;
    if (!convId || !content.trim()) return;

    const updated = await messagingApi.editMessage(messageId, content.trim());
    handleUpdatedMessage(updated);
  }

  async function deleteMessage(messageId: string) {
    const deleted = await messagingApi.deleteMessage(messageId);
    handleDeletedMessage(deleted);
  }

  async function markAsRead(conversationId: string) {
    const conv = conversations.value.find((c) => c.id === conversationId);
    if (conv && conv.unreadCount > 0) {
      touchConversation(conversationId);
      conv.unreadCount = 0;
    }
    try {
      await messagingApi.markRead(conversationId);
    } catch {
      // non-critical
    }
  }

  let typingDebounce: ReturnType<typeof setTimeout> | null = null;
  function sendTyping(isTyping: boolean) {
    const convId = activeConversationId.value;
    if (!convId) return;

    if (typingDebounce) clearTimeout(typingDebounce);

    chatSocketService.sendTyping(convId, isTyping);

    if (isTyping) {
      typingDebounce = setTimeout(() => {
        chatSocketService.sendTyping(convId, false);
      }, 2500);
    }
  }

  async function openConversationForBooking(bookingId: string) {
    if (!conversations.value.length) {
      await fetchConversations();
    }
    const conv = conversations.value.find((c) => c.bookingId === bookingId);
    if (conv) {
      await selectConversation(conv.id);
      isWidgetOpen.value = true;
      return conv;
    }
    return null;
  }

  function toggleWidget(open?: boolean) {
    isWidgetOpen.value = open !== undefined ? open : !isWidgetOpen.value;
    if (isWidgetOpen.value && activeConversationId.value) {
      void markAsRead(activeConversationId.value);
    }
  }

  function closeWidget() {
    isWidgetOpen.value = false;
  }

  function toggleAiPanel(open?: boolean) {
    isAiPanelOpen.value = open !== undefined ? open : !isAiPanelOpen.value;
  }

  return {
    conversations,
    activeConversationId,
    messages,
    loadingConversations,
    loadingMessages,
    loadingMore,
    isWidgetOpen,
    isAiPanelOpen,
    isSocketConnected,
    totalUnreadCount,
    activeConversation,
    activeMessages,
    isCounterpartTyping,
    initSocket,
    fetchConversations,
    selectConversation,
    loadMessages,
    loadOlderMessages,
    sendMessage,
    sendAttachment,
    retryAttachment,
    discardAttachment,
    editMessage,
    deleteMessage,
    markAsRead,
    sendTyping,
    openConversationForBooking,
    toggleWidget,
    closeWidget,
    toggleAiPanel,
  };
});
