<script setup lang="ts">
// What a customer's guarantee meant for this technician once an order ended (SM-05): only what reached their wallet.
// Spans only, so it may sit inside a row that is itself a button (then `link` is off).
import { computed } from 'vue';
import { technicianOutcomeText, type TechnicianGuaranteeOutcome } from '../../utils/guarantee';
import type { OrderCancellation } from '../../utils/cancellation';
import { vnDateTimeString } from '../../utils/vn-time';

const props = withDefaults(defineProps<{
  outcome: TechnicianGuaranteeOutcome;
  link?: boolean;
  /** The cancellation shown right above: its reason and its case link are not repeated here. */
  cancellation?: OrderCancellation | null;
}>(), { link: true, cancellation: null });
const reason = computed(() => {
  const text = props.outcome.reasonText;
  return text && text !== props.cancellation?.quoteDispute?.conclusionText && text !== props.cancellation?.reason ? text : null;
});
const caseLink = computed(() => (props.link && props.outcome.supportCaseId && props.outcome.supportCaseId !== props.cancellation?.quoteDispute?.caseId
  ? { path: '/tech/messages', query: { tab: 'support', caseId: props.outcome.supportCaseId } } : null));
</script>

<template>
  <span class="block space-y-1 text-sm text-ink-700" data-testid="technician-guarantee-outcome">
    <span class="block">
      <span class="font-medium text-ink-900">{{ technicianOutcomeText(outcome) }}</span>
      <template v-if="outcome.settledAt"> · <span class="font-num whitespace-nowrap">{{ vnDateTimeString(outcome.settledAt) }}</span></template>
    </span>
    <span v-if="reason" class="block [overflow-wrap:anywhere]">Lý do: {{ reason }}</span>
    <router-link v-if="caseLink" :to="caseLink" class="inline-flex min-h-11 items-center font-medium text-brand-700 underline">Xem yêu cầu hỗ trợ</router-link>
  </span>
</template>
