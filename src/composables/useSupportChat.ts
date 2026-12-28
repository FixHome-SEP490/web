import { computed, nextTick, onMounted, onScopeDispose, ref, watch, type Ref } from 'vue';
import {
  newClientMessageId,
  normalizeSupportChatMessage,
  supportChatApi,
  supportChatFailure,
  supportChatImageProblem,
  SUPPORT_CHAT_IMAGE_REFUSED,
  SUPPORT_CHAT_MAX_LENGTH,
  type SupportChatChannel,
  type SupportChatChannelState,
  type SupportChatMessage,
  type SupportChatPage,
} from '../api/support-chat.api';
import { readAssistedDraftSummary, type AssistedDraftSummary } from '../api/assisted-booking-drafts.api';
import { getHttpStatus } from '../api/client';
import { uploadWithRetry } from '../lib/upload-retry';
import { chatSocketService, type SupportChatDraftEvent, type SupportChatMessageEvent, type SupportChatReadEvent } from '../services/chat-socket.service';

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
  /** SM-04: the photo this bubble sends, its local copy and how far the upload is (0..1). */
  image?: { file: File; previewUrl: string; progress: number };
  /** The server refused this very photo: sending it again cannot help. */
  final?: boolean;
}

export interface SupportChatThreadOptions {
  caseId: Ref<string | null>;
  /** Staff read one of the case's threads; a customer or technician reads their own. */
  side: 'staff' | 'party';
  channel?: Ref<SupportChatChannel>;
  /** Signed-in user, to tell own messages on staff room events (where `mine` is always false). */
  userId: Ref<string | null | undefined>;
  /** Opaque in-memory auth scope; never persisted or logged. */
  sessionKey?: Ref<string>;
  /** Off while the panel is hidden: nothing is read, sockets events are ignored. */
  active?: Ref<boolean>;
  /** Initial channel state when the caller already read it (staff channel list). */
  initialState?: Ref<SupportChatChannelState | null>;
  /**
   * C04: the case is closed on the parent's fresh read. Writing stops at once (composer and "Gửi lại"); history
   * stays readable. The server still decides; this never opens writing the server did not allow.
   */
  closed?: Ref<boolean>;
  /** C01: while inactive (collapsed), read only the thread state for the unread badge; never mark read. */
  peekWhenInactive?: boolean;
  /**
   * C02: reload on every socket handshake. The staff panel turns this off and reloads after its room join is
   * acknowledged, so the newest page is read once the live updates are flowing again.
   */
  reloadOnReady?: boolean;
}

/**
 * C03: drafts and unsent bubbles of this browser session, per account + case + thread. Kept in memory only;
 * another account clears them all.
 */
const sessionDrafts = new Map<string, string>();
const sessionPending = new Map<string, PendingSupportMessage[]>();
let sessionOwner: string | null | undefined;

function releaseImages(items: Iterable<PendingSupportMessage>) {
  for (const item of items) if (item.image) URL.revokeObjectURL(item.image.previewUrl);
}

function forgetPending() {
  for (const items of sessionPending.values()) releaseImages(items);
  sessionPending.clear();
}

function claimSession(userId: string | null | undefined) {
  if (sessionOwner !== undefined && sessionOwner !== (userId ?? null)) {
    sessionDrafts.clear();
    forgetPending();
  }
  sessionOwner = userId ?? null;
}

/** Test helper: forget every kept draft and bubble. */
export function resetSupportChatSession() {
  sessionDrafts.clear();
  forgetPending();
  sessionOwner = undefined;
}

function byTime(left: SupportChatMessage, right: SupportChatMessage): number {
  return Date.parse(left.createdAt) - Date.parse(right.createdAt) || left.id.localeCompare(right.id);
}

/** The later state of one draft: a higher version, or the end of a draft that still reads as waiting (it expired). */
function newerDraft(known: AssistedDraftSummary | undefined, next: AssistedDraftSummary): AssistedDraftSummary {
  if (!known || next.version > known.version) return next;
  if (next.version === known.version && (known.status === 'PENDING' || next.status !== 'PENDING')) return next;
  return known;
}

