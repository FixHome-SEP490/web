<script setup lang="ts">
// Whether the customer has a guarantee held. Its own line, never merged with the risk badge.
import { computed } from 'vue';
import { ShieldCheck, ShieldQuestion } from 'lucide-vue-next';
import { technicianGuaranteeText, type TechnicianGuarantee } from '../../utils/guarantee';

const props = defineProps<{ guarantee: TechnicianGuarantee | null | undefined; highRisk?: boolean }>();
const text = computed(() => (props.guarantee ? technicianGuaranteeText(props.guarantee, props.highRisk) : ''));
</script>

<template>
  <span
    v-if="guarantee"
    class="flex w-fit max-w-full items-center gap-1.5 text-sm font-medium"
    :class="guarantee.status === 'HELD' ? 'text-success-700' : 'text-ink-600'"
    data-testid="guarantee-indicator"
    :data-status="guarantee.status"
  >
    <component :is="guarantee.status === 'HELD' ? ShieldCheck : ShieldQuestion" :size="16" class="shrink-0" aria-hidden="true" />
    <span>{{ text }}</span>
  </span>
</template>
