<script setup lang="ts">
// Earnings for a day, a week (Monday to Sunday), a month or all time, in
// Vietnam time (PO 12/10/2026). The server totals the whole period and pages
// the completed orders; the wallet balance stays one tap from the wallet.
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { ChevronLeft, ChevronRight, Navigation, RefreshCw } from 'lucide-vue-next';

import { FhButton, FhMoney, FhPagination, FhSkeleton, FhStatusPill } from '../../components';
import { technicianEarningsApi, type EarningsPayout, type EarningsSummary } from '../../api/technician-earnings.api';
import type { PageResult } from '../../api/paging';
import { ordersApi, type TravelStats } from '../../api/orders.api';
import { usePagedList } from '../../composables/usePagedList';
import { useCachedQuery } from '../../composables/useCachedQuery';
import { queryKeys } from '../../lib/query-keys';
import { sharedQueries } from '../../lib/queries';
import { useQueryChoice, useQueryState } from '../../composables/useQueryState';
import {
  PERIOD_KINDS,
  periodContaining,
  periodLabel,
  reachesToday,
  shiftPeriod,
  type PeriodKind,
} from '../../utils/earnings-period';
import { userFacingError } from '../../utils/user-facing-error';
import { parseDayKey, vnDateString } from '../../utils/vn-time';
import { formatDistance } from '../../utils/geo-route';

const PAGE_SIZE = 20;
const router = useRouter();

// PO 26/12/2026: revenue is labour + parts before fees; the fees are the service fee (on labour) and the parts fee
// (on parts the technician bought). An older server sends one fee total only.
const vnd = (value: number) => `${value.toLocaleString('vi-VN')} ₫`;
function feeSplit(serviceFee: number | null, partsFee: number | null, total: number): string {
  if (typeof serviceFee === 'number' && typeof partsFee === 'number') return `Phí dịch vụ ${vnd(serviceFee)} · phí linh kiện ${vnd(partsFee)}`;
  return `Phí nền tảng ${vnd(total)}`;
}
function revenueSplit(labor: number | null, parts: number | null): string {
  return typeof labor === 'number' && typeof parts === 'number' ? `Công ${vnd(labor)} · linh kiện ${vnd(parts)}` : '';
}

const kinds: { key: PeriodKind; label: string }[] = [
  { key: 'day', label: 'Hôm nay' },
  { key: 'week', label: 'Tuần này' },
  { key: 'month', label: 'Tháng này' },
  { key: 'all', label: 'Tất cả' },
];

// ?period=week&from=2026-10-06&page=2 keeps the view across back and refresh.
const kind = useQueryChoice<PeriodKind>('period', PERIOD_KINDS, 'month');
const anchor = useQueryState<string>(
  'from',
  (raw) => (raw && parseDayKey(raw) ? raw : ''),
  (value) => value || undefined,
);
const period = computed(() => periodContaining(kind.value, anchor.value || undefined));
const label = computed(() => periodLabel(period.value));
const atLatest = computed(() => reachesToday(period.value));

const {
  items: payouts,
  page,
  total,
  result,
  loading,
  refreshing,
  changingPage,
  error: loadError,
  load,
  prefetch,
} = usePagedList<EarningsPayout, PageResult<EarningsPayout> & { summary: EarningsSummary }>({
  // A new period starts again at page 1.
  key: () => queryKeys.earnings.period({ from: period.value.from ?? null, to: period.value.to ?? null }),
  pageSize: PAGE_SIZE,
  fetch: async (page, pageSize) => {
    const summary = await technicianEarningsApi.getMyEarnings({
      from: period.value.from,
      to: period.value.to,
      page,
      pageSize,
    });
    return { items: summary.payouts, total: summary.total, page: summary.page, pageSize: summary.pageSize, summary };
  },
});
const summary = computed(() => result.value?.summary ?? null);
/** Bug 469 (PO 30/12/2026): inspection fees and kept-guarantee shares; nothing on an older server. */
const inspection = computed(() => summary.value?.inspectionFees ?? { count: 0, gross: 0, serviceFee: 0, net: 0 });
const compensation = computed(() => summary.value?.guaranteeCompensation ?? { count: 0, amount: 0 });

