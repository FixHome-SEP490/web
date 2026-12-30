<script lang="ts">
/** The chart period chosen in this browser session (a display choice only, nothing personal). */
const trendRangeMemory = { value: 7 };
</script>

<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, toValue, watch } from 'vue';
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/vue-query';
import {
  FileText,
  CirclePlay,
  CheckCircle2,
  CircleX,
  Clock,
  ArrowRight,
  Calendar,
  AlertCircle,
  Headphones,
  Search,
} from 'lucide-vue-next';
import { FhSkeleton, FhStatusPill } from '../../components';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleStatCard, { type ConsoleStatTone } from '../../components/console/ConsoleStatCard.vue';
import AdminDashboardIllustration from '../../components/console/AdminDashboardIllustration.vue';
import AdminOrderTrendChart from '../../components/console/AdminOrderTrendChart.vue';
import AdminOrderStatusDonut from '../../components/console/AdminOrderStatusDonut.vue';
import AdminRevenueStrip from '../../components/console/AdminRevenueStrip.vue';
import { sharedQueries } from '../../lib/queries';
import { registerConsoleDashboardRefreshHandler } from '../../lib/query-keys';
import type { DashboardRecentOrder, OperationalDashboard } from '../../api/dashboard.api';
import { getHttpStatus } from '../../api/client';
import { STALE_TIME } from '../../lib/query-client';
import { vnDateString, vnTimeString } from '../../utils/vn-time';
import { getServiceArtworkUrl } from '../../utils/service-presentation';
import { useAuthStore } from '../../stores/auth';

// V4 W1: under the SM landing's "Tổng quan số liệu" tab the page title and the daily entry links belong to the
// landing; the KPI, charts, recent orders and attention rows stay exactly as before.
const props = withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false });
const authStore = useAuthStore();
const canReadMatchingQueue = computed(() => authStore.hasPermission('booking:read_all'));
// SM Support Desk P0: two daily entry points. The support queue link follows the same
// support:read_all permission as the console navigation item.
const isServiceManager = computed(() => authStore.hasRole('SERVICE_MANAGER'));
const isAdmin = computed(() => authStore.hasRole('ADMIN'));
const canOpenSupportDesk = computed(() => isServiceManager.value && authStore.hasPermission('support:read_all'));

const queryClient = useQueryClient();
const dashboardKey = computed(() => toValue(sharedQueries.consoleDashboard.key));
const pageActive = ref(false);
const documentVisible = ref(document.visibilityState !== 'hidden');
const browserOnline = ref(navigator.onLine !== false);
const dashboardEnabled = computed(() => pageActive.value && documentVisible.value && browserOnline.value);
const verificationState = ref<'checking' | 'ready' | 'error' | 'paused'>('checking');
const verifiedOps = ref<OperationalDashboard | null>(null);
// PO 23/12/2026: a background re-read of the same account's dashboard (every 30 s, or a live order event) keeps the
// numbers already verified on screen until the fresh ones arrive. Clearing them made the cards and charts drop to
// the skeleton and count up from 0 each time, so for a moment they disagreed with the order table. A new account
// or scope, a hidden tab, going offline or a failed read still hides them.
const keepShownWhileChecking = ref(false);
const verificationError = ref<unknown>(null);
// V4b: switching "Việc cần làm" ↔ "Tổng quan số liệu" unmounts this page; the chosen period comes back with it.
const selectedTrendRange = ref(trendRangeMemory.value);
watch(selectedTrendRange, (value) => { trendRangeMemory.value = value; });
let verificationGeneration = 0;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let wasDeactivated = false;
let latestFetchGeneration = -1;
let helperInvalidationEventsToSkip = 0;
const instanceIdentity = Symbol('dashboard-query-instance');
const keyId = (key: QueryKey) => JSON.stringify(key);
class DashboardReadError extends Error {
  readonly response: unknown;