/**
 * One support case thread (B7). Separate from the booking chat store: no conversation, edit, delete or call.
 * Messages are merged by id; a pending bubble is replaced by the server's message carrying its clientMessageId,
 * whether the POST answer or the socket event comes first.
 */
export function useSupportChatThread(options: SupportChatThreadOptions) {
  const state = ref<SupportChatChannelState | null>(options.initialState?.value ?? null);
  const byId = ref(new Map<string, SupportChatMessage>());
  /** The latest known state of each booking draft of this thread, whichever message or event brought it. */
  const draftsById = ref(new Map<string, AssistedDraftSummary>());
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
  /** Why the picked file was not sent (wrong type, too large); cleared by the next pick. */
  const imageError = ref('');
  /** Photos this tab just sent, by message id: shown from the local copy instead of being downloaded again. */
  const localImages = ref(new Map<string, string>());
  const rateLimitedUntil = ref(0);
  const now = ref(Date.now());
  let generation = 0;
  let scopeEpoch = 0;
  let rateTimer: ReturnType<typeof setTimeout> | null = null;

  const foreground = ref(typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const onVisibility = () => { foreground.value = document.visibilityState !== 'hidden'; };
  onMounted(() => document.addEventListener('visibilitychange', onVisibility));
  onScopeDispose(() => document.removeEventListener('visibilitychange', onVisibility));
  const active = computed(() => (options.active?.value ?? true) && foreground.value);
  // A party has one thread per case; deriving it from the state read would reset the view each time it is read.
  const channel = computed<SupportChatChannel | null>(() => options.side === 'party' ? null : options.channel?.value ?? state.value?.channel ?? null);
  const messages = computed(() => [...byId.value.values()].sort(byTime).map((message) => (
    message.assistedDraft ? { ...message, assistedDraft: draftsById.value.get(message.assistedDraft.id) ?? message.assistedDraft } : message)));
  const closed = computed(() => options.closed?.value === true);
  const canSend = computed(() => !!state.value?.canSend && !lostAccess.value && !closed.value);
  const readOnlyReason = computed(() => closed.value ? 'case_closed' as const : state.value?.readOnlyReason ?? null);
  const rateLimited = computed(() => rateLimitedUntil.value > now.value);
  const draftLength = computed(() => draft.value.trim().length);
  const draftTooLong = computed(() => draftLength.value > SUPPORT_CHAT_MAX_LENGTH);

  function key(): string {
    return `${options.caseId.value ?? ''}:${channel.value ?? ''}`;
  }

  /** C03: where this thread's draft and unsent bubbles are kept. */
  function draftKey(): string {
    return `${options.userId.value ?? ''}|${key()}`;
  }

  function stash(at: string) {
    // No case shown (key "user|:"): nothing to keep.
    if (at.includes('|:')) return;
    if (draft.value) sessionDrafts.set(at, draft.value);
    else sessionDrafts.delete(at);
    if (pending.value.length) sessionPending.set(at, pending.value);
    else sessionPending.delete(at);
  }

  function restore(at: string) {
    draft.value = sessionDrafts.get(at) ?? '';
    pending.value = sessionPending.get(at) ?? [];
  }

  function releaseLocalImages() {
    for (const url of localImages.value.values()) URL.revokeObjectURL(url);
    localImages.value = new Map();
  }

  function resetView() {
    state.value = null;
    imageError.value = '';
    releaseLocalImages();
    loading.value = false;
    loadingOlder.value = false;
    byId.value = new Map();
    draftsById.value = new Map();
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

  function mergeDrafts(list: AssistedDraftSummary[]) {
    if (!list.length) return;
    const next = new Map(draftsById.value);
    for (const item of list) next.set(item.id, newerDraft(next.get(item.id), item));
    draftsById.value = next;
  }

  function merge(list: SupportChatMessage[]) {
    const next = new Map(byId.value);
    mergeDrafts(list.flatMap((message) => message.assistedDraft ?? []));
    for (const raw of list) {
      const message = own(raw);
      next.set(message.id, message);
      if (message.clientMessageId) {
        const sentItem = pending.value.find((item) => item.clientMessageId === message.clientMessageId);
        if (sentItem?.image) {
          if (message.attachment) localImages.value = new Map(localImages.value).set(message.id, sentItem.image.previewUrl);
          else releaseImages([sentItem]);
        }
        pending.value = pending.value.filter((item) => item.clientMessageId !== message.clientMessageId);
      }
    }
    byId.value = next;
  }

  async function readState(): Promise<SupportChatChannelState | null> {
    const id = options.caseId.value;
    if (!id) return null;
    if (options.side === 'party') return supportChatApi.mineChannel(id);
    const requestedChannel = channel.value;
    const all = await supportChatApi.channels(id);
    return all.find((item) => item.channel === requestedChannel) ?? null;
  }

  async function readPage(before: string | null): Promise<SupportChatPage> {
    const id = options.caseId.value!;
    if (options.side === 'party') return supportChatApi.mineMessages(id, { before });
    return supportChatApi.messages(id, channel.value!, { before });
  }

  function dropAccess() {
    resetView();
    lostAccess.value = true;
    // Access is gone: this thread's draft and unsent bubbles go too.
    draft.value = '';
    releaseImages(pending.value);
    pending.value = [];
    sessionDrafts.delete(draftKey());
    sessionPending.delete(draftKey());
  }

  function onLoadFailure(failure: unknown) {
    const kind = supportChatFailure(failure);
    if (kind === 'not_found') { dropAccess(); notFound.value = true; return; }
    if (kind === 'forbidden' || kind === 'unauthorized') { dropAccess(); return; }
    if (state.value) state.value = { ...state.value, canSend: false };
    loadError.value = 'Không tải được tin nhắn.';
  }

  /** Reads the thread state and its newest page; keeps pending bubbles and the draft. */
  let loadFlight: { epoch: number; dirty: boolean; withState: boolean; promise: Promise<void> } | null = null;
  async function load(withState = true): Promise<void> {
    if (!active.value || !options.caseId.value) return;
    if (loadFlight?.epoch === scopeEpoch) {
      loadFlight.dirty = true;
      loadFlight.withState ||= withState;
      return loadFlight.promise;
    }
    const flight = { epoch: scopeEpoch, dirty: false, withState, promise: Promise.resolve() };
    loadFlight = flight;
    flight.promise = (async () => {
      do {
        flight.dirty = false;
        await readLatest(flight.withState);
      } while (flight.dirty && flight.epoch === scopeEpoch && active.value);
    })().finally(() => { if (loadFlight === flight) loadFlight = null; });
    return flight.promise;
  }

  async function readLatest(withState: boolean) {
    const id = options.caseId.value;
    if (!id || !active.value || (options.side === 'staff' && !channel.value)) return;
    const run = ++generation;
    const owner = key();
    loading.value = true;
    loadError.value = '';
    try {
      const [nextState, page] = await Promise.all([withState ? readState() : Promise.resolve(state.value), readPage(null)]);
      if (run !== generation || owner !== key()) return;
      if (!nextState) { dropAccess(); notFound.value = true; return; }
      state.value = nextState;
      lostAccess.value = false;
      merge(page.data);
      if (!nextBefore.value || byId.value.size <= page.data.length) nextBefore.value = page.nextBefore;
      notFound.value = false;
      await nextTick();
      if (run === generation && owner === key()) void markRead();
    } catch (failure) {
      if (run === generation && owner === key()) onLoadFailure(failure);
    } finally {
      if (run === generation) loading.value = false;
    }
  }

  /** C01: the thread state only (unread count), for a collapsed thread. Nothing is marked read. */
  let peekRun = 0;
  async function peek() {
    if (active.value || !options.peekWhenInactive || !options.caseId.value) return;
    const run = ++peekRun;
    const owner = key();
    try {
      const next = await readState();
      if (run !== peekRun || owner !== key() || active.value) return;
      if (next) state.value = next;
    } catch (failure) {
      if (run === peekRun && owner === key() && !active.value) onLoadFailure(failure);
    }
  }
  let peekTimer: ReturnType<typeof setTimeout> | null = null;
  function schedulePeek() {
    if (peekTimer) clearTimeout(peekTimer);
    peekTimer = setTimeout(() => { peekTimer = null; void peek(); }, 300);
  }

  async function loadOlder() {
    if (!active.value || !nextBefore.value || loadingOlder.value || !options.caseId.value) return;
    const epoch = scopeEpoch;
    const owner = key();
    loadingOlder.value = true;
    try {
      const page = await readPage(nextBefore.value);
      if (epoch !== scopeEpoch || owner !== key()) return;
      merge(page.data);
      nextBefore.value = page.nextBefore;
    } catch (failure) {
      if (epoch === scopeEpoch && owner === key()) onLoadFailure(failure);
    } finally {
      if (epoch === scopeEpoch) loadingOlder.value = false;
    }
  }

  /**
   * V4b: set by the view. False while the person reads older messages or the newest one rendered is not in view;
   * nothing is marked read then. The view calls markRead again once the newest message is in view.
   */
  const viewAtLatest = ref(true);
  let readPending = false;
  async function markRead() {
    const id = options.caseId.value;
    if (!id || !active.value || !viewAtLatest.value || readPending || !state.value?.unreadCount) return;
    const epoch = scopeEpoch;
    const owner = key();
    const watermark = messages.value.at(-1)?.id;
    // F06: no message on screen yet (timeline not ready): nothing is marked read and the badge stays.
    if (!watermark) return;
    readPending = true;
    try {
      // V5: read only up to the newest message on screen; one that arrives meanwhile stays unread.
      if (options.side === 'party') await supportChatApi.mineMarkRead(id, watermark);
      else await supportChatApi.markRead(id, channel.value!, watermark);
      if (epoch === scopeEpoch && owner === key() && active.value && state.value
        && watermark === messages.value.at(-1)?.id) state.value = { ...state.value, unreadCount: 0 };
    } catch {
      // Unread counts are advisory; the next read tries again.
    } finally {
      if (epoch === scopeEpoch) {
        readPending = false;
        if (owner === key() && active.value && watermark !== messages.value.at(-1)?.id) void markRead();
      }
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
    const epoch = scopeEpoch;
    const user = options.userId.value;
    const at = draftKey();
    item.state = 'sending';
    item.error = '';
    pending.value = [...pending.value];
    try {
      const result = item.image ? await uploadImage(id, item, item.image) : options.side === 'party'
        ? await supportChatApi.mineSend(id, item.content, item.clientMessageId)
        : await supportChatApi.send(id, channel.value!, item.content, item.clientMessageId);
      if (epoch !== scopeEpoch || owner !== key()) {
        // Never let a previous account's response alter the current account's pending messages.
        if (sessionOwner !== (user ?? null)) return;
        releaseImages([item]);
        const kept = (sessionPending.get(at) ?? []).filter((entry) => entry.clientMessageId !== item.clientMessageId);
        if (kept.length) sessionPending.set(at, kept);
        else sessionPending.delete(at);
        return;
      }
      merge([{ ...result.message, mine: true, clientMessageId: result.message.clientMessageId ?? item.clientMessageId }]);
      pending.value = pending.value.filter((entry) => entry.clientMessageId !== item.clientMessageId);
    } catch (failure) {
      if (epoch !== scopeEpoch || owner !== key()) {
        // The bubble stays in its own thread as failed; the person retries it there. Never sent again by itself.
        item.state = 'failed';
        item.error = 'Chưa gửi được. Bấm Gửi lại.';
        return;
      }
      const kind = supportChatFailure(failure);
      if (kind === 'network') {
        // The POST may have committed. Reconcile before offering an explicit same-id retry.
        await load(true);
        if (epoch !== scopeEpoch || owner !== key() || !pending.value.some(entry => entry.clientMessageId === item.clientMessageId)) return;
      }
      item.state = 'failed';
      const status = getHttpStatus(failure);
      if (item.image && (kind === 'invalid' || status === 413 || status === 415)) {
        item.final = true;
        item.error = SUPPORT_CHAT_IMAGE_REFUSED;
      } else if (item.image && kind === 'not_found') {
        // The thread itself is read again: that read decides whether the conversation is gone.
        item.error = 'Chưa gửi được ảnh. Bấm Gửi lại.';
        void load(true);
      } else if (item.image && kind === 'network') {
        item.error = 'Mạng yếu hoặc máy chủ đang bận nên chưa gửi được ảnh. Bấm Gửi lại.';
      } else if (kind === 'rate_limited') {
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
        dropAccess();
        return;
      } else if (kind === 'invalid') {
        item.error = `Tin nhắn cần 1–${SUPPORT_CHAT_MAX_LENGTH} ký tự.`;
      } else {
        item.error = 'Chưa gửi được.';
      }
      pending.value = [...pending.value];
    }
  }

  /** Sent again by itself on a dropped connection, always with the same id, so a photo is never stored twice. */
  function uploadImage(id: string, item: PendingSupportMessage, image: NonNullable<PendingSupportMessage['image']>) {
    const at = channel.value;
    image.progress = 0;
    return uploadWithRetry(({ onProgress, signal }) => {
      const photo = { file: image.file, clientMessageId: item.clientMessageId, onProgress, signal };
      return options.side === 'party' ? supportChatApi.mineSendImage(id, photo) : supportChatApi.sendImage(id, at!, photo);
    }, {
      onProgress: (fraction) => {
        // Progress only moves forward across attempts; 99% until the server has stored it.
        const shown = Math.max(image.progress, Math.min(fraction, 0.99));
        if (shown === image.progress) return;
        image.progress = shown;
        pending.value = [...pending.value];
      },
    });
  }

  /** SM-04: one picked photo is one message, sent at once; the text being written stays. */
  async function sendImage(file: File) {
    imageError.value = '';
    if (!canSend.value || rateLimited.value) return;
    const problem = supportChatImageProblem(file);
    if (problem) {
      imageError.value = problem;
      return;
    }
    const item: PendingSupportMessage = {
      clientMessageId: newClientMessageId(), content: '', state: 'sending', error: '', needsNewId: false,
      image: { file, previewUrl: URL.createObjectURL(file), progress: 0 },
    };
    pending.value = [...pending.value, item];
    await deliver(item);
  }

  /** The bytes of one photo of this thread. */
  function readImage(messageId: string): Promise<Blob> {
    const id = options.caseId.value ?? '';
    return options.side === 'party' ? supportChatApi.mineImage(id, messageId) : supportChatApi.image(id, channel.value!, messageId);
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
    if (!item || item.final || item.state === 'sending' || rateLimited.value || !canSend.value) return;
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
    releaseImages(pending.value.filter((entry) => entry.clientMessageId === clientMessageId));
    pending.value = pending.value.filter((entry) => entry.clientMessageId !== clientMessageId);
  }

  function onSocketMessage(event: SupportChatMessageEvent) {
    if (lostAccess.value || notFound.value || event.caseId !== options.caseId.value) return;
    if (!active.value) {
      // C01: a collapsed thread refreshes its unread count from the server, without the message itself.
      if (options.peekWhenInactive) schedulePeek();
      return;
    }
    if (options.side === 'staff' && event.channel !== channel.value) return;
    let message: SupportChatMessage;
    try {
      message = normalizeSupportChatMessage(event.message);
    } catch {
      return;
    }
    if (message.caseId !== options.caseId.value) return;
    const duplicate = byId.value.has(message.id);
    merge([message]);
    if (!duplicate && !own(message).mine) {
      if (state.value) state.value = { ...state.value, unreadCount: state.value.unreadCount + 1, lastMessage: { id: message.id, senderRole: message.senderRole, preview: message.content.slice(0, 120), createdAt: message.createdAt } };
      const epoch = scopeEpoch;
      void nextTick(() => { if (epoch === scopeEpoch) void markRead(); });
    }
  }

  function onSocketRead(event: SupportChatReadEvent) {
    if (!state.value || event.caseId !== options.caseId.value) return;
    if (options.side === 'staff' && event.channel !== channel.value) return;
    const counterpartSide = options.side === 'staff' ? 'party' : 'manager';
    if (event.side === counterpartSide) {
      const readId = typeof event.lastReadMessageId === 'string' && event.lastReadMessageId.trim() ? event.lastReadMessageId : null;
      state.value = { ...state.value, counterpartLastReadAt: event.lastReadAt, counterpartLastReadMessageId: readId };
    }
  }

  /** A draft was revised, withdrawn, confirmed or declined: every card of it shows the new state at once. */
  function onSocketDraft(event: SupportChatDraftEvent) {
    if (!active.value || lostAccess.value || notFound.value || event.caseId !== options.caseId.value) return;
    if (options.side === 'staff' && event.channel !== channel.value) return;
    const next = readAssistedDraftSummary(event.draft);
    if (next && next.caseId === options.caseId.value) mergeDrafts([next]);
  }

  const unsubscribe = chatSocketService.subscribe({
    onSupportChatMessage: onSocketMessage,
    onSupportChatRead: onSocketRead,
    onSupportChatDraft: onSocketDraft,
    // Anything said while the socket was down is read again; pending bubbles and the draft stay.
    onReady: () => {
      if (options.reloadOnReady === false) return;
      if (active.value) void load(true);
      else void peek();
    },
  });
  claimSession(options.userId.value);
  let currentDraftKey = draftKey();
  restore(currentDraftKey);
  onScopeDispose(() => {
    stash(currentDraftKey);
    releaseLocalImages();
    unsubscribe();
    if (rateTimer) clearTimeout(rateTimer);
    if (peekTimer) clearTimeout(peekTimer);
    scopeEpoch += 1;
    generation += 1;
    peekRun += 1;
  });

  watch([() => options.caseId.value, channel, () => options.userId.value, () => options.sessionKey?.value], (_next, previous) => {
    scopeEpoch += 1;
    readPending = false;
    viewAtLatest.value = true;
    generation += 1;
    peekRun += 1;
    rateLimitedUntil.value = 0;
    if (rateTimer) clearTimeout(rateTimer);
    const userChanged = previous && (previous[2] !== options.userId.value || previous[3] !== options.sessionKey?.value);
    if (userChanged) {
      sessionDrafts.clear();
      forgetPending();
      claimSession(options.userId.value);
      draft.value = '';
      releaseImages(pending.value);
      pending.value = [];
    } else {
      stash(currentDraftKey);
    }
    currentDraftKey = draftKey();
    resetView();
    state.value = options.initialState?.value ?? null;
    restore(currentDraftKey);
    if (active.value) void load(true);
    else void peek();
  });
  watch(active, (on) => {
    generation += 1;
    peekRun += 1;
    loading.value = false;
    if (on) void load(true); else void peek();
  }, { immediate: true });

  return {
    state, messages, pending, nextBefore, loading, loadingOlder, loadError, notFound, lostAccess, viewAtLatest,
    draft, draftLength, draftTooLong, canSend, rateLimited, readOnlyReason, imageError, localImages,
    load, loadOlder, send, sendImage, readImage, retry, discard, markRead, setDraft, peek,
  };
}

export type SupportChatThread = ReturnType<typeof useSupportChatThread>;
