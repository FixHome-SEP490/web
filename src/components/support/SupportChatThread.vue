<script setup lang="ts">
// B7: one support case thread, for the manager (one tab per party) or for the customer or technician (their own
// thread with "FixHome"). Text only. The booking chat (ChatThread) is a different feature and is not reused.
import { computed, nextTick, ref, useId, watch } from 'vue';
import { RotateCw } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import { SUPPORT_CHAT_MAX_LENGTH, type SupportChatMessage, type SupportChatReadOnlyReason } from '../../api/support-chat.api';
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
}>();

const emit = defineEmits<{ (e: 'claim'): void }>();

const composerId = `support-chat-composer-${useId()}`;
const counterId = `support-chat-count-${useId()}`;
const list = ref<HTMLElement | null>(null);

const t = computed(() => props.thread);
// C04: the composable folds in a case the parent already saw closed.
const readOnlyReason = computed<SupportChatReadOnlyReason | null>(() => t.value.readOnlyReason.value);
const readOnlyText = computed(() => {
  switch (readOnlyReason.value) {
    case 'case_closed': return 'Yêu cầu đã đóng, chỉ xem lại tin nhắn.';
    case 'unclaimed': return 'Nhận phụ trách để nhắn khách hàng và kỹ thuật viên.';
    case 'not_your_case': return 'Chỉ người phụ trách hồ sơ được nhắn.';
    case 'admin_read_only': return 'Quản trị viên chỉ xem cuộc trò chuyện.';
    case 'technician_replaced': return 'Công việc đã chuyển sang kỹ thuật viên khác, chỉ xem lại tin nhắn.';
    case 'other': return 'Cuộc trò chuyện chỉ còn xem.';
    default: return '';
  }
});
const emptyText = computed(() => props.side === 'party'
  ? 'Bạn có thể nhắn FixHome về yêu cầu này.'
  : `Chưa có tin nhắn với ${(props.counterpartLabel ?? 'bên kia').toLocaleLowerCase('vi')}.`);

function senderLabel(message: SupportChatMessage): string {
  if (message.mine) return 'Bạn';
  if (props.side === 'party') return 'FixHome';
  if (message.senderRole === 'manager') return message.senderName ?? 'Quản lý khác';
  return props.counterpartLabel ?? (message.senderRole === 'technician' ? 'Kỹ thuật viên' : 'Khách hàng');
}

/** "Đã xem" under my last message once the other side has read past it. */
const seenId = computed(() => {
  const readAt = t.value.state.value?.counterpartLastReadAt;
  if (!readAt) return null;
  const mine = t.value.messages.value.filter((message) => message.mine);
  const last = mine[mine.length - 1];
  return last && Date.parse(last.createdAt) <= Date.parse(readAt) ? last.id : null;
});

const showList = computed(() => t.value.messages.value.length > 0 || t.value.pending.value.length > 0);

async function scrollToEnd() {
  await nextTick();
  if (list.value) list.value.scrollTop = list.value.scrollHeight;
}
watch(() => t.value.messages.value.length + t.value.pending.value.length, () => void scrollToEnd());

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    void t.value.send();
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-col gap-3 text-sm" data-testid="support-chat-thread">
    <div class="flex items-center justify-end">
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

      <div v-else ref="list" class="max-h-96 space-y-2 overflow-y-auto pr-1" role="log" aria-live="polite" aria-relevant="additions">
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
          <p class="mt-0.5 max-w-[85%] whitespace-pre-line rounded-xl px-3 py-2 [overflow-wrap:anywhere]"
            :class="message.mine ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-900'">{{ message.content }}</p>
          <span v-if="message.id === seenId" class="mt-0.5 text-xs text-ink-500">Đã xem</span>
        </div>
        <div v-for="item in thread.pending.value" :key="item.clientMessageId" class="flex flex-col items-end" data-testid="support-chat-pending">
          <p class="max-w-[85%] whitespace-pre-line rounded-xl bg-brand-600 px-3 py-2 text-white [overflow-wrap:anywhere]"
            :class="item.state === 'sending' ? 'opacity-60' : ''">{{ item.content }}</p>
          <span v-if="item.state === 'sending'" class="mt-0.5 text-xs text-ink-500">Đang gửi…</span>
          <span v-else class="mt-0.5 flex flex-wrap items-center justify-end gap-x-2 text-xs text-danger-700" role="alert">
            {{ item.error || 'Chưa gửi được.' }}
            <button type="button" class="min-h-11 cursor-pointer font-medium text-brand-700 hover:underline disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="thread.rateLimited.value || !thread.canSend.value" data-testid="support-chat-retry" @click="thread.retry(item.clientMessageId)">Gửi lại</button>
            <button type="button" class="min-h-11 cursor-pointer font-medium text-ink-600 hover:underline" @click="thread.discard(item.clientMessageId)">Bỏ</button>
          </span>
        </div>
      </div>

      <form v-if="thread.canSend.value" class="space-y-1.5" @submit.prevent="thread.send()">
        <label :for="composerId" class="sr-only">{{ placeholder }}</label>
        <textarea
          :id="composerId"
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
        <div class="flex items-center justify-between gap-3">
          <span :id="counterId" class="font-num text-xs" :class="thread.draftTooLong.value ? 'text-danger-700' : 'text-ink-500'">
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
          Nhận ca
        </FhButton>
      </div>
    </template>
  </div>
</template>
