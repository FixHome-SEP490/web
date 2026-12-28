<script setup lang="ts">
// B7: one support case thread, for the manager (one tab per party) or for the customer or technician (their own
// thread with "FixHome"). Text, and one private photo per message (SM-04). The booking chat (ChatThread) is a different feature and is not reused.
import { computed, nextTick, ref, useId, watch } from 'vue';
import { ArrowDown, ImagePlus, RotateCw } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import AssistedDraftMessageCard from './AssistedDraftMessageCard.vue';
import SupportChatImage from './SupportChatImage.vue';
import type { AssistedDraftSummary } from '../../api/assisted-booking-drafts.api';
import { SUPPORT_CHAT_IMAGE_TYPES, SUPPORT_CHAT_MAX_LENGTH, type SupportChatMessage, type SupportChatReadOnlyReason } from '../../api/support-chat.api';
import type { SupportChatThread } from '../../composables/useSupportChat';
import { formatDateTimeVN } from '../../utils/formatters';

const props = defineProps<{
  thread: SupportChatThread;
  side: 'staff' | 'party';
  /** Staff: who the thread is with ("Khách hàng", "Kỹ thuật viên" or a name). */
  counterpartLabel?: string;
  placeholder: string;
  /** Staff: may claim the case from the unclaimed state. */
  canClaim?: boolean;
  claiming?: boolean;
  /** V4b inbox: fill the given height (one scrolling timeline) instead of the fixed max height used elsewhere. */
  workspace?: boolean;
  /** V4b inbox: bump to move focus to the composer once it can be used. */
  focusRequest?: number;
  /** The booking draft card: the customer may book or decline it, the manager in charge may revise or withdraw it. */
  draftActions?: boolean;
  /** Staff: may open the booking a confirmed draft created. */
  canOpenBooking?: boolean;
}>();

const emit = defineEmits<{
  (e: 'claim'): void;
  (e: 'draft-book', draft: AssistedDraftSummary): void;
  (e: 'draft-decline', draft: AssistedDraftSummary): void;
  (e: 'draft-manage', draft: AssistedDraftSummary): void;
}>();
defineSlots<{ /** Actions kept next to the composer, also while writing is not possible. */ 'composer-tools'?: () => unknown }>();

const composerId = `support-chat-composer-${useId()}`;
const counterId = `support-chat-count-${useId()}`;
const list = ref<HTMLElement | null>(null);
const composer = ref<HTMLTextAreaElement | null>(null);

const t = computed(() => props.thread);
// C04: the composable folds in a case the parent already saw closed.
const readOnlyReason = computed<SupportChatReadOnlyReason | null>(() => t.value.readOnlyReason.value);
const readOnlyText = computed(() => {
  switch (readOnlyReason.value) {
    case 'case_closed': return 'Yêu cầu đã đóng, chỉ xem lại tin nhắn.';
    case 'unclaimed': return props.workspace
      ? 'Bấm "Nhận phụ trách" ở phía trên trước, rồi bạn mới trả lời được.'
      : 'Nhận phụ trách để nhắn khách hàng và kỹ thuật viên.';
    case 'not_your_case': return 'Chỉ người phụ trách hồ sơ được nhắn.';
    case 'admin_read_only': return 'Quản trị viên chỉ xem cuộc trò chuyện.';
    case 'technician_replaced': return 'Công việc đã chuyển sang kỹ thuật viên khác, chỉ xem lại tin nhắn.';
    case 'other': return 'Cuộc trò chuyện chỉ còn xem.';
    default: return '';
  }
});
// A role reads in lower case inside the sentence; a name keeps its capitals.
const COUNTERPART_ROLES: Record<string, string> = { 'Khách hàng': 'khách hàng', 'Kỹ thuật viên': 'kỹ thuật viên' };
const emptyText = computed(() => props.side === 'party'
  ? 'Bạn có thể nhắn FixHome về yêu cầu này.'
  : `Chưa có tin nhắn với ${props.counterpartLabel ? COUNTERPART_ROLES[props.counterpartLabel] ?? props.counterpartLabel : 'bên kia'}.`);

function senderLabel(message: SupportChatMessage): string {
  if (message.mine) return 'Bạn';
  if (props.side === 'party') return 'FixHome';
  if (message.senderRole === 'manager') return message.senderName ?? 'Quản lý khác';
  return props.counterpartLabel ?? (message.senderRole === 'technician' ? 'Kỹ thuật viên' : 'Khách hàng');
}

/**
 * "Đã xem" under my last message the other side has read. F06: the server names the message the read stops at; when
 * that message is on screen, every message up to it counts as read, whatever the clocks say. Without an id (older
 * server, or a read mark outside the loaded messages) the read time is compared, as before.
 */
