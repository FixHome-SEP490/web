<script setup lang="ts">
// N01: one of my support cases, opened from the "Hỗ trợ FixHome" tab (GET /support/cases/mine/:id). The chat with
// FixHome is always open here (no "Nhắn hỗ trợ" toggle); a closed case keeps its history readable. Next steps of a
// case about an order (rebook, follow-up...) stay on the order's "Hỗ trợ đơn này" card, linked from here.
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { ChevronRight, Info } from 'lucide-vue-next';
import FhBackLink from '../FhBackLink.vue';
import FhButton from '../FhButton.vue';
import FhSkeleton from '../FhSkeleton.vue';
import FhStatusPill from '../FhStatusPill.vue';
import SupportChatThread from './SupportChatThread.vue';
import AssistedDraftCard from './AssistedDraftCard.vue';
import { supportCasesApi, type MySupportCase, type SupportGeneralCategory } from '../../api/support-cases.api';
import { useSupportChatThread } from '../../composables/useSupportChat';
import { useAuthStore } from '../../stores/auth';
import { formatDateTimeVN } from '../../utils/formatters';
import {
  MY_SUPPORT_RATE_LIMIT_TEXT,
  isGeneralCase,
  isHistoricalAppeal,
  isMySupportCaseOpen,
  mySupportContextLabel,
  mySupportLoadFailure,
  mySupportOrderPath,
  mySupportStatusLabel,
  mySupportStatusTone,
  shortRef,
  type MySupportLoadFailure,
} from '../../utils/my-support-case';
import type { ComplaintRole } from '../../utils/order-complaint';

const props = defineProps<{ caseId: string; role: ComplaintRole }>();
const emit = defineEmits<{
  (e: 'back'): void;
  /** A fresher read of the case, so the list row can follow it. */
  (e: 'loaded', value: MySupportCase): void;
  /** "Mở yêu cầu mới" of a closed general case: the form with the same topic. */
  (e: 'compose', category: SupportGeneralCategory | null): void;
}>();

const auth = useAuthStore();
const item = ref<MySupportCase | null>(null);
const loading = ref(false);
const failure = ref<MySupportLoadFailure | null>(null);
const heading = useTemplateRef<HTMLElement>('heading');
let generation = 0;

async function load(options: { focus?: boolean } = {}) {
  const run = ++generation;
  const id = props.caseId;
  loading.value = true;
  failure.value = null;
  try {
    const found = await supportCasesApi.getMine(id);
    if (run !== generation) return;
    if (found.id !== id) throw new Error('mismatched case');
    item.value = found;
    emit('loaded', found);
    if (options.focus) {
      await nextTick();
      heading.value?.focus();
    }
  } catch (error) {
    if (run !== generation) return;
    item.value = null;
    failure.value = mySupportLoadFailure(error);
  } finally {
    if (run === generation) loading.value = false;
  }
}

watch(() => props.caseId, () => {
  item.value = null;
  void load({ focus: true });
}, { immediate: true });

const caseOpen = computed(() => !!item.value && isMySupportCaseOpen(item.value));
const orderPath = computed(() => item.value ? mySupportOrderPath(item.value, props.role) : null);

const thread = useSupportChatThread({
  caseId: computed(() => item.value?.id ?? null),
  side: 'party',
  userId: computed(() => auth.user?.id),
  sessionKey: computed(() => [auth.user?.id, auth.userRole, [...(auth.permissions ?? [])].sort().join(',')].join('|')),
  // Read only once the case itself is on screen; marking read waits for the newest message to be in view.
  active: computed(() => !!item.value),
  closed: computed(() => !caseOpen.value),
});

// SUPPORT_CHAT_READ_ONLY while the case still reads open here: it was just closed. Read the case again (4.4).
watch(() => thread.state.value?.readOnlyReason, (reason) => {
  if (reason === 'case_closed' && caseOpen.value && !loading.value) void load();
});

// D2: the draft's own card in the chat opens the review; without one on screen (older server, older messages) the
// card above the chat shows it whole.
const draftCard = useTemplateRef<InstanceType<typeof AssistedDraftCard>>('draft-card');
const chatShowsDraft = computed(() => thread.messages.value.some((message) => !!message.assistedDraft)
  // The first read of the chat decides: nothing flashes above it meanwhile.
  || (thread.loading.value && thread.messages.value.length === 0));

const failureText = computed(() => {
  switch (failure.value) {
    case 'not_found': return 'Không tìm thấy yêu cầu này, hoặc bạn không có quyền xem.';
    case 'forbidden': return 'Bạn không có quyền xem nội dung này.';
    case 'rate_limited': return MY_SUPPORT_RATE_LIMIT_TEXT;
    case 'other': return 'Chưa tải được yêu cầu.';
    default: return '';
  }
});
</script>

