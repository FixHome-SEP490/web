<script setup lang="ts">
// The customer's optional guarantee on a booking, order or visit. No guarantee (or an older backend): nothing.
import { computed } from 'vue';
import { ShieldCheck } from 'lucide-vue-next';
import { vnDateTimeString } from '../../utils/vn-time';
import type { OrderCancellation } from '../../utils/cancellation';
import { guaranteeReason, guaranteeSummary, readGuarantee } from '../../utils/guarantee';

const props = defineProps<{
  guarantee: unknown;
  /** The cancellation shown on the same page: its reason and its case link are not repeated here. */
  cancellation?: OrderCancellation | null;
}>();
const view = computed(() => readGuarantee(props.guarantee) ?? null);
const summary = computed(() => (view.value ? guaranteeSummary(view.value) : null));
const reason = computed(() => {
  const text = view.value ? guaranteeReason(view.value) : null;
  return text && text !== props.cancellation?.quoteDispute?.conclusionText ? text : null;
});
const supportCaseId = computed(() => {
  const id = view.value?.supportCaseId;
  return id && id !== props.cancellation?.quoteDispute?.caseId ? id : null;
});
</script>

<template>
  <section v-if="view && summary" class="flex items-start gap-3 rounded-2xl border border-ink-200/80 bg-white px-4 py-3.5 text-sm sm:px-6" aria-label="Khoản đảm bảo" data-testid="guarantee-card" :data-status="view.status">
    <ShieldCheck :size="18" class="mt-0.5 shrink-0 text-brand-600" aria-hidden="true" />
    <div class="min-w-0 space-y-0.5">
      <p class="font-semibold text-ink-900">{{ summary.title }}</p>
      <p class="text-pretty text-ink-600">{{ summary.detail }}</p>
      <p v-if="view.settledAt" class="text-ink-600">Kết quả lúc <span class="font-num whitespace-nowrap">{{ vnDateTimeString(view.settledAt) }}</span></p>
      <p v-if="reason" class="text-ink-700 [overflow-wrap:anywhere]">Lý do: {{ reason }}</p>
      <router-link
        v-if="supportCaseId"
        :to="{ path: '/app/messages', query: { tab: 'support', caseId: supportCaseId } }"
        class="inline-flex min-h-11 items-center font-medium text-brand-700 underline"
      >Xem yêu cầu hỗ trợ</router-link>
    </div>
  </section>
</template>