// PO 14/12/2026: distance driven to customers in the same period. "Tất cả" has no dates for the
// server to total, and a failure just hides the line.
const travelKey = computed(() => (period.value.from && period.value.to ? `${period.value.from}|${period.value.to}` : null));
const travelRead = ref<{ key: string; stats: TravelStats } | null>(null);
async function loadTravel() {
  const key = travelKey.value;
  const { from, to } = period.value;
  if (!key || !from || !to) return;
  try {
    const stats = await ordersApi.getTravelStats({ from, to });
    // The period changed while this was on the way: its answer belongs to another period.
    if (key === travelKey.value) travelRead.value = { key, stats };
  } catch {
    if (key === travelKey.value) travelRead.value = null;
  }
}
watch(travelKey, () => { void loadTravel(); }, { immediate: true });
// A reading of another period is never shown while the new one loads.
const travel = computed(() => (travelRead.value && travelRead.value.key === travelKey.value ? travelRead.value.stats : null));

const {
  data: walletData,
  loading: walletLoading,
  refetch: refetchWallet,
} = useCachedQuery(sharedQueries.technicianWallet);
const wallet = computed(() => walletData.value ?? null);

const error = computed(() =>
  loadError.value ? userFacingError(loadError.value, 'Không thể tải thu nhập. Vui lòng thử lại.') : '',
);
// Totals wait for their own period; paging inside a period keeps them on screen.
const totalsLoading = computed(() => loading.value);

function choose(next: PeriodKind) {
  anchor.value = '';
  kind.value = next;
}
function step(delta: number) {
  if (delta > 0 && atLatest.value) return;
  anchor.value = shiftPeriod(period.value, delta).from ?? '';
}
function reload() {
  void load();
  void refetchWallet();
  void loadTravel();
}

const emptyText = computed(() => {
  switch (period.value.kind) {
    case 'all':
      return 'Bạn chưa hoàn thành đơn sửa chữa nào.';
    case 'day':
      return 'Không có đơn hoàn thành trong ngày này.';
    case 'week':
      return 'Không có đơn hoàn thành trong tuần này.';
    default:
      return 'Không có đơn hoàn thành trong tháng này.';
  }
});

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2';
const stepButton = `w-10 h-10 rounded-xl border border-ink-200 bg-white text-ink-600 hover:bg-ink-50 active:scale-95 inline-flex items-center justify-center shrink-0 transition-[background-color,border-color,color,transform] duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${focusRing}`;

// ── Period Tab sliding indicator animation ──
const periodListRef = ref<HTMLElement | null>(null);
const periodTabRefs = ref<Record<string, HTMLElement | null>>({});
const periodIndicatorStyle = ref<Record<string, string>>({
  opacity: '0',
});

function updatePeriodIndicator() {
  const activeEl = periodTabRefs.value[kind.value];
  const container = periodListRef.value;
  if (!activeEl || !container) {
    periodIndicatorStyle.value = { opacity: '0' };
    return;
  }
  const left = activeEl.offsetLeft;
  const top = activeEl.offsetTop;
  const width = activeEl.offsetWidth;
  const height = activeEl.offsetHeight;

  periodIndicatorStyle.value = {
    transform: `translate3d(${left}px, ${top}px, 0)`,
    width: `${width}px`,
    height: `${height}px`,
    opacity: '1',
  };
}

let periodResizeObserver: ResizeObserver | null = null;

watch(kind, () => {
  void nextTick(updatePeriodIndicator);
});

onMounted(() => {
  void nextTick(() => {
    updatePeriodIndicator();
    setTimeout(updatePeriodIndicator, 60);
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', updatePeriodIndicator);
    if (periodListRef.value && typeof ResizeObserver !== 'undefined') {
      periodResizeObserver = new ResizeObserver(() => {
        updatePeriodIndicator();
      });
      periodResizeObserver.observe(periodListRef.value);
    }
  }
});

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', updatePeriodIndicator);
  }
  periodResizeObserver?.disconnect();
});
</script>