<template>
  <section class="flex h-full min-h-0 flex-col" aria-labelledby="my-support-case-heading" data-testid="my-support-detail">
    <div class="shrink-0 px-4 pt-3 lg:hidden">
      <FhBackLink label="Danh sách" @click="emit('back')" />
    </div>

    <div v-if="loading && !item" class="space-y-3 p-4" aria-busy="true" data-testid="my-support-detail-loading">
      <span class="sr-only">Đang tải yêu cầu…</span>
      <FhSkeleton width="60%" height="18px" />
      <FhSkeleton width="40%" height="14px" />
      <FhSkeleton width="100%" height="120px" />
    </div>

    <div v-else-if="failure" role="alert" class="flex flex-col items-center gap-3 p-8 text-center" data-testid="my-support-detail-error">
      <h2 id="my-support-case-heading" ref="heading" tabindex="-1" class="text-sm font-semibold text-ink-900 focus:outline-none">{{ failureText }}</h2>
      <div class="flex flex-wrap justify-center gap-2">
        <FhButton v-if="failure === 'other' || failure === 'rate_limited'" size="sm" variant="secondary" data-testid="my-support-detail-retry" @click="load()">Thử lại</FhButton>
        <FhButton size="sm" variant="ghost" @click="emit('back')">Về danh sách</FhButton>
      </div>
    </div>

    <template v-else-if="item">
      <header class="shrink-0 space-y-1.5 border-b border-ink-200/80 px-4 py-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <h2 id="my-support-case-heading" ref="heading" tabindex="-1" class="min-w-0 text-sm font-bold text-ink-900 [overflow-wrap:anywhere] focus:outline-none sm:text-base">
            {{ mySupportContextLabel(item, role) }}
          </h2>
          <FhStatusPill :status="mySupportStatusTone(item.status)" :label="mySupportStatusLabel(item)" />
        </div>
        <p class="text-xs text-ink-600">
          <span class="font-num font-semibold text-ink-800">{{ shortRef(item.id) }}</span>
          · Gửi <time class="font-num" :datetime="item.createdAt">{{ formatDateTimeVN(item.createdAt) }}</time>
          · Cập nhật <time class="font-num" :datetime="item.updatedAt">{{ formatDateTimeVN(item.updatedAt) }}</time>
        </p>
        <p v-if="item.parentCaseId" class="text-xs text-ink-600" data-testid="my-support-parent">
          Tiếp nối yêu cầu <span class="font-num font-semibold">{{ shortRef(item.parentCaseId) }}</span>
        </p>
        <div class="flex flex-wrap gap-x-5">
        <RouterLink
          v-if="orderPath"
          :to="orderPath"
          class="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
          data-testid="my-support-order-link"
        >
          Xem tại đơn hàng<ChevronRight :size="14" aria-hidden="true" />
        </RouterLink>
        <details class="group text-sm open:w-full" data-testid="my-support-request">
          <summary class="flex min-h-11 cursor-pointer items-center font-medium text-ink-800 focus-visible:ring-2 focus-visible:ring-brand-500">Nội dung yêu cầu</summary>
          <div class="space-y-1 pb-1 text-ink-700">
            <p class="whitespace-pre-line [overflow-wrap:anywhere]">{{ item.reason }}</p>
            <p v-if="item.description" class="whitespace-pre-line [overflow-wrap:anywhere]">{{ item.description }}</p>
            <p v-if="item.evidenceRefs?.length" class="text-xs text-ink-600">Có {{ item.evidenceRefs.length }} ảnh đính kèm.</p>
          </div>
        </details>
        </div>
      </header>

      <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
        <!-- D2: a booking FixHome prepared on this case for the customer to confirm or decline. -->
        <AssistedDraftCard v-if="role === 'customer'" ref="draft-card" :case-id="item.id" :compact="chatShowsDraft" @changed="thread.load(false)" />
        <p v-if="thread.notFound.value" class="text-sm text-ink-600" data-testid="my-support-chat-unavailable">
          Yêu cầu này chưa có trao đổi với FixHome.
        </p>
        <SupportChatThread v-else :thread="thread" side="party" placeholder="Nhập tin nhắn cho FixHome" workspace
          :draft-actions="role === 'customer' && caseOpen"
          @draft-book="draftCard?.openReview($event.id)" @draft-decline="draftCard?.openDecline($event.id)" />

        <div v-if="!caseOpen && item.resolutionReason" class="shrink-0 rounded-[var(--radius-sm)] bg-ink-50 p-3 text-sm text-ink-800" data-testid="my-support-resolution">
          <span class="font-semibold">Kết quả xử lý:</span> {{ item.resolutionReason }}
        </div>
        <div v-if="!caseOpen" class="flex shrink-0 gap-2 rounded-[var(--radius-sm)] border border-ink-200 p-3 text-sm text-ink-700" data-testid="my-support-closed">
          <Info :size="16" class="mt-0.5 shrink-0 text-ink-500" aria-hidden="true" />
          <!-- E2: an appeal has no follow-up and no "new request" of its own. -->
          <p v-if="isHistoricalAppeal(item)">Yêu cầu này đã đóng.</p>
          <div v-else-if="isGeneralCase(item)" class="space-y-2">
            <p>Yêu cầu này đã đóng nên không gửi thêm tin được. Nếu vẫn cần hỗ trợ, hãy mở yêu cầu mới.</p>
            <FhButton size="sm" variant="secondary" data-testid="my-support-compose-again" @click="emit('compose', item.category ?? null)">Mở yêu cầu mới</FhButton>
          </div>
          <p v-else>
            Yêu cầu này đã đóng nên không gửi thêm tin được.
            <template v-if="orderPath && item.canFollowUp"> Nếu vẫn cần hỗ trợ, mở đơn hàng để gửi yêu cầu tiếp nối.</template>
          </p>
        </div>
      </div>
    </template>
  </section>
</template>
