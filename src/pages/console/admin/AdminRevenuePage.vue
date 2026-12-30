<script setup lang="ts">
// Admin (PO 23/12/2026): what the platform earned in a period, from the invoices of the orders
// completed in it. The cards, the per-day bars and the table come from one server query scope,
// and the table's total row is the cards' numbers, so they always agree.
// PO 26/12/2026: revenue = total bill of completed orders, profit = the fees (service fee + parts fee), less the
// vouchers the platform paid. The "Phí chưa thu" card (and ?unpaid=1 from the dashboard) lists only the orders
// whose fees are not collected yet.
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Banknote, CircleDollarSign, Download, HandCoins, Hourglass, X } from 'lucide-vue-next';
import { FhMoney, FhStatusPill } from '../../../components';
import ConsolePageHeader from '../../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../../components/console/ConsoleLoadError.vue';
import ConsolePagination from '../../../components/console/ConsolePagination.vue';
import ConsoleStatCard from '../../../components/console/ConsoleStatCard.vue';
import ConsoleTable, { type ConsoleColumn } from '../../../components/console/ConsoleTable.vue';
import { CONSOLE_LOAD_ERROR, consoleField } from '../../../components/console/console-ui';
import {
  adminRevenueApi,
  EMPTY_REVENUE_SUMMARY,
  type AdminRevenueRow,
  type AdminRevenueSummary,
  type AdminRevenueTrendDay,
  INSPECTION_REVENUE_LABEL,
} from '../../../api/admin-revenue.api';
import { useLiveReload } from '../../../composables/useLiveReload';
import { toast } from 'vue-sonner';
import { downloadCsv, readAllPages } from '../../../utils/csv-export';
import { PERIOD_OPTIONS, periodBounds, periodLabel, type PeriodPreset } from '../../../utils/period-presets';
import { userFacingError } from '../../../utils/user-facing-error';
import { vnDateTimeString, vnDayKey } from '../../../utils/vn-time';
import { unpaidFeesSublabel } from '../../../utils/revenue-labels';

const money = (value: number) => `${value.toLocaleString('vi-VN')} ₫`;

const baseColumns: ConsoleColumn[] = [
  { key: 'order', label: 'Đơn' },
  { key: 'completedAt', label: 'Hoàn thành', hideBelow: '2xl' },
  { key: 'technician', label: 'Kỹ thuật viên', hideBelow: 'xl' },
  { key: 'orderValue', label: 'Giá trị đơn', align: 'right' },
  // 30/12/2026: at 1366-1440 the two fees and the voucher only fit from 2xl; the profit card breaks them down.
  { key: 'commission', label: 'Phí dịch vụ', align: 'right', hideBelow: '2xl' },
  { key: 'partsOpsFee', label: 'Phí linh kiện', align: 'right', hideBelow: '2xl' },
  { key: 'platformFee', label: 'Phí (lợi nhuận)', align: 'right' },
  { key: 'voucher', label: 'Voucher', align: 'right', hideBelow: '2xl' },
  { key: 'technicianNet', label: 'Thợ thực nhận', align: 'right', hideBelow: 'lg' },
  { key: 'paid', label: 'Thanh toán' },
];
/** The unpaid view is about who owes which fee: technician and both fees stay on screen at every width. */
const UNPAID_ALWAYS_SHOWN = new Set(['technician', 'commission', 'partsOpsFee']);

// No router in some unit tests: the filter then lives on the page only.
const route = useRoute() as ReturnType<typeof useRoute> | undefined;
const router = useRouter() as ReturnType<typeof useRouter> | undefined;
const isOn = (value: unknown) => value === '1' || value === 'true';
const unpaidOnly = ref(isOn(route?.query?.unpaid));
/** Bug 473 (PO 30/12/2026): the profit card opens where the profit comes from, the parts fee among it. */
const profitOpen = ref(isOn(route?.query?.profit));
const columns = computed<ConsoleColumn[]>(() =>
  unpaidOnly.value
    // The unpaid view trades the technician's net for the two fees below 2xl, so it still fits 1366 (30/12/2026).
    ? baseColumns.map((c) => (UNPAID_ALWAYS_SHOWN.has(c.key) ? { ...c, hideBelow: undefined } : c.key === 'technicianNet' ? { ...c, hideBelow: '2xl' as const } : c))
    : baseColumns,
);

