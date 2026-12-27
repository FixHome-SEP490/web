<script setup lang="ts">
// What a customer's guarantee meant for this technician once an order ended (SM-05): only what reached their wallet.
// Spans only, so it may sit inside a row that is itself a button (then `link` is off).
import { computed } from 'vue';
import { technicianOutcomeText, type TechnicianGuaranteeOutcome } from '../../utils/guarantee';
import { vnDateTimeString } from '../../utils/vn-time';

const props = withDefaults(defineProps<{ outcome: TechnicianGuaranteeOutcome; link?: boolean }>(), { link: true });
const caseLink = computed(() => (props.link && props.outcome.supportCaseId
  ? { path: '/tech/messages', query: { tab: 'support', caseId: props.outcome.supportCaseId } } : null));
</script>

<template>
  <span class="block space-y-1 text-sm text-ink-700" data-testid="technician-guarantee-outcome">
    <span class="block">
      <span class="font-medium text-ink-900">{{ technicianOutcomeText(outcome) }}</span>
      <template v-if="outcome.settledAt"> · <span class="font-num whitespace-nowrap">{{ vnDateTimeString(outcome.settledAt) }}</span></template>
    </span>
    <span v-if="outcome.reasonText" class="block [overflow-wrap:anywhere]">Lý do: {{ outcome.reasonText }}</span>
    <router-link v-if="caseLink" :to="caseLink" class="inline-flex min-h-11 items-center font-medium text-brand-700 underline">Xem yêu cầu hỗ trợ</router-link>
  </span>
</template>
