<script setup lang="ts">
// The customer refused this technician's quotation. The order is already closed: "Kết thúc đơn" only records that the
// technician has seen it, "Báo SM xem xét" sends the quotation to the manager. Neither moves money.
import { computed, ref } from 'vue';
import FhButton from '../FhButton.vue';
import QuoteReportDialog from '../common/QuoteReportDialog.vue';
import { quoteDisputeApi, type QuoteReportResult } from '../../api/quote-dispute.api';
import type { QuoteDeclined } from '../../utils/guarantee';
import { userFacingError } from '../../utils/user-facing-error';

const props = defineProps<{
  declined: QuoteDeclined;
  items?: Array<{ id?: string; description: string; lineTotal: number }>;
}>();
const emit = defineEmits<{ changed: [] }>();

const ending = ref(false);
const ended = ref(false);
const error = ref('');
const reportOpen = ref(false);
const reported = ref<QuoteReportResult | null>(null);
const seen = computed(() => ended.value || !!props.declined.acknowledgedAt);
const caseId = computed(() => reported.value?.supportCaseId ?? props.declined.supportCaseId);

async function finish() {
  if (ending.value || seen.value) return;
  ending.value = true;
  error.value = '';
  try {
    await quoteDisputeApi.acknowledgeDecline(props.declined.quotationId);
    ended.value = true;
    emit('changed');
  } catch (failure) {
    error.value = userFacingError(failure, 'Chưa kết thúc được đơn. Vui lòng thử lại.');
  } finally {
    ending.value = false;
  }
}

function onReported(result: QuoteReportResult) {
  reported.value = result;
  reportOpen.value = false;
  emit('changed');
}
</script>

<template>
  <section class="space-y-3 rounded-xl border border-ink-200 bg-ink-50 p-4 text-sm" aria-label="Khách từ chối báo giá" data-testid="quote-declined">
    <div class="space-y-1">
      <h2 class="font-semibold text-ink-900">Khách đã từ chối báo giá</h2>
      <p v-if="declined.reason" class="text-ink-700 [overflow-wrap:anywhere]">Lý do: {{ declined.reason }}</p>
      <p class="text-pretty text-ink-600">Đơn đã đóng, bạn có thể nhận việc khác.</p>
    </div>
    <p v-if="reported?.caseCode" role="status" class="text-ink-800">Đã gửi yêu cầu. Mã yêu cầu: <span class="font-num font-medium">{{ reported.caseCode }}</span></p>
    <router-link v-if="caseId" :to="{ path: '/tech/messages', query: { tab: 'support', caseId } }" class="inline-flex min-h-11 items-center font-medium text-brand-700 underline" data-testid="quote-declined-case">{{ reported ? 'SM đang xem xét, mở cuộc trò chuyện' : 'Mở cuộc trò chuyện với SM' }}</router-link>
    <p v-if="error" role="alert" class="text-danger-700">{{ error }}</p>
    <div class="flex flex-col gap-2 sm:flex-row">
      <FhButton v-if="!seen" size="md" :loading="ending" :disabled="ending" data-testid="quote-declined-finish" @click="finish">Kết thúc đơn</FhButton>
      <p v-else role="status" class="self-center text-ink-600" data-testid="quote-declined-finished">Đã kết thúc đơn.</p>
      <FhButton v-if="declined.canReport && !reported" variant="secondary" size="md" :disabled="ending" data-testid="quote-declined-report" @click="reportOpen = true">Báo SM xem xét</FhButton>
    </div>
    <QuoteReportDialog :open="reportOpen" :quotation-id="declined.quotationId" :items="items" audience="technician" @close="reportOpen = false" @reported="onReported" />
  </section>
</template>