  constructor(
    readonly original: unknown,
    readonly generation: number,
    readonly identity: string,
    readonly instanceIdentity: symbol,
  ) {
    super(original instanceof Error ? original.message : 'Dashboard verification failed');
    this.name = 'DashboardReadError';
    this.response = typeof original === 'object' && original !== null && 'response' in original
      ? original.response
      : undefined;
  }
}
const loadError = computed(() => verificationState.value === 'error');
const dashboardQuery = {
  query: useQuery({
    queryKey: dashboardKey,
    queryFn: async ({ queryKey }) => {
      const generation = verificationGeneration;
      latestFetchGeneration = generation;
      const identity = keyId(queryKey);
      try {
        const result = await sharedQueries.consoleDashboard.fetch();
        return { result, generation, identity, instanceIdentity };
      } catch (error) {
        throw new DashboardReadError(error, generation, identity, instanceIdentity);
      }
    },
    enabled: dashboardEnabled,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }),
};
const loading = computed(() => verificationState.value === 'checking');
const loadErrorMessage = computed(() =>
  getHttpStatus(dashboardQuery.query.error.value) === 403 ? 'Bạn không có quyền xem dữ liệu tổng quan.' : '',
);
// Hide cache while a fresh permission-scoped read runs or after it fails.
const ops = computed(() =>
  verificationState.value === 'ready' || (verificationState.value === 'checking' && keepShownWhileChecking.value) ? verifiedOps.value : null);
const recentOrders = computed<DashboardRecentOrder[] | undefined>(() => ops.value?.recentOrders?.slice(0, 6));

const canVerifyNow = () => dashboardEnabled.value;

function clearRefreshTimer() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
}

function beginVerification(state: 'checking' | 'paused', keepShown = false) {
  verificationGeneration++;
  clearRefreshTimer();
  const canKeep = keepShown && state === 'checking' && verifiedOps.value !== null
    && (verificationState.value === 'ready' || (verificationState.value === 'checking' && keepShownWhileChecking.value));
  keepShownWhileChecking.value = canKeep;
  if (!canKeep) verifiedOps.value = null;
  verificationError.value = null;
  verificationState.value = state;
  return verificationGeneration;
}

async function verifyDashboard(keepShown = false) {
  if (!canVerifyNow()) {
    beginVerification('paused');
    return;
  }
  const generation = beginVerification('checking', keepShown);
  await dashboardQuery.query.refetch({ cancelRefetch: true });
  if (generation !== verificationGeneration) return;
}

function loadDashboard() {
  void verifyDashboard();
}

function acceptFreshResult(result: typeof dashboardQuery.query.data.value) {
  if (
    !result || result.instanceIdentity !== instanceIdentity ||
    result.generation !== verificationGeneration || result.identity !== keyId(dashboardKey.value) ||
    !canVerifyNow()
  ) return;
  verifiedOps.value = result.result.ops;
  keepShownWhileChecking.value = false;
  verificationError.value = null;
  verificationState.value = 'ready';
  clearRefreshTimer();
  refreshTimer = setTimeout(() => void verifyDashboard(true), STALE_TIME);
}

watch(() => dashboardQuery.query.data.value, acceptFreshResult);

watch(() => dashboardQuery.query.error.value, (error) => {
  if (
    !(error instanceof DashboardReadError) || error.instanceIdentity !== instanceIdentity ||
    error.generation !== verificationGeneration || error.identity !== keyId(dashboardKey.value) ||
    !canVerifyNow()
  ) return;
  verificationError.value = error.original;
  verificationState.value = 'error';
});

async function ensureGenerationFetch(generation: number): Promise<void> {
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  if (generation !== verificationGeneration || !canVerifyNow()) return;

  const identity = keyId(dashboardKey.value);
  const currentData = dashboardQuery.query.data.value;
  if (currentData?.instanceIdentity === instanceIdentity && currentData.generation === generation && currentData.identity === identity) return;
  const currentError = dashboardQuery.query.error.value;
  if (currentError instanceof DashboardReadError && currentError.instanceIdentity === instanceIdentity && currentError.generation === generation && currentError.identity === identity) return;

  if (dashboardQuery.query.fetchStatus.value === 'fetching') {
    if (latestFetchGeneration === generation) {
      await dashboardQuery.query.refetch({ cancelRefetch: false });
      return;
    }

    await queryClient.cancelQueries({ queryKey: dashboardKey.value, exact: true });
    if (generation !== verificationGeneration || !canVerifyNow()) return;
  }

  await dashboardQuery.query.refetch({ cancelRefetch: true });
}