const seenId = computed(() => {
  const state = t.value.state.value;
  const list = t.value.messages.value;
  const readId = state?.counterpartLastReadMessageId;
  const at = readId ? list.findIndex((message) => message.id === readId) : -1;
  if (at >= 0) {
    for (let index = at; index >= 0; index -= 1) if (list[index]!.mine) return list[index]!.id;
    return null;
  }
  const readAt = state?.counterpartLastReadAt;
  if (!readAt) return null;
  const mine = list.filter((message) => message.mine);
  const last = mine[mine.length - 1];
  return last && Date.parse(last.createdAt) <= Date.parse(readAt) ? last.id : null;
});

/** A revised draft posts another message: only the newest one of each draft carries the card. */
const draftCards = computed(() => {
  const newest = new Map<string, string>();
  for (const message of t.value.messages.value) if (message.assistedDraft) newest.set(message.assistedDraft.id, message.id);
  return new Set(newest.values());
});

const showList = computed(() => t.value.messages.value.length > 0 || t.value.pending.value.length > 0);

// V4b: the timeline follows new messages only while the person is at the newest one (or just sent). Loading older
// messages keeps the message being read in place. A message that arrives while older ones are read shows
// "Có tin mới" instead of moving the view, and nothing is marked read until the newest message is in view.
const NEAR_BOTTOM_PX = 48;
const hasNewBelow = ref(false);
function nearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX;
}
function setAtLatest(value: boolean) {
  t.value.viewAtLatest.value = value;
  if (value) hasNewBelow.value = false;
}
// A photo that takes its height moves the end away without the person scrolling: only a move up leaves the newest message.
let lastTop = 0;
function toBottom(el: HTMLElement) {
  el.scrollTop = el.scrollHeight;
  lastTop = el.scrollTop;
}
function onScroll() {
  if (!list.value) return;
  const near = nearBottom(list.value);
  const movedUp = list.value.scrollTop < lastTop;
  lastTop = list.value.scrollTop;
  if (!near && !movedUp && t.value.viewAtLatest.value) return;
  setAtLatest(near);
  if (near) void t.value.markRead();
}
async function jumpToLatest() {
  await nextTick();
  if (list.value) toBottom(list.value);
  setAtLatest(true);
  void t.value.markRead();
}
watch(
  () => [t.value.messages.value.at(-1)?.id ?? '', t.value.messages.value[0]?.id ?? '', t.value.messages.value.length, t.value.pending.value.length] as const,
  async ([lastId, firstId, count, pendingCount], previous) => {
    const [prevLast, prevFirst, prevCount, prevPending] = previous ?? ['', '', 0, 0];
    const el = list.value;
    const wasNear = el ? nearBottom(el) : true;
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    const firstLoad = prevCount === 0 && prevPending === 0;
    const prepended = !firstLoad && lastId === prevLast && firstId !== prevFirst && count > prevCount;
    const appended = lastId !== prevLast && count >= prevCount;
    const sentByMe = pendingCount > prevPending || (appended && t.value.messages.value.at(-1)?.mine === true);
    if (appended && !wasNear && !sentByMe && !firstLoad) setAtLatest(false);
    await nextTick();
    const now = list.value;
    if (!now) return;
    if (prepended) {
      now.scrollTop = prevTop + (now.scrollHeight - prevHeight);
    } else if (firstLoad || sentByMe || (appended && wasNear)) {
      toBottom(now);
      setAtLatest(true);
    } else if (appended) {
      hasNewBelow.value = true;
    }
  },
);

// A failed send grows a line with "Gửi lại" under the message: keep it in view for the person at the newest message.
watch(() => t.value.pending.value.map((item) => item.state).join(), async () => {
  const follow = t.value.viewAtLatest.value;
  await nextTick();
  if (follow && list.value) toBottom(list.value);
});

let wantComposerFocus = false;
async function applyComposerFocus() {
  if (!wantComposerFocus) return;
  await nextTick();
  if (composer.value) {
    composer.value.focus();
    wantComposerFocus = false;
  }
}
watch(() => props.focusRequest, (request) => {
  if (!request) return;
  wantComposerFocus = true;
  void applyComposerFocus();
}, { immediate: true });
watch(() => t.value.canSend.value, () => void applyComposerFocus());

// SM-04: a photo goes at once as its own message; the text being written stays in the composer.
const fileInput = ref<HTMLInputElement | null>(null);
const acceptTypes = SUPPORT_CHAT_IMAGE_TYPES.join(',');
function onPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // Picking the same photo again must fire again.
  input.value = '';
  if (file) void t.value.sendImage(file);
}
const percent = (progress: number) => Math.round(Math.max(0, Math.min(1, progress)) * 100);
/** A photo takes its real height after it loads: keep the newest message in view if the person was there. */
function onImageShown() {
  if (list.value && t.value.viewAtLatest.value) toBottom(list.value);
}

