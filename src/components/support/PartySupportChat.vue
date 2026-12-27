<script setup lang="ts">
// B7, customer or technician side: "Nhắn hỗ trợ" under one case of "Hỗ trợ đơn này". Collapsed until opened, so a
// list of cases does not read every thread. Messages from the manager read "FixHome". A case without a thread
// for this party (404) shows nothing.
import { computed, ref, useId, useTemplateRef } from 'vue';
import { ChevronDown, MessageSquare } from 'lucide-vue-next';
import SupportChatThread from './SupportChatThread.vue';
import AssistedDraftCard from './AssistedDraftCard.vue';
import { useSupportChatThread } from '../../composables/useSupportChat';
import { useAuthStore } from '../../stores/auth';

const props = defineProps<{
  caseId: string;
  caseOpen: boolean;
  /** V3 A03 (S09): shown instead of nothing when the server has no thread for this party on this case. */
  unavailableText?: string;
}>();

const auth = useAuthStore();
const expanded = ref(false);
const focusComposer = ref(0);
const regionId = `party-support-chat-${useId()}`;

function toggleExpanded() {
  expanded.value = !expanded.value;
  if (expanded.value) {
    focusComposer.value += 1;
  }
}

const thread = useSupportChatThread({
  caseId: computed(() => props.caseId),
  side: 'party',
  userId: computed(() => auth.user?.id),
  sessionKey: computed(() => [auth.user?.id, auth.userRole, [...(auth.permissions ?? [])].sort().join(',')].join('|')),
  active: expanded,
  // C04: the case card already shows it closed; writing stops at once.
  closed: computed(() => !props.caseOpen),
  // C01: the unread badge is read while collapsed, without marking anything read.
  peekWhenInactive: true,
});

// D2: a booking draft in the customer's thread is reviewed right here, like in "Hỗ trợ FixHome".
const draftCard = useTemplateRef<InstanceType<typeof AssistedDraftCard>>('draft-card');
const showsDraft = computed(() => auth.userRole === 'CUSTOMER' && thread.messages.value.some((message) => !!message.assistedDraft));

const unread = computed(() => thread.state.value?.unreadCount ?? 0);
</script>

<template>
  <p v-if="thread.notFound.value && unavailableText" class="border-t border-ink-100 pt-2 text-xs text-ink-600" data-testid="party-support-chat-unavailable">
    {{ unavailableText }}
  </p>
  <div v-else-if="!thread.notFound.value" class="border-t border-ink-100 pt-2" data-testid="party-support-chat">
    <button
      type="button"
      class="inline-flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 text-sm font-semibold text-brand-700 hover:text-brand-800 focus-visible:ring-2 focus-visible:ring-brand-500"
      :aria-expanded="expanded"
      :aria-controls="regionId"
      data-testid="party-support-chat-toggle"
      @click="toggleExpanded"
    >
      <span class="inline-flex items-center gap-1.5">
        <MessageSquare :size="16" aria-hidden="true" />
        {{ caseOpen ? 'Nhắn hỗ trợ' : 'Xem tin nhắn hỗ trợ' }}
        <span v-if="unread > 0 && !expanded" class="rounded-full bg-brand-600 px-1.5 font-num text-xs text-white">
          {{ unread }}<span class="sr-only"> tin chưa đọc</span>
        </span>
      </span>
      <ChevronDown :size="16" aria-hidden="true" class="transition-transform motion-reduce:transition-none" :class="expanded ? 'rotate-180' : ''" />
    </button>
    <div v-if="expanded" :id="regionId" class="pt-1">
      <AssistedDraftCard v-if="showsDraft" ref="draft-card" compact :case-id="caseId" @changed="thread.load(false)" />
      <SupportChatThread :thread="thread" side="party" placeholder="Nhắn cho FixHome…" :focus-request="focusComposer"
        :draft-actions="showsDraft && caseOpen"
        @draft-book="draftCard?.openReview($event.id)" @draft-decline="draftCard?.openDecline($event.id)" />
    </div>
  </div>
</template>
