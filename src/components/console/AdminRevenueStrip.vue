<script setup lang="ts">
// Admin dashboard (PO 23/12/2026): the platform's revenue this month, from the same API as the
// "Doanh thu sàn" page, so the two always show the same numbers. Follows completed and paid orders live.
import { onMounted, ref } from 'vue';
import { CircleDollarSign, Hourglass, Banknote } from 'lucide-vue-next';
import ConsoleStatCard from './ConsoleStatCard.vue';
import { adminRevenueApi, type AdminRevenueSummary } from '../../api/admin-revenue.api';
import { useLiveReload } from '../../composables/useLiveReload';
import { periodBounds } from '../../utils/period-presets';

const summary = ref<AdminRevenueSummary | null>(null);
const failed = ref(false);
const money = (value: number) => `${value.toLocaleString('vi-VN')} ₫`;
let latest = 0;

async function load() {
  const id = ++latest;
  try {
    const result = await adminRevenueApi.report({ ...periodBounds('THIS_MONTH'), page: 1, pageSize: 1 });
    if (id !== latest) return;
    summary.value = result.summary;
    failed.value = false;
  } catch {
    // The order cards above still work; a failed read keeps the last numbers, or hides the strip.
    if (id === latest && !summary.value) failed.value = true;
  }
}

onMounted(() => void load());
useLiveReload(load, { orderKinds: ['status', 'invoice', 'cash'] });
</script>

<template>
  <section v-if="!failed" class="space-y-2" aria-label="Doanh thu sàn tháng này" data-testid="dashboard-revenue">
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-semibold text-ink-900">Doanh thu sàn tháng này</h2>
      <router-link to="/console/admin/revenue" class="text-xs font-semibold text-brand-700 hover:underline">Xem chi tiết</router-link>
    </div>
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <ConsoleStatCard
        :loading="!summary"
        label="Doanh thu sàn"
        :value="summary ? money(summary.platformFee) : ''"
        :sublabel="summary ? `Hoa hồng ${money(summary.commission)} · phí linh kiện ${money(summary.partsOpsFee)}` : ''"
        :icon="CircleDollarSign"
        tone="success"
      />
      <ConsoleStatCard
        :loading="!summary"
        label="Giá trị đơn hoàn thành"
        :value="summary ? money(summary.orderValue) : ''"
        :sublabel="summary ? `${summary.orders.toLocaleString('vi-VN')} đơn` : ''"
        :icon="Banknote"
      />
      <ConsoleStatCard
        :loading="!summary"
        label="Doanh thu chưa thu"
        :value="summary ? money(summary.unpaidPlatformFee) : ''"
        :sublabel="summary ? `${(summary.orders - summary.paidOrders).toLocaleString('vi-VN')} đơn chưa thanh toán` : ''"
        :icon="Hourglass"
        tone="warning"
      />
    </div>
  </section>
</template>