function onKeydown(event: KeyboardEvent) {
  // An input method (Vietnamese Telex/VNI, CJK…) is still composing: the keystroke belongs to it, never to "Gửi".
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    void t.value.send();
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-col gap-3 text-sm" :class="workspace ? 'flex-1' : ''" data-testid="support-chat-thread">
    <div class="flex shrink-0 items-center justify-end">
      <button
        type="button"
        class="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-wait disabled:opacity-60"
        :disabled="thread.loading.value"
        data-testid="support-chat-reload"
        @click="thread.load(true)"
      >
        <RotateCw :size="14" aria-hidden="true" :class="thread.loading.value ? 'animate-spin motion-reduce:animate-none' : ''" />
        Tải lại
      </button>
    </div>

    <p v-if="thread.lostAccess.value" role="alert" class="text-ink-700" data-testid="support-chat-lost-access">
      Bạn không còn quyền xem cuộc trò chuyện này.
    </p>

    <template v-else>
      <div v-if="thread.loading.value && !showList" aria-busy="true" class="space-y-2" data-testid="support-chat-loading">
        <span class="sr-only">Đang tải tin nhắn…</span>
        <div class="h-10 w-3/5 animate-pulse rounded-xl bg-ink-100 motion-reduce:animate-none" />
        <div class="ml-auto h-10 w-1/2 animate-pulse rounded-xl bg-ink-100 motion-reduce:animate-none" />
        <div class="h-10 w-2/5 animate-pulse rounded-xl bg-ink-100 motion-reduce:animate-none" />
      </div>

      <div v-else-if="thread.loadError.value && !showList" role="alert" class="flex flex-wrap items-center gap-x-3 text-ink-700" data-testid="support-chat-error">
        {{ thread.loadError.value }}
        <button type="button" class="min-h-11 cursor-pointer font-medium text-brand-700 hover:underline" @click="thread.load(true)">Tải lại</button>
      </div>

      <p v-else-if="!showList" class="text-ink-600" data-testid="support-chat-empty">{{ emptyText }}</p>

      <div v-if="workspace && (!showList || thread.lostAccess.value)" class="flex-1" aria-hidden="true" />
      <div v-if="showList" class="relative" :class="workspace ? 'flex min-h-0 flex-1 flex-col max-lg:min-h-32' : ''">
      <div ref="list" class="space-y-2 overflow-y-auto pr-1" :class="workspace ? 'min-h-0 flex-1' : 'max-h-96'" role="log" aria-live="polite" aria-relevant="additions" data-testid="support-chat-log" @scroll.passive="onScroll">
        <div v-if="thread.nextBefore.value" class="text-center">
          <button type="button" class="min-h-11 cursor-pointer text-xs font-medium text-brand-700 hover:underline disabled:opacity-60"
            :disabled="thread.loadingOlder.value" data-testid="support-chat-older" @click="thread.loadOlder()">
            {{ thread.loadingOlder.value ? 'Đang tải…' : 'Xem tin cũ hơn' }}
          </button>
        </div>
        <p v-if="thread.loadError.value" role="alert" class="text-xs text-warning-800">{{ thread.loadError.value }}</p>
        <div v-for="message in thread.messages.value" :key="message.id" class="flex flex-col" :class="message.mine ? 'items-end' : 'items-start'" data-testid="support-chat-message">
          <span class="text-xs text-ink-600">
            {{ senderLabel(message) }} · <time class="font-num" :datetime="message.createdAt">{{ formatDateTimeVN(message.createdAt) }}</time>
          </span>
          <SupportChatImage
            v-if="message.attachment"
            class="mt-0.5"
            :message-id="message.id"
            :mime-type="message.attachment.mimeType"
            :local-url="thread.localImages.value.get(message.id) ?? null"
            :read="thread.readImage"
            @shown="onImageShown"
          />
          <p v-else class="mt-0.5 max-w-[85%] whitespace-pre-line rounded-xl px-3 py-2 [overflow-wrap:anywhere]"
            :class="message.mine ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-900'">{{ message.content }}</p>
          <AssistedDraftMessageCard
            v-if="message.assistedDraft && draftCards.has(message.id)"
            :draft="message.assistedDraft"
            :audience="side === 'staff' ? 'manager' : 'customer'"
            :actionable="draftActions"
            :can-open-booking="canOpenBooking"
            @book="emit('draft-book', message.assistedDraft)"
            @decline="emit('draft-decline', message.assistedDraft)"
            @manage="emit('draft-manage', message.assistedDraft)"
          />
          <span v-if="message.id === seenId" class="mt-0.5 text-xs text-ink-500" data-testid="support-chat-seen">Đã xem</span>
        </div>
        <div v-for="item in thread.pending.value" :key="item.clientMessageId" class="flex flex-col items-end" data-testid="support-chat-pending">
          <SupportChatImage v-if="item.image" :message-id="null" :local-url="item.image.previewUrl" :mime-type="item.image.file.type" :read="thread.readImage" @shown="onImageShown" />
          <p v-else class="max-w-[85%] whitespace-pre-line rounded-xl bg-brand-600 px-3 py-2 text-white [overflow-wrap:anywhere]"
            :class="item.state === 'sending' ? 'opacity-60' : ''">{{ item.content }}</p>
          <span v-if="item.state === 'sending' && item.image" class="mt-1 flex w-60 max-w-full items-center gap-2 text-xs text-ink-600" data-testid="support-chat-upload">
            <span class="h-1 flex-1 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-label="Đang gửi ảnh" :aria-valuenow="percent(item.image.progress)" aria-valuemin="0" aria-valuemax="100">
              <span class="block h-full bg-brand-600" :style="{ width: `${percent(item.image.progress)}%` }" />
            </span>
            <span class="shrink-0">Đang gửi <span class="font-num">{{ percent(item.image.progress) }}%</span></span>
          </span>
          <span v-else-if="item.state === 'sending'" class="mt-0.5 text-xs text-ink-500">Đang gửi…</span>
          <span v-else class="mt-0.5 flex flex-wrap items-center justify-end gap-x-2 text-xs text-danger-700" role="alert">
            {{ item.error || 'Chưa gửi được.' }}
            <button v-if="!item.final" type="button" class="min-h-11 cursor-pointer font-medium text-brand-700 hover:underline disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="thread.rateLimited.value || !thread.canSend.value" data-testid="support-chat-retry" @click="thread.retry(item.clientMessageId)">Gửi lại</button>
            <button type="button" class="min-h-11 cursor-pointer font-medium text-ink-600 hover:underline" @click="thread.discard(item.clientMessageId)">Bỏ</button>
          </span>
        </div>
      </div>
      <button
        v-if="hasNewBelow"
        type="button"
        class="absolute bottom-2 left-1/2 inline-flex min-h-11 -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full bg-brand-600 px-4 text-sm font-medium text-white shadow-(--shadow-e2) hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
        data-testid="support-chat-new-below"
        @click="jumpToLatest"
      ><ArrowDown :size="14" aria-hidden="true" />Có tin mới</button>
      </div>

      <div v-if="$slots['composer-tools']" class="shrink-0"><slot name="composer-tools" /></div>
      <form v-if="thread.canSend.value" class="shrink-0 space-y-1.5" @submit.prevent="thread.send()">
        <label :for="composerId" class="sr-only">{{ placeholder }}</label>
        <textarea
          :id="composerId"
          ref="composer"
          :value="thread.draft.value"
          rows="2"
          :maxlength="SUPPORT_CHAT_MAX_LENGTH"
          :placeholder="placeholder"
          :aria-describedby="counterId"
          class="w-full rounded-[var(--radius-sm)] border border-ink-200 bg-white px-3 py-2 text-sm text-ink-800 focus:border-brand-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          data-testid="support-chat-input"
          @input="thread.setDraft(($event.target as HTMLTextAreaElement).value)"
          @keydown="onKeydown"
        />
        <p v-if="thread.imageError.value" role="alert" class="text-xs text-danger-700" data-testid="support-chat-image-error">{{ thread.imageError.value }}</p>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <input ref="fileInput" type="file" class="hidden" :accept="acceptTypes" tabindex="-1" aria-hidden="true" data-testid="support-chat-file" @change="onPicked" />
          <button
            type="button"
            class="-ml-1 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-brand-700 hover:bg-brand-50 focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
            :disabled="thread.rateLimited.value"
            data-testid="support-chat-attach"
            @click="fileInput?.click()"
          ><ImagePlus :size="18" aria-hidden="true" />Gửi ảnh</button>
          <span :id="counterId" class="ml-auto font-num text-xs" :class="thread.draftTooLong.value ? 'text-danger-700' : 'text-ink-500'">
            {{ thread.draftLength.value }}/{{ SUPPORT_CHAT_MAX_LENGTH }}
            <template v-if="thread.rateLimited.value"> · Gửi quá nhanh, thử lại sau ít giây.</template>
          </span>
          <FhButton type="submit" size="sm" :disabled="!thread.draftLength.value || thread.draftTooLong.value || thread.rateLimited.value" data-testid="support-chat-send">
            Gửi
          </FhButton>
        </div>
      </form>
      <div v-else-if="readOnlyText" class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ink-50 px-3 py-2 text-ink-700" data-testid="support-chat-read-only">
        <span>{{ readOnlyText }}</span>
        <FhButton v-if="readOnlyReason === 'unclaimed' && canClaim" size="sm" :loading="claiming" :disabled="claiming" data-testid="support-chat-claim" @click="emit('claim')">
          Nhận phụ trách
        </FhButton>
      </div>
    </template>
  </div>
</template>