const preset = ref<PeriodPreset | 'CUSTOM'>('THIS_MONTH');
const initial = periodBounds('THIS_MONTH');
const from = ref(initial.from);
const to = ref(initial.to);
const page = ref(1);
const pageSize = 20;
const rows = ref<AdminRevenueRow[]>([]);
const summary = ref<AdminRevenueSummary>({ ...EMPTY_REVENUE_SUMMARY });
const trend = ref<AdminRevenueTrendDay[]>([]);
const total = ref(0);
const totalPages = ref(1);
const loading = ref(true);
const error = ref('');
const exporting = ref(false);
let latest = 0;

const rangeError = computed(() => (from.value && to.value && from.value > to.value ? 'Ngày bắt đầu phải trước hoặc trùng ngày kết thúc.' : ''));
const shownPeriod = computed(() => periodLabel(from.value, to.value));

async function load(options: { quiet?: boolean } = {}) {
  if (rangeError.value) return;
  const id = ++latest;
  if (!options.quiet) {
    loading.value = true;
    error.value = '';
  }
  try {
    const result = await adminRevenueApi.report({ from: from.value, to: to.value, page: page.value, pageSize, ...(unpaidOnly.value ? { unpaid: true } : {}) });
    if (id !== latest) return;
    rows.value = result.rows;
    summary.value = result.summary;
    trend.value = result.trend;
    total.value = result.total;
    totalPages.value = Math.max(1, result.totalPages);
  } catch (reason) {
    if (id !== latest || options.quiet) return;
    rows.value = [];
    summary.value = { ...EMPTY_REVENUE_SUMMARY };
    trend.value = [];
    total.value = 0;
    error.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (id === latest) loading.value = false;
  }
}

function choose(value: PeriodPreset | 'CUSTOM') {
  preset.value = value;
  if (value === 'CUSTOM') return;
  const bounds = periodBounds(value, vnDayKey());
  from.value = bounds.from;
  to.value = bounds.to;
}

/** Keeps the filter and the open detail in the address, so back and refresh keep them. */
function syncAddress() {
  const query = { ...(route?.query ?? {}) };
  delete query.unpaid;
  delete query.profit;
  if (unpaidOnly.value) query.unpaid = '1';
  if (profitOpen.value) query.profit = '1';
  void router?.replace({ query });
}
/** Turns the "fees not collected" filter on or off. */
function setUnpaid(on: boolean) {
  if (unpaidOnly.value === on) return;
  unpaidOnly.value = on;
  syncAddress();
}
function toggleProfit() {
  profitOpen.value = !profitOpen.value;
  syncAddress();
}
// The menu link or browser back changes the address without this page reloading.
watch(() => route?.query?.unpaid, (value) => { unpaidOnly.value = isOn(value); });
watch(() => route?.query?.profit, (value) => { profitOpen.value = isOn(value); });

watch([from, to, unpaidOnly], () => {
  if (page.value !== 1) page.value = 1;
  else void load();
});
watch(page, () => void load());
onMounted(() => void load());
// A completed or paid order changes these numbers without reloading the page.
useLiveReload(() => load({ quiet: true }), { orderKinds: ['status', 'invoice', 'cash'] });

/** Bars of the platform's cut per day of the period that had completed orders. */
const bars = computed(() => {
  const max = Math.max(1, ...trend.value.map((t) => t.platformFee));
  return trend.value.map((t) => ({ ...t, height: Math.max(4, Math.round((t.platformFee / max) * 100)) }));
});

const sumOf = (rows: AdminRevenueRow[], pick: (r: AdminRevenueRow) => number) => rows.reduce((acc, r) => acc + pick(r), 0);

