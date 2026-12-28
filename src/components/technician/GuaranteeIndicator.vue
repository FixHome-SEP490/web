<script setup lang="ts">
// Whether the customer has a guarantee held. Its own line, never merged with the risk badge.
import { computed } from 'vue';
import { ShieldCheck, ShieldQuestion } from 'lucide-vue-next';
import { technicianGuaranteeText, type TechnicianGuarantee } from '../../utils/guarantee';

const props = defineProps<{
  guarantee: TechnicianGuarantee | null | undefined;
  highRisk?: boolean;
  /** An invitation always says something: what the server did not send reads as "chưa xác nhận", never as "không có". */
  always?: boolean;
}>();
const shown = computed<TechnicianGuarantee | null>(() => props.guarantee ?? (props.always ? { status: 'UNKNOWN', amountVnd: null } : null));
const text = computed(() => (shown.value ? technicianGuaranteeText(shown.value, props.highRisk) : ''));
</script>

<template>
  <span
    v-if="shown"
    class="flex w-fit max-w-full items-center gap-1.5 text-sm font-medium"
    :class="shown.status === 'HELD' ? 'text-success-700' : 'text-ink-600'"
    data-testid="guarantee-indicator"
    :data-status="shown.status"
  >
    <component :is="shown.status === 'HELD' ? ShieldCheck : ShieldQuestion" :size="16" class="shrink-0" aria-hidden="true" />
    <span>{{ text }}</span>
  </span>
</template>
