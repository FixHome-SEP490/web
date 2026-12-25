<script setup lang="ts">
// FH-10: how much money left, is moving or came back, apart from the count cards above it. These are the server's
// all-time totals; the status and period filters do not change them, and the title says so.
import { computed } from 'vue';
import FhSkeleton from '../../FhSkeleton.vue';
import type { PayoutOverview } from '../../../api/wallet.api';
import { formatCurrencyVND } from '../../../utils/formatters';

const props = defineProps<{ overview: PayoutOverview | null; loading?: boolean; to: 'kỹ thuật viên' | 'khách hàng' }>();
const lines = computed(() => {
  const o = props.overview;
  if (!o) return [];
  return [
    { key: 'paid', label: `Đã chuyển cho ${props.to}`, amount: o.paidOut.amount, note: `${o.paidOut.count} lệnh thành công` },
    { key: 'moving', label: 'Đang chuyển', amount: o.processing.amount, note: `${o.processing.count} lệnh chờ payOS xác nhận` },
    { key: 'failed', label: 'Chuyển thất bại', amount: o.failed.amount, note: `${o.failed.count} lệnh, tiền đã hoàn về ví ${props.to}` },
  ];
});
</script>

<template>
  <section
    v-if="overview || loading"
    class="rounded-2xl border border-ink-100 bg-white px-4 py-3 shadow-[0_2px_10px_rgba(0,0,0,0.02)]"
    :aria-label="`Tổng tiền chi cho ${to}`"
    data-testid="payout-money"
  >
    <h3 class="text-xs font-medium text-ink-500">Tổng tiền từ trước đến nay (không theo bộ lọc)</h3>
    <dl v-if="overview" class="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-3">
      <div v-for="line in lines" :key="line.key" class="flex items-baseline justify-between gap-3 sm:block">
        <dt class="text-xs text-ink-600">{{ line.label }}</dt>
        <dd class="text-right sm:text-left">
          <span class="block whitespace-nowrap font-num text-sm font-semibold text-ink-900">{{ formatCurrencyVND(line.amount) }}</span>
          <span class="block text-xs text-ink-500">{{ line.note }}</span>
        </dd>
      </div>
    </dl>
    <FhSkeleton v-else class="mt-2" height="44px" />
  </section>
</template>