<template>
  <div class="w-full mx-auto space-y-5">
    <header class="relative overflow-hidden rounded-2xl border border-ink-200/85 bg-white px-5 py-4 sm:px-6 sm:py-5 animate-slide-up">
      <div
        class="pointer-events-none select-none absolute inset-y-0 right-0 w-24 sm:w-36 flex items-center justify-center overflow-hidden opacity-35 sm:opacity-95"
        aria-hidden="true"
      >
        <div class="absolute inset-0 bg-gradient-to-l from-brand-50/90 via-brand-50/35 to-transparent" />
        <img
          :src="'/images/ui/tech-earnings-chart.png'"
          alt=""
          data-testid="tech-earnings-header-artwork"
          class="relative h-20 w-20 sm:h-28 sm:w-28 object-contain object-center p-2"
          loading="lazy"
        />
      </div>
      <div class="relative z-10 flex items-center justify-between gap-4 pr-20 sm:pr-36">
        <div class="min-w-0 space-y-0.5">
          <h1 class="text-2xl font-bold text-ink-900 tracking-tight">Thu nhập</h1>
          <p class="text-xs sm:text-sm text-ink-600">Theo dõi doanh thu, thu nhập ròng sau phí và chi tiết đối soát từng đơn.</p>
        </div>
        <FhButton variant="secondary" size="sm" class="h-10 shrink-0" :disabled="loading" aria-label="Tải lại" @click="reload">
          <RefreshCw :size="16" :class="{ 'animate-spin': loading || refreshing }" />
          <span class="hidden sm:inline">Tải lại</span>
        </FhButton>
      </div>
    </header>

    <!-- Period: what to total, and which one -->
    <div class="animate-slide-up flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
      <div
        ref="periodListRef"
        class="relative grid grid-cols-4 gap-1 p-1 bg-ink-100 rounded-full text-sm font-medium sm:w-auto select-none overflow-hidden"
        role="tablist"
        aria-label="Khoảng thời gian"
      >
        <!-- Sliding active background pill -->
        <div
          class="pointer-events-none absolute top-0 left-0 rounded-full bg-white shadow-xs transition-all duration-300 ease-[cubic-bezier(0.25,1,0.5,1)]"
          :style="periodIndicatorStyle"
          aria-hidden="true"
        />

        <button
          v-for="item in kinds"
          :key="item.key"
          :ref="(el) => { periodTabRefs[item.key] = el as HTMLElement }"
          type="button"
          role="tab"
          :aria-selected="kind === item.key"
          :data-testid="`earnings-period-${item.key}`"
          class="relative z-10 h-10 px-3 rounded-full transition-colors whitespace-nowrap text-center cursor-pointer"
          :class="[focusRing, kind === item.key ? 'font-bold text-ink-900' : 'text-ink-600 hover:text-ink-900']"
          @click="choose(item.key)"
        >
          {{ item.label }}
        </button>
      </div>

      <div v-if="kind !== 'all'" class="flex items-center gap-2 justify-between sm:justify-end">
        <button type="button" :class="stepButton" aria-label="Kỳ trước" data-testid="earnings-period-prev" @click="step(-1)">
          <ChevronLeft :size="18" aria-hidden="true" />
        </button>
        <span class="min-w-0 text-center text-sm font-semibold text-ink-900 font-num whitespace-nowrap" data-testid="earnings-period-label" aria-live="polite">
          {{ label }}
        </span>
        <button
          type="button"
          :class="stepButton"
          aria-label="Kỳ sau"
          :disabled="atLatest"
          data-testid="earnings-period-next"
          @click="step(1)"
        >
          <ChevronRight :size="18" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="error" role="alert" class="p-4 rounded-2xl bg-danger-50 border border-danger-200 text-sm text-danger-700 flex flex-wrap items-center justify-between gap-3">
      <span>{{ error }}</span>
      <FhButton variant="secondary" size="sm" class="h-10" @click="reload">Thử lại</FhButton>
    </div>

    <template v-else>
      <!-- Totals of the period and the wallet in one surface -->
      <section class="animate-slide-up-delay-1 bg-white rounded-2xl border border-ink-200 overflow-hidden shadow-2xs">
        <div class="grid grid-cols-2 lg:grid-cols-5 gap-px bg-ink-100" data-testid="earnings-totals">
          <div class="p-5 space-y-1 min-w-0 bg-white">
            <div class="text-sm text-ink-500">Đơn hoàn thành</div>
            <FhSkeleton v-if="totalsLoading || !summary" width="48px" height="28px" />
            <div v-else class="text-2xl font-semibold text-ink-900 font-num" data-testid="earnings-count">{{ summary.totalCompletedOrders }}</div>
          </div>
          <div class="p-5 space-y-1 min-w-0 bg-white">
            <div class="text-sm text-ink-500">Đã thanh toán</div>
            <FhSkeleton v-if="totalsLoading || !summary" width="64px" height="28px" />
            <div v-else class="text-2xl font-semibold text-ink-900 font-num whitespace-nowrap" data-testid="earnings-paid">
              {{ `${summary.paidOrders}/${summary.totalCompletedOrders}` }}
            </div>
          </div>
          <div class="p-5 space-y-1 min-w-0 bg-white">
            <div class="text-sm text-ink-500">Doanh thu (công + linh kiện)</div>
            <FhSkeleton v-if="totalsLoading || !summary" width="120px" height="28px" />
            <template v-else>
              <div class="whitespace-nowrap" data-testid="earnings-gross"><FhMoney :amount="summary.totalGross" emphasis /></div>
              <div class="text-xs text-ink-500 font-num" data-testid="earnings-fees">
                {{ feeSplit(summary.totalServiceFee, summary.totalPartsFee, summary.totalCommission) }}
              </div>
            </template>
          </div>
          <div class="p-5 space-y-1 min-w-0 bg-brand-50/40">
            <div class="text-sm font-medium text-brand-700">Thu nhập ròng</div>
            <FhSkeleton v-if="totalsLoading || !summary" width="120px" height="28px" />
            <div v-else class="whitespace-nowrap text-brand-900" data-testid="earnings-net"><FhMoney :amount="summary.totalNet" emphasis /></div>
          </div>
          <div class="p-5 space-y-1 min-w-0 bg-white col-span-2 lg:col-span-1">
            <div class="text-sm text-ink-500">Giá trị đơn</div>
            <FhSkeleton v-if="totalsLoading || !summary" width="120px" height="28px" />
            <div v-else class="whitespace-nowrap" data-testid="earnings-order-value"><FhMoney :amount="summary.totalOrderValue" emphasis /></div>
          </div>
        </div>

        <p
          v-if="travel && travel.trips > 0"
          class="px-5 py-3 border-t border-ink-100 flex items-center gap-2 text-sm font-semibold font-num text-brand-700 bg-brand-50/40"
          data-testid="earnings-travel"
        >
          <Navigation :size="14" class="shrink-0" aria-hidden="true" />
          Đã di chuyển {{ formatDistance(travel.distanceMeters) }} · {{ travel.trips }} chuyến
        </p>

        <!-- Bug 469 (PO 30/12/2026): money outside a completed order, on its own lines; not in the totals above. -->
        <div
          v-if="inspection.count > 0 || compensation.count > 0"
          class="border-t border-ink-100 divide-y divide-ink-100"
          data-testid="earnings-other"
        >
          <p v-if="inspection.count > 0" class="px-5 py-3 flex items-baseline justify-between gap-3 text-sm" data-testid="earnings-inspection">
            <span class="text-ink-700">Phí kiểm tra đơn đã huỷ · {{ inspection.count }} đơn<span class="text-ink-500 font-num"> (đã trừ phí dịch vụ {{ vnd(inspection.serviceFee) }})</span></span>
            <FhMoney :amount="inspection.net" />
          </p>
          <p v-if="compensation.count > 0" class="px-5 py-3 flex items-baseline justify-between gap-3 text-sm" data-testid="earnings-guarantee">
            <span class="text-ink-700">Tiền đền từ khoản đảm bảo · {{ compensation.count }} lần</span>
            <FhMoney :amount="compensation.amount" />
          </p>
        </div>

        <!-- Platform fees and withdrawals live in the wallet: one way there -->
        <button
          type="button"
          class="group w-full px-5 py-4 border-t border-ink-100 flex items-center gap-3 text-left hover:bg-ink-25/80 transition-colors cursor-pointer"
          :class="focusRing"
          data-testid="earnings-wallet"
          @click="router.push('/tech/wallet')"
        >
          <span class="flex-1 min-w-0">
            <span class="block text-sm text-ink-500">Số dư ví</span>
            <FhSkeleton v-if="walletLoading" width="140px" height="24px" />
            <span v-else class="block whitespace-nowrap">
              <FhMoney v-if="wallet" :amount="wallet.balance" emphasis />
              <span v-else class="text-lg font-semibold text-ink-900">—</span>
            </span>
          </span>
          <span class="shrink-0 text-sm font-medium text-brand-600 inline-flex items-center gap-1 whitespace-nowrap">
            Phí và rút tiền
            <ChevronRight :size="16" aria-hidden="true" class="transition-transform duration-150 group-hover:translate-x-0.5" />
          </span>
        </button>
      </section>

      <section class="animate-slide-up-delay-2 bg-white rounded-2xl border border-ink-200 overflow-hidden shadow-2xs">
        <header class="px-5 sm:px-6 py-4 border-b border-ink-100">
          <h2 class="text-lg font-semibold text-ink-900">Đơn đã hoàn thành</h2>
        </header>

        <div v-if="loading" class="divide-y divide-ink-100" aria-busy="true" aria-label="Đang tải thu nhập">
          <div v-for="i in 3" :key="i" class="px-5 sm:px-6 py-4 flex items-center justify-between gap-4">
            <div class="flex-1 space-y-2">
              <FhSkeleton width="30%" height="14px" />
              <FhSkeleton width="55%" height="18px" />
            </div>
            <FhSkeleton width="96px" height="20px" />
          </div>
        </div>

        <div v-else-if="payouts.length === 0" class="px-6 py-12 text-center space-y-3">
          <div class="mx-auto mb-2 max-w-[130px] flex items-center justify-center">
            <img
              :src="'/images/ui/empty-state-search-service.png'"
              alt=""
              class="w-full h-auto max-h-28 object-contain drop-shadow-sm select-none pointer-events-none"
              loading="lazy"
            />
          </div>
          <p data-testid="earnings-empty" class="text-base font-semibold text-ink-900">{{ emptyText }}</p>
          <p class="text-sm text-ink-500 max-w-sm mx-auto">Các khoản thu nhập từ đơn sửa chữa hoàn tất sẽ hiển thị tại đây.</p>
        </div>

        <ul
          v-else
          class="divide-y divide-ink-100 transition-opacity"
          :class="{ 'opacity-60': changingPage }"
          :aria-busy="changingPage"
        >
          <li v-for="(payout, idx) in payouts" :key="payout.orderId" class="animate-slide-up" :style="{ animationDelay: `${Math.min(idx, 6) * 35}ms` }">
            <button
              type="button"
              class="w-full px-5 sm:px-6 py-4 flex items-center gap-3 text-left hover:bg-ink-25/80 active:scale-[0.99] transition-[background-color,transform] duration-150 cursor-pointer"
              :class="focusRing"
              :data-testid="`earning-row-${payout.orderId}`"
              @click="router.push(`/tech/jobs/${payout.orderId}`)"
            >
              <span class="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center gap-x-4 gap-y-2">
                <span class="flex-1 min-w-0 space-y-1">
                  <span class="flex items-center gap-x-2 gap-y-1 flex-wrap text-sm">
                    <span class="font-num text-ink-500 whitespace-nowrap">{{ payout.orderCode }}</span>
                    <FhStatusPill
                      :status="payout.paid ? 'COMPLETED' : 'PENDING'"
                      :label="payout.paid ? 'Đã thanh toán' : 'Chưa thanh toán'"
                    />
                    <span class="text-ink-500 whitespace-nowrap font-num">{{ payout.date || (payout.completedAt ? vnDateString(payout.completedAt) : '—') }}</span>
                  </span>
                  <span class="block text-sm font-semibold text-ink-900 text-pretty">{{ payout.serviceName || 'Dịch vụ sửa chữa' }}</span>
                  <span v-if="payout.customer" class="block text-sm text-ink-500 truncate">{{ payout.customer }}</span>
                </span>
                <span class="shrink-0 sm:text-right text-sm space-y-0.5">
                  <span class="flex sm:justify-end items-baseline gap-2 whitespace-nowrap">
                    <span class="text-ink-500">Doanh thu</span>
                    <FhMoney :amount="payout.gross" />
                  </span>
                  <span
                    v-if="revenueSplit(payout.laborTotal, payout.partsTotal)"
                    class="block sm:text-right text-xs text-ink-500 font-num whitespace-nowrap"
                    data-testid="earning-split"
                  >{{ revenueSplit(payout.laborTotal, payout.partsTotal) }}</span>
                  <span
                    v-if="payout.platformFee > 0 || typeof payout.serviceFee === 'number'"
                    class="block sm:text-right text-xs text-ink-500 font-num whitespace-nowrap"
                    data-testid="earning-fees"
                  >{{ feeSplit(payout.serviceFee, payout.partsFee, payout.platformFee) }}</span>
                  <span class="flex sm:justify-end items-baseline gap-2 whitespace-nowrap">
                    <span class="text-ink-500">Thực nhận</span>
                    <FhMoney :amount="payout.net" />
                  </span>
                  <span class="flex sm:justify-end items-baseline gap-2 whitespace-nowrap text-ink-500">
                    <span>Tổng đơn</span>
                    <span class="font-num text-ink-700">{{ payout.orderValue.toLocaleString('vi-VN') }}&nbsp;₫</span>
                  </span>
                </span>
              </span>
              <ChevronRight :size="18" class="text-ink-400 shrink-0" aria-hidden="true" />
            </button>
          </li>
        </ul>

        <div v-if="total > PAGE_SIZE" class="px-5 sm:px-6 py-3 border-t border-ink-100">
          <FhPagination
            v-model:page="page"
            :page-size="PAGE_SIZE"
            :total="total"
            :disabled="loading"
            @prefetch="prefetch"
          />
        </div>
      </section>
    </template>
  </div>
</template>
