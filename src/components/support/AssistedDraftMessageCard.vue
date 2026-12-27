<script setup lang="ts">
// The booking draft inside the support chat, under the message that brought it: what FixHome prepared, the price, the
// session and where it stands. The same card for the customer and the manager; it books nothing by itself.
import { computed, onScopeDispose, ref, watch } from 'vue';
import { CalendarCheck } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhStatusPill from '../FhStatusPill.vue';
import type { AssistedDraftSummary } from '../../api/assisted-booking-drafts.api';
import { formatDateTimeVN } from '../../utils/formatters';
import {
  CUSTOMER_DRAFT_STATUS_LABELS,
  DRAFT_PILL_STATUS,
  SM_DRAFT_STATUS_LABELS,
  consoleDraftUnitPath,
  customerDraftBookingPath,
  customerLineName,
  customerLineValue,
  customerScheduleText,
} from '../../utils/assisted-draft';

const props = defineProps<{
  draft: AssistedDraftSummary;
  audience: 'customer' | 'manager';
  /** Customer: may open the review; manager: may revise or withdraw it. */
  actionable?: boolean;
  /** Manager: may open the booking queue. */
  canOpenBooking?: boolean;
}>();
const emit = defineEmits<{ (e: 'book'): void; (e: 'decline'): void; (e: 'manage'): void }>();

// The draft ends by itself at expiresAt: the card turns then, without waiting for a read.
const now = ref(Date.now());
let timer: ReturnType<typeof setTimeout> | null = null;
watch(() => [props.draft.status, props.draft.expiresAt] as const, ([status, expiresAt]) => {
  if (timer) clearTimeout(timer);
  timer = null;
  now.value = Date.now();
  const wait = status === 'PENDING' && expiresAt ? Date.parse(expiresAt) - now.value : 0;
  // setTimeout holds at most 2^31 - 1 ms; a draft lives 48 hours.
  if (wait > 0 && wait < 2 ** 31 - 1) timer = setTimeout(() => { now.value = Date.now(); }, wait + 50);
}, { immediate: true });
onScopeDispose(() => { if (timer) clearTimeout(timer); });

const status = computed(() => props.draft.status === 'PENDING' && props.draft.expiresAt && Date.parse(props.draft.expiresAt) <= now.value
  ? 'EXPIRED' as const : props.draft.status);
const pending = computed(() => status.value === 'PENDING');
const label = computed(() => (props.audience === 'customer' ? CUSTOMER_DRAFT_STATUS_LABELS : SM_DRAFT_STATUS_LABELS)[status.value]);
const bookingLink = computed(() => {
  if (status.value !== 'ACCEPTED') return null;
  if (props.audience === 'customer') return customerDraftBookingPath(props.draft);
  return props.canOpenBooking ? consoleDraftUnitPath(props.draft) : null;
});
</script>

<template>
  <section class="mt-1.5 w-full max-w-[85%] space-y-2 rounded-xl border border-brand-200 bg-white p-3 text-left text-sm text-ink-800"
    aria-label="Đơn nháp từ FixHome" data-testid="chat-draft-card" :data-status="status">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="flex min-w-0 items-center gap-2 font-semibold text-ink-900">
        <CalendarCheck :size="16" class="shrink-0 text-brand-600" aria-hidden="true" />Đơn nháp từ FixHome
      </p>
      <FhStatusPill :status="DRAFT_PILL_STATUS[status]" :label="label" />
    </div>
    <ul v-if="draft.quote" class="space-y-1" data-testid="chat-draft-lines">
      <li v-for="line in draft.quote.lines" :key="`${line.serviceId}:${line.variantCode}`" class="flex flex-wrap justify-between gap-x-3">
        <span class="[overflow-wrap:anywhere]">{{ customerLineName(line) }}</span><span class="font-num">{{ customerLineValue(line) }}</span>
      </li>
    </ul>
    <p data-testid="chat-draft-schedule">{{ customerScheduleText(draft) }}</p>
    <p v-if="draft.contextNote" class="[overflow-wrap:anywhere]">Lời nhắn: {{ draft.contextNote }}</p>
    <template v-if="pending">
      <p class="text-xs text-ink-600">
        Chưa tạo đơn cho đến khi {{ audience === 'customer' ? 'bạn' : 'khách' }} xác nhận.
        <template v-if="draft.expiresAt">Hết hạn lúc <time class="font-num" :datetime="draft.expiresAt">{{ formatDateTimeVN(draft.expiresAt) }}</time>.</template>
      </p>
      <div v-if="actionable" class="flex flex-col gap-2 sm:flex-row">
        <template v-if="audience === 'customer'">
          <FhButton class="w-full sm:w-auto" data-testid="chat-draft-book" @click="emit('book')">Đặt dịch vụ</FhButton>
          <FhButton variant="ghost" class="w-full sm:w-auto" data-testid="chat-draft-decline" @click="emit('decline')">Từ chối kèm ghi chú</FhButton>
        </template>
        <FhButton v-else variant="secondary" class="w-full sm:w-auto" data-testid="chat-draft-manage" @click="emit('manage')">Sửa hoặc rút</FhButton>
      </div>
    </template>
    <router-link v-if="bookingLink" :to="bookingLink" class="inline-flex min-h-11 items-center font-semibold text-brand-700 underline focus-visible:ring-2 focus-visible:ring-brand-500"
      data-testid="chat-draft-booking">Xem yêu cầu đặt lịch</router-link>
  </section>
</template>