async function waitForLatestVerification() {
  let generation = verificationGeneration;
  while (true) {
    await ensureGenerationFetch(generation);
    if (generation !== verificationGeneration) {
      generation = verificationGeneration;
      continue;
    }

    await nextTick();
    if (generation !== verificationGeneration) {
      generation = verificationGeneration;
      continue;
    }

    const identity = keyId(dashboardKey.value);
    const currentData = dashboardQuery.query.data.value;
    const currentError = dashboardQuery.query.error.value;
    const acceptedData = currentData?.instanceIdentity === instanceIdentity && currentData.generation === generation && currentData.identity === identity;
    const acceptedError = currentError instanceof DashboardReadError && currentError.instanceIdentity === instanceIdentity && currentError.generation === generation && currentError.identity === identity;
    if (acceptedData || acceptedError || !canVerifyNow()) return;
  }
}

function setVerificationContext(state: 'checking' | 'paused', keepShown = false) {
  const generation = beginVerification(state, keepShown);
  if (state === 'checking') void nextTick().then(() => ensureGenerationFetch(generation));
  return generation;
}

function cancelDashboardRead() {
  void queryClient.cancelQueries({ queryKey: dashboardKey.value, exact: true });
}

function handleVisibilityChange() {
  documentVisible.value = document.visibilityState !== 'hidden';
  if (!documentVisible.value) {
    beginVerification('paused');
    cancelDashboardRead();
  } else if (pageActive.value) {
    setVerificationContext(browserOnline.value ? 'checking' : 'paused');
  }
}

function handleOffline() {
  browserOnline.value = false;
  beginVerification('paused');
  cancelDashboardRead();
}

function handleOnline() {
  browserOnline.value = true;
  if (pageActive.value && documentVisible.value) setVerificationContext('checking');
}

watch(() => keyId(dashboardKey.value), (nextKey, previousKey) => {
  if (nextKey === previousKey) return;
  setVerificationContext(canVerifyNow() ? 'checking' : 'paused');
  const previousQuery = queryClient.getQueryCache().findAll().find((query) => keyId(query.queryKey) === previousKey);
  if (previousQuery) void queryClient.cancelQueries({ queryKey: previousQuery.queryKey, exact: true });
}, { flush: 'sync' });

const stopCacheSubscription = queryClient.getQueryCache().subscribe((event) => {
  if (
    event.type === 'updated' && event.action.type === 'invalidate' &&
    keyId(event.query.queryKey) === keyId(dashboardKey.value) && pageActive.value
  ) {
    if (helperInvalidationEventsToSkip > 0) {
      helperInvalidationEventsToSkip--;
      return;
    }
    // A live order event or a write of this user: same account and scope, keep the numbers until the new ones.
    setVerificationContext(canVerifyNow() ? 'checking' : 'paused', true);
  }
});

const stopDashboardRefreshHandler = registerConsoleDashboardRefreshHandler(queryClient, async (keys) => {
  if (!keys.some((key) => key[0] === dashboardKey.value[0]) || !pageActive.value || !canVerifyNow()) return;

  const activeQuery = queryClient.getQueryCache().find({ queryKey: dashboardKey.value, exact: true });
  if (activeQuery && !activeQuery.state.isInvalidated) helperInvalidationEventsToSkip++;
  setVerificationContext('checking', true);
  await waitForLatestVerification();
});

onMounted(() => {
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  beginVerification(documentVisible.value && browserOnline.value ? 'checking' : 'paused');
  pageActive.value = true;
  if (canVerifyNow()) void nextTick().then(() => ensureGenerationFetch(verificationGeneration));
});

onActivated(() => {
  if (!wasDeactivated) return;
  wasDeactivated = false;
  beginVerification(documentVisible.value && browserOnline.value ? 'checking' : 'paused');
  pageActive.value = true;
  if (canVerifyNow()) void nextTick().then(() => ensureGenerationFetch(verificationGeneration));
});

onDeactivated(() => {
  wasDeactivated = true;
  beginVerification('paused');
  pageActive.value = false;
  cancelDashboardRead();
});

onUnmounted(() => {
  beginVerification('paused');
  pageActive.value = false;
  cancelDashboardRead();
  window.removeEventListener('online', handleOnline);
  window.removeEventListener('offline', handleOffline);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  stopCacheSubscription();
  stopDashboardRefreshHandler();
});

