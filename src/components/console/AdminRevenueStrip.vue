<script setup lang="ts">
// Admin dashboard (PO 23/12/2026): the platform's revenue this month, from the same API as the
// "Doanh thu và lợi nhuận" page, so the two always show the same numbers. Follows completed and paid orders live.
// PO 26/12/2026: revenue is the total bill of completed orders, profit is the fees (service fee + parts fee)
// less the vouchers the platform paid; the uncollected fees card opens the page on those orders.
import { computed, onMounted, ref } from 'vue';
import { CircleDollarSign, Hourglass, Banknote } from 'lucide-vue-next';
import ConsoleStatCard from './ConsoleStatCard.vue';
import { adminRevenueApi, type AdminRevenueSummary } from '../../api/admin-revenue.api';
import { useLiveReload } from '../../composables/useLiveReload';
import { periodBounds } from '../../utils/period-presets';
import { profitSublabel, unpaidFeesSublabel } from '../../utils/revenue-labels';

const summary = ref<AdminRevenueSummary | null>(null);
const failed = ref(false);
const money = (value: number) => `${value.toLocaleString('vi-VN')} ₫`;
let latest = 0;

const profitSub = computed(() => (summary.value ? profitSublabel(summary.value) : ''));
const unpaidSub = computed(() => (summary.value ? unpaidFeesSublabel(summary.value) : ''));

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
  <section v-if="!failed" class="space-y-2" aria-label="Doanh thu và lợi nhuận tháng này" data-testid="dashboard-revenue">
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-semibold text-ink-900">Doanh thu và lợi nhuận tháng này</h2>
      <router-link to="/console/admin/revenue" class="text-xs font-semibold text-brand-700 hover:underline">Xem chi tiết</router-link>
    </div>
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <!-- Bug 473 (PO 30/12/2026): opens the revenue page with where the profit comes from. -->
      <router-link
        :to="{ path: '/console/admin/revenue', query: { profit: '1' } }"
        class="block rounded-[18px] focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        aria-label="Xem chi tiết lợi nhuận"
        data-testid="dashboard-revenue-profit-link"
      >
        <ConsoleStatCard
          :loading="!summary"
          label="Lợi nhuận (phí)"
          :value="summary ? money(summary.platformFee) : ''"
          :sublabel="profitSub"
          :icon="CircleDollarSign"
          tone="success"
          class="h-full"
          data-testid="dashboard-revenue-profit"
        />
      </router-link>
      <ConsoleStatCard
        :loading="!summary"
        label="Doanh thu hệ thống"
        :value="summary ? money(summary.orderValue) : ''"
        :sublabel="summary ? `${summary.orders.toLocaleString('vi-VN')} đơn` : ''"
        :icon="Banknote"
      />
      <router-link
        :to="{ path: '/console/admin/revenue', query: { unpaid: '1' } }"
        class="block rounded-[18px] focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        aria-label="Xem các đơn chưa thu phí"
        data-testid="dashboard-revenue-unpaid"
      >
        <ConsoleStatCard
          :loading="!summary"
          label="Phí chưa thu"
          :value="summary ? money(summary.unpaidPlatformFee) : ''"
          :sublabel="unpaidSub"
          :icon="Hourglass"
          tone="warning"
          class="h-full"
        />
      </router-link>
    </div>
  </section>
</template>
