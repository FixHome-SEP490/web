<script setup lang="ts">
// Who cancelled an order, why, and what the service manager concluded about its quotation (FH-03).
// Spans only, so it may sit inside a row that is itself a button (then `link` is off).
import { computed } from 'vue';
import { cancellationActorText, quoteDecisionText, type CancellationAudience, type OrderCancellation } from '../../utils/cancellation';
import { vnDateTimeString } from '../../utils/vn-time';

const props = withDefaults(defineProps<{ cancellation: OrderCancellation; audience: CancellationAudience; link?: boolean }>(), { link: true });
const dispute = computed(() => props.cancellation.quoteDispute);
const caseLink = computed(() => (props.link && dispute.value?.caseId
  ? { path: props.audience === 'customer' ? '/app/messages' : '/tech/messages', query: { tab: 'support', caseId: dispute.value.caseId } } : null));
</script>

<template>
  <span class="block space-y-1 text-sm text-ink-700" data-testid="cancellation-note">
    <span class="block">
      <span class="font-medium text-ink-900" data-testid="cancellation-by">{{ cancellationActorText(cancellation.by, audience) }}</span>
      <template v-if="cancellation.at"> · <span class="font-num whitespace-nowrap">{{ vnDateTimeString(cancellation.at) }}</span></template>
    </span>
    <span v-if="cancellation.reason" class="block [overflow-wrap:anywhere]" data-testid="cancellation-reason">Lý do: {{ cancellation.reason }}</span>
    <span v-if="dispute" class="block" data-testid="cancellation-decision">
      Quản lý dịch vụ kết luận: <span class="font-medium text-ink-900">{{ quoteDecisionText(dispute.decision) }}</span><template v-if="dispute.decidedAt"> · <span class="font-num whitespace-nowrap">{{ vnDateTimeString(dispute.decidedAt) }}</span></template>
    </span>
    <span v-if="dispute?.conclusionText" class="block [overflow-wrap:anywhere]" data-testid="cancellation-conclusion">Lý do kết luận: {{ dispute.conclusionText }}</span>
    <router-link v-if="caseLink" :to="caseLink" class="inline-flex min-h-11 items-center font-medium text-brand-700 underline" data-testid="cancellation-case">Xem trao đổi với quản lý</router-link>
  </span>
</template>