const paidLabel = (paid: boolean) => (paid ? { status: 'COMPLETED', label: 'Đã thanh toán' } : { status: 'PENDING', label: 'Chưa thanh toán' });

async function exportFile() {
  if (exporting.value || rangeError.value) return;
  if (total.value === 0) {
    toast.error('Không có đơn hoàn thành trong kỳ để xuất file.');
    return;
  }
  exporting.value = true;
  // Read once: every page, the totals, the words and the file name stay on this period if the page moves on meanwhile.
  const asked = { from: from.value, to: to.value, unpaid: unpaidOnly.value };
  let s: AdminRevenueSummary = { ...EMPTY_REVENUE_SUMMARY };
  try {
    const { rows: all, total: matched } = await readAllPages(async (p) => {
      const result = await adminRevenueApi.report({ from: asked.from, to: asked.to, page: p, pageSize: 500, ...(asked.unpaid ? { unpaid: true } : {}) });
      if (p === 1) s = result.summary;
      return { rows: result.rows, total: result.total, totalPages: result.totalPages };
    });
    if (!all.length) {
      toast.error('Không có đơn hoàn thành trong kỳ để xuất file.');
      return;
    }
    downloadCsv(`fixhome-doanh-thu-${asked.from}_${asked.to}.csv`, [
      [
        'FixHome - Doanh thu và lợi nhuận theo kỳ', `Kỳ: ${periodLabel(asked.from, asked.to)}`, `Xuất lúc: ${vnDateTimeString(new Date())}`,
        ...(asked.unpaid ? ['Chỉ đơn chưa thu phí'] : []),
      ],
      [],
      ['Mã đơn', 'Hoàn thành lúc', 'Dịch vụ', 'Khách hàng', 'Kỹ thuật viên', 'Doanh thu hệ thống (VNĐ)', 'Tiền công (VNĐ)', 'Linh kiện (VNĐ)', 'Phí dịch vụ (VNĐ)', 'Phí linh kiện (VNĐ)', 'Phí - lợi nhuận (VNĐ)', 'Voucher hệ thống chịu (VNĐ)', 'Lợi nhuận sau voucher (VNĐ)', 'Thợ thực nhận (VNĐ)', 'Thanh toán'],
      ...all.map((r) => [
        r.code ?? r.orderId, r.completedAt ? vnDateTimeString(r.completedAt) : '',
        r.kind === 'INSPECTION' ? [r.serviceName, INSPECTION_REVENUE_LABEL].filter(Boolean).join(' · ') : r.serviceName,
        r.customerName, r.technicianName,
        r.orderValue, r.laborTotal, r.partsTotal, r.commission, r.partsOpsFee, r.platformFee, r.voucherSubsidy ?? '', r.platformProfit ?? '', r.technicianNet, r.paid ? 'Đã thanh toán' : 'Chưa thanh toán',
      ]),
      // The unpaid file totals its own rows; the period cards count every completed order.
      asked.unpaid
        ? [`Tổng ${all.length} đơn chưa thu phí`, '', '', '', '', ...(['orderValue', 'laborTotal', 'partsTotal', 'commission', 'partsOpsFee', 'platformFee'] as const).map((k) => sumOf(all, (r) => r[k])), sumOf(all, (r) => r.voucherSubsidy ?? 0), sumOf(all, (r) => r.platformProfit ?? 0), sumOf(all, (r) => r.technicianNet), '']
        : ['Tổng kỳ', '', '', '', `${s.orders} đơn`, s.orderValue, s.laborTotal, s.partsTotal, s.commission, s.partsOpsFee, s.platformFee, s.voucherSubsidy ?? '', s.platformProfit ?? '', s.technicianNet, `${s.paidOrders} đã thanh toán`],
    ]);
    toast.success(all.length < matched
      ? `Đã xuất ${all.length.toLocaleString('vi-VN')} trên ${matched.toLocaleString('vi-VN')} đơn. Thu hẹp kỳ để xuất phần còn lại.`
      : `Đã xuất ${all.length.toLocaleString('vi-VN')} đơn (CSV).`);
  } catch (reason) {
    toast.error(userFacingError(reason, 'Chưa xuất được file. Vui lòng thử lại.'));
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader class="animate-slide-up" title="Doanh thu và lợi nhuận" :count="loading || error ? null : total">
      <template #actions>
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3.5 py-2 text-xs font-semibold text-ink-700 shadow-2xs transition-colors hover:bg-ink-50 active:bg-ink-100 disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="exporting || loading || !!rangeError"
          data-testid="revenue-export"
          @click="exportFile"
        >
          <Download :size="15" aria-hidden="true" />
          <span>{{ exporting ? 'Đang xuất…' : 'Xuất file' }}</span>
        </button>
      </template>
    </ConsolePageHeader>

    <div class="animate-slide-up-delay-1 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-3 shadow-(--shadow-e1)" data-testid="revenue-period">
      <select :value="preset" :class="consoleField" aria-label="Kỳ" @change="choose(($event.target as HTMLSelectElement).value as PeriodPreset | 'CUSTOM')">
        <option v-for="option in PERIOD_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
        <option value="CUSTOM">Tuỳ chọn</option>
      </select>
      <template v-if="preset === 'CUSTOM'">
        <input v-model.lazy="from" type="date" :class="consoleField" aria-label="Từ ngày" data-testid="revenue-from" />
        <input v-model.lazy="to" type="date" :class="consoleField" aria-label="Đến ngày" data-testid="revenue-to" />
      </template>
      <span class="text-xs text-ink-500">Đơn hoàn thành từ {{ shownPeriod }}</span>
      <span
        v-if="unpaidOnly"
        class="inline-flex items-center gap-1 rounded-full border border-warning-200 bg-warning-50 py-1 pl-3 pr-1 text-xs font-medium text-warning-800"
        data-testid="revenue-unpaid-filter"
      >
        Đang xem đơn chưa thu phí
        <button
          type="button"
          class="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-warning-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          aria-label="Bỏ lọc đơn chưa thu phí"
          data-testid="revenue-unpaid-clear"
          @click="setUnpaid(false)"
        >
          <X :size="14" aria-hidden="true" />
        </button>
      </span>
      <p v-if="rangeError" class="w-full text-sm text-danger-600" role="alert">{{ rangeError }}</p>
    </div>

    <ConsoleLoadError v-if="error" :message="error" @retry="load()" />
    <template v-else>
      <div class="animate-slide-up-delay-1 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="revenue-summary">
        <ConsoleStatCard
          featured
          interactive
          :active="profitOpen"
          :loading="loading && !rows.length"
          label="Lợi nhuận (phí)"
          :value="money(summary.platformFee)"
          :sublabel="`Phí dịch vụ ${money(summary.commission)} · phí linh kiện ${money(summary.partsOpsFee)}`"
          :icon="CircleDollarSign"
          tone="success"
          :aria-label="profitOpen ? 'Ẩn chi tiết lợi nhuận' : 'Xem chi tiết lợi nhuận'"
          aria-controls="revenue-profit-detail"
          data-testid="revenue-profit-card"
          @click="toggleProfit"
        />
        <ConsoleStatCard
          :loading="loading && !rows.length"
          label="Doanh thu hệ thống"
          :value="money(summary.orderValue)"
          :sublabel="`${summary.orders.toLocaleString('vi-VN')} đơn`"
          :icon="Banknote"
          tone="neutral"
        />
        <ConsoleStatCard
          :loading="loading && !rows.length"
          label="Thợ thực nhận"
          :value="money(summary.technicianNet)"
          sublabel="Tiền công và linh kiện sau phí"
          :icon="HandCoins"
          tone="neutral"
        />
        <ConsoleStatCard
          interactive
          :active="unpaidOnly"
          :loading="loading && !rows.length"
          label="Phí chưa thu"
          :value="money(summary.unpaidPlatformFee)"
          :sublabel="unpaidFeesSublabel(summary)"
          :icon="Hourglass"
          tone="warning"
          :aria-label="unpaidOnly ? 'Bỏ lọc đơn chưa thu phí' : 'Xem các đơn chưa thu phí'"
          data-testid="revenue-unpaid-card"
          @click="setUnpaid(!unpaidOnly)"
        />
      </div>

      <dl
        v-if="profitOpen"
        id="revenue-profit-detail"
        class="divide-y divide-ink-100 rounded-[var(--radius-md)] border border-ink-200 bg-white px-4 text-sm text-ink-700 shadow-(--shadow-e1)"
        data-testid="revenue-profit-detail"
      >
        <div class="flex items-baseline justify-between gap-4 py-2.5">
          <dt>Phí dịch vụ (trên tiền công)</dt>
          <dd class="font-num text-ink-900" data-testid="revenue-profit-commission">{{ money(summary.commission) }}</dd>
        </div>
        <div class="flex items-baseline justify-between gap-4 py-2.5">
          <dt>Phí linh kiện (trên tiền linh kiện thợ mua)</dt>
          <dd class="font-num text-ink-900" data-testid="revenue-profit-parts">{{ money(summary.partsOpsFee) }}</dd>
        </div>
        <div class="flex items-baseline justify-between gap-4 py-2.5 font-semibold text-ink-900">
          <dt>Lợi nhuận (phí)</dt>
          <dd class="font-num">{{ money(summary.platformFee) }}</dd>
        </div>
        <template v-if="typeof summary.platformProfit === 'number'">
          <div class="flex items-baseline justify-between gap-4 py-2.5">
            <dt>Voucher hệ thống chịu</dt>
            <dd class="font-num text-ink-900">−{{ money(summary.voucherSubsidy ?? 0) }}</dd>
          </div>
          <div class="flex items-baseline justify-between gap-4 py-2.5 font-semibold text-ink-900">
            <dt>Lợi nhuận sau voucher</dt>
            <dd class="font-num">{{ money(summary.platformProfit) }}</dd>
          </div>
        </template>
      </dl>

      <!-- PO 26/12/2026: the platform pays vouchers, so profit after them = fees - voucher subsidy. -->
      <p
        v-if="typeof summary.platformProfit === 'number'"
        class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 rounded-[var(--radius-md)] border border-ink-200 bg-white px-4 py-3 text-sm text-ink-700 shadow-(--shadow-e1)"
        data-testid="revenue-voucher"
      >
        <span>Voucher hệ thống chịu <strong class="font-num text-ink-900">{{ money(summary.voucherSubsidy ?? 0) }}</strong></span>
        <span>Lợi nhuận sau voucher <strong class="font-num text-ink-900">{{ money(summary.platformProfit) }}</strong></span>
      </p>

      <!-- Not part of the fees: also shown when no order was completed in the period. -->
      <p
        v-if="summary.guaranteePlatformShare > 0"
        class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 rounded-[var(--radius-md)] border border-ink-200 bg-white px-4 py-3 text-sm text-ink-700 shadow-(--shadow-e1)"
        data-testid="revenue-guarantee-share"
      >
        <span>Phần sàn từ khoản đảm bảo được giữ (tính riêng, chưa gồm trong Lợi nhuận (phí))</span>
        <strong class="font-num text-ink-900">{{ money(summary.guaranteePlatformShare) }}</strong>
      </p>

      <section
        v-if="bars.length > 1"
        class="animate-slide-up-delay-2 rounded-[var(--radius-md)] border border-ink-200 bg-white p-4 shadow-(--shadow-e1)"
        aria-label="Lợi nhuận (phí) theo ngày"
        data-testid="revenue-trend"
      >
        <h2 class="mb-3 text-sm font-semibold text-ink-900">Lợi nhuận (phí) theo ngày</h2>
        <div class="flex h-28 items-end gap-1">
          <div
            v-for="bar in bars"
            :key="bar.day"
            class="flex-1 rounded-t bg-brand-500/80"
            :style="{ height: `${bar.height}%` }"
            :title="`${periodLabel(bar.day, bar.day)}: ${money(bar.platformFee)} · ${bar.orders} đơn`"
          />
        </div>
        <div class="mt-1 flex justify-between font-num text-[11px] text-ink-500">
          <span>{{ periodLabel(bars[0].day, bars[0].day) }}</span>
          <span>{{ periodLabel(bars[bars.length - 1].day, bars[bars.length - 1].day) }}</span>
        </div>
      </section>

      <div class="animate-slide-up-delay-2 space-y-5">
        <ConsoleTable :columns="columns" :rows="rows" :loading="loading" :row-key="(row) => row.orderId" :empty-text="unpaidOnly ? 'Không có đơn chưa thu phí trong kỳ này.' : 'Chưa có đơn hoàn thành trong kỳ này.'">
          <template #cell-order="{ row }">
            <router-link :to="`/console/orders/${row.orderId}`" class="whitespace-nowrap font-num font-medium text-brand-700 hover:underline">{{ row.code || 'Xem đơn' }}</router-link>
            <div class="max-w-48 truncate text-xs text-ink-500">{{ row.serviceName || '—' }}</div>
            <div v-if="row.kind === 'INSPECTION'" class="mt-0.5 text-xs font-medium text-warning-800" data-testid="revenue-row-inspection">{{ INSPECTION_REVENUE_LABEL }}</div>
          </template>
          <template #cell-completedAt="{ row }">
            <span class="whitespace-nowrap font-num text-ink-600">{{ row.completedAt ? vnDateTimeString(row.completedAt) : '—' }}</span>
          </template>
          <template #cell-technician="{ row }"><span class="block max-w-32 truncate 2xl:max-w-40" :title="row.technicianName || ''">{{ row.technicianName || '—' }}</span></template>
          <template #cell-orderValue="{ row }"><FhMoney :amount="row.orderValue" /></template>
          <template #cell-commission="{ row }"><FhMoney :amount="row.commission" /></template>
          <template #cell-partsOpsFee="{ row }"><FhMoney :amount="row.partsOpsFee" /></template>
          <template #cell-platformFee="{ row }"><span class="font-semibold"><FhMoney :amount="row.platformFee" /></span></template>
          <template #cell-voucher="{ row }">
            <FhMoney v-if="typeof row.voucherSubsidy === 'number'" :amount="row.voucherSubsidy" />
            <span v-else class="text-ink-400">—</span>
          </template>
          <template #cell-technicianNet="{ row }"><FhMoney :amount="row.technicianNet" /></template>
          <template #cell-paid="{ row }"><FhStatusPill :status="paidLabel(row.paid).status" :label="paidLabel(row.paid).label" /></template>
        </ConsoleTable>

        <div
          v-if="!loading && total > 0"
          class="flex flex-wrap justify-end gap-x-6 gap-y-1 rounded-[var(--radius-md)] border border-ink-200 bg-ink-50 px-4 py-3 text-sm text-ink-700"
          data-testid="revenue-total-row"
        >
          <span>Tổng kỳ ({{ summary.orders.toLocaleString('vi-VN') }} đơn)</span>
          <span>Doanh thu hệ thống <strong class="font-num">{{ money(summary.orderValue) }}</strong></span>
          <span>Lợi nhuận (phí) <strong class="font-num">{{ money(summary.platformFee) }}</strong></span>
          <span v-if="typeof summary.platformProfit === 'number'">Sau voucher <strong class="font-num">{{ money(summary.platformProfit) }}</strong></span>
          <span>Thợ thực nhận <strong class="font-num">{{ money(summary.technicianNet) }}</strong></span>
        </div>

        <ConsolePagination v-model:page="page" :total-pages="totalPages" :disabled="loading" />
      </div>
    </template>
  </div>
</template>