watch(() => dashboardQuery.query.fetchStatus.value, (status) => {
  if (status === 'paused' && pageActive.value) {
    browserOnline.value = false;
    beginVerification('paused');
    cancelDashboardRead();
  }
});

function clearPausedAndRetry() {
  if (canVerifyNow()) void verifyDashboard();
}

function showOfflineMessage() {
  return browserOnline.value === false
    ? 'Kết nối mạng đang tạm ngắt. Tổng quan sẽ kiểm tra lại khi kết nối trở lại.'
    : 'Tổng quan sẽ được kiểm tra khi bạn quay lại tab này.';
}

// Counts
const countOf = (status: string) =>
  Number(ops.value?.ordersByStatus.find((s) => s.status.toLowerCase() === status)?.count ?? 0);

const completedCount = computed(() => countOf('completed'));
const cancelledCount = computed(() => countOf('cancelled'));
const activeCount = computed(() => ops.value?.activeOrders ?? 0);

const totalOrdersCount = computed(() => {
  if (!ops.value) return 0;
  const sumStatuses = ops.value.ordersByStatus.reduce((sum, s) => sum + Number(s.count), 0);
  return Math.max(sumStatuses, completedCount.value + activeCount.value + cancelledCount.value);
});

// 4 KPI Cards configuration - clean Console metrics with semantic indicator dots
const kpiCards = computed<{ key: string; label: string; value: number; icon: typeof FileText; tone: ConsoleStatTone }[]>(() => [
  {
    key: 'total',
    label: 'Tổng đơn',
    value: totalOrdersCount.value,
    icon: FileText,
    tone: 'neutral',
  },
  {
    key: 'active',
    label: 'Đang thực hiện',
    value: activeCount.value,
    icon: CirclePlay,
    tone: 'brand',
  },
  {
    key: 'completed',
    label: 'Hoàn thành',
    value: completedCount.value,
    icon: CheckCircle2,
    tone: 'success',
  },
  {
    key: 'cancelled',
    label: 'Đã hủy',
    value: cancelledCount.value,
    icon: CircleX,
    tone: 'danger',
  },
]);

// Attention rows for operational management
interface AttentionRow {
  key: string;
  testId?: string;
  label: string;
  count: number | null;
  note?: string;
  drillDown?: { label: string; to: string };
  links?: { label: string; count: number; to: string }[];
}

const attention = computed<AttentionRow[]>(() => {
  if (!ops.value) return [];
  const support = ops.value.supportByStatus;
  const matchingDrillDown = canReadMatchingQueue.value
    ? {
        note: 'Số trên tổng quan đếm từng yêu cầu đặt lịch (booking); hàng đợi điều phối gộp mỗi lượt nhiều thiết bị thành 1 đơn vị điều phối.',
        drillDown: { label: 'Mở hàng đợi điều phối', to: '/console/matching?bucket=waiting' },
      }
    : {};
  return [
    {
      key: 'matching',
      testId: 'ops-matching',
      label: 'Yêu cầu đang chờ thợ nhận',
      count: ops.value.matchingBookings,
      ...matchingDrillDown,
    },
    {
      key: 'replacements',
      testId: 'ops-replacements',
      label: 'Yêu cầu thay thợ (nằm trong khiếu nại)',
      count: support ? support.replacementOpen + support.replacementInReview : null,
      links: support ? [
        { label: 'Đang mở', count: support.replacementOpen, to: '/console/support?status=open&caseType=technician_replacement' },
        { label: 'Đang xem xét', count: support.replacementInReview, to: '/console/support?status=in_review&caseType=technician_replacement' },
      ] : undefined,
    },
    {
      key: 'support',
      testId: 'ops-support-cases',
      label: 'Khiếu nại & báo cáo đang mở',
      count: support ? support.open + support.inReview : null,
      links: support ? [
        { label: 'Đang mở', count: support.open, to: '/console/support?status=open' },
        { label: 'Đang xem xét', count: support.inReview, to: '/console/support?status=in_review' },
      ] : undefined,
    },
    // 30/12/2026: only a manager reviews cancellations (Boost), so only a manager gets the row, and it opens that tab.
    ...(isServiceManager.value ? [{
      key: 'cancellations',
      testId: 'ops-cancellations',
      label: 'Huỷ đơn chờ xét Boost',
      count: ops.value.pendingCancellations,
      drillDown: { label: 'Mở danh sách chờ xét', to: '/console/cancellations?view=boost' },
    }] : []),
    {
      key: 'no-departure',
      testId: 'ops-no-departure',
      label: 'Tự huỷ vì thợ không xuất phát, 7 ngày qua',
      count: ops.value.noDepartureCancellations7d ?? null,
    },
  ];
});

