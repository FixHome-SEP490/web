<script setup lang="ts">
// What the guarantee paid of a bill and what is left, both from the server. No guarantee applied: nothing.
// Once paid, nothing is owed: the rest is what the customer paid, or no line when the server then reports 0.
import { computed } from 'vue';
import FhMoney from '../FhMoney.vue';
import { invoiceGuaranteeLines } from '../../utils/guarantee';

const props = defineProps<{ invoice: unknown; paid?: boolean }>();
const lines = computed(() => invoiceGuaranteeLines(props.invoice));
</script>

<template>
  <div v-if="lines" class="space-y-1.5" data-testid="guarantee-invoice">
    <div class="flex items-baseline justify-between gap-3 text-sm">
      <span class="text-ink-500">Đã trừ khoản đảm bảo</span>
      <span class="whitespace-nowrap font-num text-success-700">-<FhMoney :amount="lines.applied" /></span>
    </div>
    <div v-if="!paid || lines.due > 0" class="flex items-baseline justify-between gap-3">
      <span class="font-semibold text-ink-900">{{ paid ? 'Thực trả' : 'Còn phải trả' }}</span>
      <span class="whitespace-nowrap" data-testid="guarantee-invoice-due"><FhMoney :amount="lines.due" emphasis /></span>
    </div>
    <p v-if="lines.due === 0 && !paid" class="text-sm text-ink-600">Khoản đảm bảo đã đủ trả hóa đơn, bạn không cần trả thêm.</p>
  </div>
</template>
