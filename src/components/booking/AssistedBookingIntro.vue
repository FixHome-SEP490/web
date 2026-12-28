<script setup lang="ts">
// The booking form opened on a draft FixHome prepared: what it is while it can be booked, and what happened to it when
// it cannot (booked, withdrawn, expired…). Never a form that could book the same draft again.
import { computed } from 'vue';
import { CalendarCheck } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhSkeleton from '../FhSkeleton.vue';
import type { MyAssistedDraft } from '../../api/assisted-booking-drafts.api';
import type { AssistedBookingView } from '../../composables/useAssistedDraftBooking';
import { customerDraftBookingPath, customerDraftEndedText } from '../../utils/assisted-draft';
import { formatDateTimeVN } from '../../utils/formatters';

const props = defineProps<{
  view: AssistedBookingView;
  draft: MyAssistedDraft | null;
  /** FixHome sent another version while the form was open. */
  notice?: string;
  /** Lines whose price moved since FixHome sent the draft. */
  priceChanges?: { name: string; from: string; to: string }[];
}>();
const emit = defineEmits<{ (e: 'retry'): void }>();

const chatPath = computed(() => ({ path: '/app/messages', query: { tab: 'support', ...(props.draft ? { caseId: props.draft.caseId } : {}) } }));
const bookingPath = computed(() => (props.draft?.status === 'ACCEPTED' ? customerDraftBookingPath(props.draft) : null));
const closedText = computed(() => {
  if (props.view === 'missing') return 'Không tìm thấy đơn nháp này, hoặc đơn không thuộc tài khoản của bạn.';
  if (props.view === 'error') return 'Chưa tải được đơn nháp từ FixHome.';
  if (props.view === 'several') return 'Đơn nháp này có nhiều thiết bị. Mở trong cuộc trò chuyện để xem và xác nhận cả lượt.';
  if (props.draft?.status === 'ACCEPTED') return 'Đơn này đã được đặt.';
  return (props.draft && customerDraftEndedText(props.draft)) || 'Hiện chưa xác nhận được đơn nháp này. Bạn nhắn FixHome để được hỗ trợ.';
});
const link = 'inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600';
</script>

<template>
  <section v-if="view === 'loading'" class="mx-auto w-full max-w-3xl space-y-3 rounded-2xl border border-ink-200 bg-white p-5" aria-busy="true" data-testid="assisted-booking-loading">
    <span class="sr-only">Đang tải đơn nháp…</span>
    <FhSkeleton width="50%" height="18px" />
    <FhSkeleton width="100%" height="96px" />
  </section>

  <section v-else-if="view === 'open'" class="space-y-1.5 rounded-2xl border border-brand-200 bg-brand-50/40 px-4 py-3.5 text-sm text-ink-800 sm:px-5" aria-label="Đơn nháp từ FixHome" data-testid="assisted-booking-intro">
    <p class="flex items-center gap-2 font-semibold text-ink-900"><CalendarCheck :size="16" class="shrink-0 text-brand-600" aria-hidden="true" />FixHome đã điền sẵn đơn này</p>
    <p>Kiểm tra từng bước, sửa nếu cần. Chưa tạo đơn cho đến khi bạn xác nhận.
      <template v-if="draft?.expiresAt">Hết hạn lúc <time class="font-num" :datetime="draft.expiresAt">{{ formatDateTimeVN(draft.expiresAt) }}</time>.</template>
    </p>
    <p v-if="draft?.contextNote" class="[overflow-wrap:anywhere]">Lời nhắn: {{ draft.contextNote }}</p>
    <p v-if="notice" role="status" class="rounded-lg bg-warning-50 px-3 py-2 text-warning-900" data-testid="assisted-booking-notice">{{ notice }}</p>
    <div v-if="priceChanges?.length" role="status" class="rounded-lg bg-warning-50 px-3 py-2 text-warning-900" data-testid="assisted-booking-price-moved">
      <p>Giá đã thay đổi so với lúc FixHome gửi:</p>
      <ul><li v-for="line in priceChanges" :key="line.name">{{ line.name }}: <span class="font-num">{{ line.from }} → {{ line.to }}</span></li></ul>
    </div>
  </section>

  <section v-else class="mx-auto w-full max-w-3xl space-y-4 rounded-2xl border border-ink-200 bg-white p-5 text-sm text-ink-800 sm:p-6" data-testid="assisted-booking-closed" :data-view="view">
    <h2 class="text-lg font-semibold text-ink-900">Đơn nháp từ FixHome</h2>
    <p :role="view === 'error' ? 'alert' : undefined" class="[overflow-wrap:anywhere]">{{ closedText }}</p>
    <div class="flex flex-col gap-2 sm:flex-row">
      <FhButton v-if="view === 'error'" data-testid="assisted-booking-retry" @click="emit('retry')">Thử lại</FhButton>
      <router-link v-if="bookingPath" :to="bookingPath" :class="link" class="bg-brand-600 text-white hover:bg-brand-700" data-testid="assisted-booking-open">Xem yêu cầu đặt lịch</router-link>
      <router-link :to="chatPath" :class="link" class="border border-ink-300 text-ink-800 hover:bg-ink-50" data-testid="assisted-booking-chat">Về cuộc trò chuyện</router-link>
    </div>
  </section>
</template>
