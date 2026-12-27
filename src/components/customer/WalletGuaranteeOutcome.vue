<script setup lang="ts">
// Under a wallet entry of a booking guarantee: how that guarantee stands now, read from the guarantee and never from the balance.
import { computed } from 'vue';
import { guaranteeSummary, type WalletGuarantee } from '../../utils/guarantee';
import { vnDateTimeString } from '../../utils/vn-time';

const props = defineProps<{ guarantee: WalletGuarantee }>();
const summary = computed(() => guaranteeSummary(props.guarantee));
const target = computed(() => {
  const g = props.guarantee;
  if (g.orderId) return { to: `/app/orders/${g.orderId}`, label: g.orderCode ? `Đơn #${g.orderCode}` : 'Xem đơn' };
  if (g.visitGroupId) return { to: `/app/visits/${g.visitGroupId}`, label: 'Xem lịch sửa' };
  return g.bookingId ? { to: `/app/bookings/${g.bookingId}`, label: 'Xem lịch đặt' } : null;
});
const link = 'inline-flex min-h-11 items-center font-medium text-brand-700 underline';
</script>

<template>
  <div class="mt-2 rounded-xl bg-ink-50 px-3 py-2.5 text-sm" data-testid="wallet-guarantee" :data-status="guarantee.status">
    <p class="font-medium text-ink-900">{{ summary.title }}</p>
    <p class="text-pretty text-ink-600">{{ summary.detail }}</p>
    <p v-if="guarantee.settledAt" class="text-ink-600">Kết quả lúc <span class="font-num whitespace-nowrap">{{ vnDateTimeString(guarantee.settledAt) }}</span></p>
    <p v-if="guarantee.reasonText && guarantee.status !== 'REVIEW_PENDING'" class="text-ink-700 [overflow-wrap:anywhere]">Lý do: {{ guarantee.reasonText }}</p>
    <div v-if="target || guarantee.supportCaseId" class="flex flex-wrap gap-x-4">
      <router-link v-if="target" :to="target.to" :class="link">{{ target.label }}</router-link>
      <router-link v-if="guarantee.supportCaseId" :to="{ path: '/app/messages', query: { tab: 'support', caseId: guarantee.supportCaseId } }" :class="link">Xem yêu cầu hỗ trợ</router-link>
    </div>
  </div>
</template>