// Format appointment datetime (e.g. 22/11/2026 14:00)
function formatAppointmentTime(row: DashboardRecentOrder): string {
  const time = row.scheduledAt;
  if (!time) return '—';
  try {
    const d = new Date(time);
    if (Number.isNaN(d.getTime())) return '—';
    return `${vnDateString(d)} ${vnTimeString(d)}`;
  } catch {
    return '—';
  }
}
</script>

<template>
  <div class="mx-auto max-w-7xl space-y-6 pb-12 font-sans">
    <!-- Header -->
    <header v-if="!props.embedded" class="animate-slide-up flex flex-col-reverse justify-between gap-4 sm:flex-row sm:items-center">
      <div class="space-y-1">
        <h1 class="text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
          Tổng quan
        </h1>
        <p class="text-sm text-ink-500">
          Theo dõi tình hình đơn dịch vụ và công việc cần xử lý
        </p>
      </div>

      <!-- Illustration on top right -->
      <AdminDashboardIllustration class="self-end sm:self-center" />
    </header>

    <nav
      v-if="isServiceManager && !props.embedded"
      aria-label="Việc hằng ngày"
      class="grid grid-cols-1 gap-3 sm:grid-cols-2"
      data-testid="dashboard-sm-entry"
    >
      <router-link
        v-if="canOpenSupportDesk"
        to="/console/support"
        class="flex min-h-11 items-center gap-3 rounded-2xl border border-ink-100 bg-white px-4 py-3 text-sm font-semibold text-ink-900 shadow-xs transition-colors hover:border-brand-200 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        data-testid="dashboard-entry-support"
      >
        <Headphones class="size-5 shrink-0 text-brand-600" aria-hidden="true" />
        <span class="flex-1">Xử lý yêu cầu</span>
        <ArrowRight class="size-4 shrink-0 text-ink-400" aria-hidden="true" />
      </router-link>
      <router-link
        to="/console/orders"
        class="flex min-h-11 items-center gap-3 rounded-2xl border border-ink-100 bg-white px-4 py-3 text-sm font-semibold text-ink-900 shadow-xs transition-colors hover:border-brand-200 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        data-testid="dashboard-entry-orders"
      >
        <Search class="size-5 shrink-0 text-brand-600" aria-hidden="true" />
        <span class="flex-1">Tìm đơn sửa chữa</span>
        <ArrowRight class="size-4 shrink-0 text-ink-400" aria-hidden="true" />
      </router-link>
    </nav>

    <!-- Loading Skeleton State -->
    <template v-if="loading && !ops">
      <!-- 4 KPI Skeletons -->
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <ConsoleStatCard
          v-for="kpi in kpiCards"
          :key="'kpi-skel-' + kpi.key"
          :featured="kpi.key === 'total'"
          :label="kpi.label"
          :icon="kpi.icon"
          :tone="kpi.tone"
          loading
        />
      </div>

      <!-- 2 Charts Skeletons -->
      <div class="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs lg:col-span-7">
          <FhSkeleton height="20px" width="40%" class="mb-4" />
          <FhSkeleton height="180px" width="100%" />
        </div>
        <div class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs lg:col-span-5">
          <FhSkeleton height="20px" width="40%" class="mb-4" />
          <FhSkeleton height="180px" width="100%" />
        </div>
      </div>

      <!-- Table Skeleton -->
      <div class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs">
        <FhSkeleton height="20px" width="30%" class="mb-4" />
        <FhSkeleton height="32px" :count="4" class="mt-2" />
      </div>
    </template>

    <!-- Error State -->
    <ConsoleLoadError v-else-if="loadError" :message="loadErrorMessage" class="animate-slide-up" @retry="loadDashboard" />

    <div v-else-if="verificationState === 'paused'" class="rounded-2xl border border-ink-200 bg-white p-6 text-center text-sm text-ink-600" data-testid="dashboard-verification-paused" role="status">
      {{ showOfflineMessage() }}
      <button type="button" class="ml-2 font-semibold text-brand-700 hover:underline" @click="clearPausedAndRetry">Thử lại</button>
    </div>

    <!-- Loaded Dashboard Content -->
    <template v-else-if="ops">
      <!-- B. Bốn thẻ thống kê (4 KPI Cards) -->
      <section
        class="animate-slide-up-delay-1 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
        aria-label="Thống kê tổng quan đơn hàng"
      >
        <ConsoleStatCard
          v-for="kpi in kpiCards"
          :key="kpi.key"
          :featured="kpi.key === 'total'"
          :label="kpi.label"
          :value="kpi.value"
          :icon="kpi.icon"
          :tone="kpi.tone"
        />
      </section>

      <!-- Admin: platform revenue this month (PO 23/12/2026), same source as the "Doanh thu và lợi nhuận" page. -->
      <AdminRevenueStrip v-if="isAdmin" class="animate-slide-up-delay-1" />

      <!-- Middle Section: C. Biến động đơn dịch vụ & D. Tình trạng đơn hàng -->
      <section class="animate-slide-up-delay-2 grid grid-cols-1 gap-5 lg:grid-cols-12" aria-label="Biểu đồ phân tích đơn hàng">
        <!-- C. Biểu đồ đường biến động đơn dịch vụ (7 cols) -->
        <AdminOrderTrendChart
          :order-trend="ops.orderTrend"
          v-model:selected-range="selectedTrendRange"
          class="lg:col-span-7"
        />

        <!-- D. Biểu đồ donut tình trạng đơn hàng (5 cols) -->
        <AdminOrderStatusDonut
          :completed="completedCount"
          :active="activeCount"
          :cancelled="cancelledCount"
          class="lg:col-span-5"
        />
      </section>

      <!-- E. Bảng đơn hàng gần đây -->
      <section
        class="animate-slide-up-delay-3 overflow-hidden rounded-2xl border border-ink-200/90 bg-white shadow-(--shadow-e1) transition-shadow hover:shadow-(--shadow-e2)"
        aria-label="Đơn hàng gần đây"
      >
        <!-- Card Header -->
        <div class="flex items-center justify-between gap-3 border-b border-ink-100 px-5 py-4">
          <div class="flex items-center gap-2">
            <Clock :size="18" :stroke-width="2" class="text-brand-600" aria-hidden="true" />
            <h2 class="text-base font-bold text-ink-900">Đơn hàng gần đây</h2>
          </div>

          <router-link
            to="/console/orders"
            class="group inline-flex items-center gap-1 text-sm font-semibold text-brand-600 transition-colors hover:text-brand-700"
          >
            <span>Xem tất cả</span>
            <ArrowRight
              :size="15"
              :stroke-width="2"
              class="transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </router-link>
        </div>

        <!-- Empty state -->
        <div v-if="recentOrders === undefined" class="px-5 py-12 text-center text-sm text-ink-500" data-testid="recent-orders-unavailable">
          Chưa có dữ liệu đơn hàng gần đây.
        </div>
        <div v-else-if="recentOrders.length === 0" class="px-5 py-12 text-center text-sm text-ink-500">
          Không có đơn hàng gần đây.
        </div>

        <!-- Table Content -->
        <div v-else-if="recentOrders.length > 0" class="overflow-x-auto">
          <table class="w-full text-left text-sm">
            <thead>
              <tr class="border-b border-ink-100 bg-ink-50/70 text-xs font-semibold text-ink-600">
                <th scope="col" class="whitespace-nowrap px-5 py-3">Mã đơn</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3">Dịch vụ</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3">Khách hàng</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3">Kỹ thuật viên</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3">Thời gian hẹn</th>
                <th scope="col" class="whitespace-nowrap px-5 py-3">Trạng thái</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-ink-100">
              <tr
                v-for="row in recentOrders"
                :key="row.id"
                class="transition-colors duration-150 hover:bg-brand-50/25"
              >
                <!-- Mã đơn -->
                <td class="whitespace-nowrap px-5 py-3.5">
                  <router-link
                    :to="`/console/orders/${row.id}`"
                    class="font-num font-semibold text-brand-600 transition-colors hover:text-brand-800 hover:underline"
                  >
                    {{ row.code || '—' }}
                  </router-link>
                </td>

                <!-- Dịch vụ -->
                <td class="px-4 py-3.5 text-ink-900 font-medium max-w-[220px]">
                  <div class="flex items-center gap-2.5">
                    <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-blue-100/80 bg-blue-50/50 p-1 overflow-hidden">
                      <img
                        :src="getServiceArtworkUrl({ name: row.serviceName || undefined })"
                        :alt="row.serviceName || 'Dịch vụ'"
                        class="h-full w-full object-contain select-none pointer-events-none"
                        loading="lazy"
                      />
                    </div>
                    <span class="line-clamp-1 truncate" :title="row.serviceName || ''">
                      {{ row.serviceName || '—' }}
                    </span>
                  </div>
                </td>

                <!-- Khách hàng -->
                <td class="whitespace-nowrap px-4 py-3.5 text-ink-800">
                  {{ row.customerName || '—' }}
                </td>

                <!-- Kỹ thuật viên -->
                <td class="whitespace-nowrap px-4 py-3.5 text-ink-800">
                  {{ row.technicianName || '—' }}
                </td>

                <!-- Thời gian hẹn -->
                <td class="whitespace-nowrap px-4 py-3.5">
                  <div class="flex items-center gap-1.5 text-xs text-ink-700 font-num">
                    <Calendar :size="14" :stroke-width="1.8" class="text-ink-400 shrink-0" aria-hidden="true" />
                    <span>{{ formatAppointmentTime(row) }}</span>
                  </div>
                </td>

                <!-- Trạng thái: Synchronized with FhStatusPill system component -->
                <td class="whitespace-nowrap px-5 py-3.5">
                  <FhStatusPill :status="row.status" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- Cần xử lý (Attention Section) - Retained for Service Manager workflows & test compatibility -->
      <section
        class="overflow-hidden rounded-2xl border border-ink-200/90 bg-white shadow-(--shadow-e1)"
        data-testid="ops-attention"
      >
        <div class="flex items-center justify-between border-b border-ink-100 bg-ink-50/70 px-5 py-3.5">
          <div class="flex items-center gap-2">
            <AlertCircle :size="16" :stroke-width="2" class="text-warning-600" aria-hidden="true" />
            <h2 class="text-sm font-bold text-ink-900">Cần xử lý</h2>
          </div>
        </div>

        <ul class="divide-y divide-ink-100">
          <li v-for="row in attention" :key="row.key" class="space-y-2 px-5 py-3" :data-testid="row.testId">
            <div class="flex items-center gap-3">
              <span class="min-w-0 flex-1 text-xs font-medium text-ink-700 sm:text-sm">{{ row.label }}</span>
              <span
                class="shrink-0 inline-flex min-w-6 items-center justify-center rounded-full px-2 py-0.5 font-num text-xs font-semibold"
                :class="row.count !== null && row.count > 0 ? 'border border-warning-200/80 bg-warning-50 text-warning-700' : 'text-ink-400'"
              >{{ row.count ?? '—' }}</span>
            </div>
            <div v-if="row.drillDown" class="space-y-1.5 pl-2">
              <router-link
                :to="row.drillDown.to"
                data-testid="ops-matching-link"
                class="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-ink-200 px-3 py-1 text-xs font-medium text-brand-700 transition-colors hover:border-brand-300 hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <span>{{ row.drillDown.label }}</span>
                <ArrowRight :size="13" :stroke-width="2" aria-hidden="true" />
              </router-link>
              <p v-if="row.note" class="text-xs text-ink-500" data-testid="ops-matching-scope-note">{{ row.note }}</p>
            </div>
            <div v-if="row.links" class="flex flex-wrap gap-2 pl-2">
              <router-link
                v-for="link in row.links"
                :key="link.to"
                :to="link.to"
                class="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-ink-200 px-3 py-1 text-xs text-ink-700 transition-colors hover:border-brand-300 hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <span>{{ link.label }}</span>
                <span class="font-num font-semibold">{{ link.count }}</span>
              </router-link>
            </div>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
