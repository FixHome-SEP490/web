<script setup lang="ts">
import { computed, getCurrentInstance, onMounted, onUnmounted, ref, watch, type Component } from 'vue';
import type { Router } from 'vue-router';
import {
  AlertCircle,
  BarChart3,
  Briefcase,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Droplets,
  Eye,
  FileCheck,
  Layers,
  ListOrdered,
  Package,
  RotateCcw,
  RotateCw,
  Search,
  User,
  UserPlus,
  Wrench,
} from 'lucide-vue-next';
import { FhButton, FhSkeleton } from '../../components';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleStatCard from '../../components/console/ConsoleStatCard.vue';
import ConsoleTitleArtwork from '../../components/console/ConsoleTitleArtwork.vue';
import ConsoleMoreMenu from '../../components/console/ConsoleMoreMenu.vue';
import ConsoleMenuItem from '../../components/console/ConsoleMenuItem.vue';
import WarrantyDecisionModal, { type WarrantyDecisionMode } from '../../components/console/WarrantyDecisionModal.vue';
import {
  WARRANTY_QUEUE_VIEWS,
  warrantyManagerApi,
  type StaffWarrantyClaim,
  type TechnicianWarrantyStat,
  type WarrantyQueueCounts,
  type WarrantyQueueView,
} from '../../api/warranty-claims.api';
import { useAuthStore } from '../../stores/auth';
import { getHttpStatus } from '../../api/client';
import { formatDateTimeVN } from '../../utils/formatters';
import {
  declineReviewCopy,
  managerClaimDisplayMeta,
  managerNeedsActionReason,
  managerWaitLabel,
  warrantyClaimStatusMeta,
  warrantyClaimToneClasses,
  type WarrantyClaimStatus,
} from '../../utils/warranty-claim';
import { getSupportErrorMessage } from './support-cases.utils';
import { useLiveOrderRefresh } from '../../composables/useLiveOrderRefresh';
import { useQueryChoice, useQueryState } from '../../composables/useQueryState';
import { pageItems } from '../../utils/pagination';
import { getServiceArtworkUrl } from '../../utils/service-presentation';

const authStore = useAuthStore();
const canDecide = computed(() => authStore.userRole === 'SERVICE_MANAGER' && authStore.hasPermission('support:resolve'));
const canReadConsole = computed(() => ['SERVICE_MANAGER', 'ADMIN'].includes(authStore.userRole ?? '') && authStore.hasPermission('support:read_all'));
const sessionKey = computed(() => `${authStore.user?.id ?? ''}:${authStore.userRole ?? ''}:${authStore.token ?? ''}:${[...authStore.permissions].sort().join(',')}`);

const tab = ref<'queue' | 'rates'>('queue');
const claims = ref<StaffWarrantyClaim[]>([]);
const loading = ref(true);
const error = ref('');
const actionError = ref('');
const notice = ref('');
const page = ref(1);
const limit = 10;
const total = ref(0);
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / limit)));
const statusFilter = ref<WarrantyClaimStatus | ''>('');
const searchQuery = ref('');
const reviewOnly = ref(false);

/**
 * SM UAT L05: the queue view and the technician filter live in the address (?view=, ?technicianId=), so a
 * deep link (the technician drawer links here with ?technicianId=<uuid>), a reload and back/forward land on
 * the same list. "Tất cả" (newest first) is the default and is left out of the address.
 */
const view = useQueryChoice<WarrantyQueueView>('view', WARRANTY_QUEUE_VIEWS, 'all');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const technicianId = useQueryState<string>(
  'technicianId',
  (raw) => {
    const value = (raw ?? '').trim();
    return UUID_RE.test(value) ? value : '';
  },
  (value) => value || undefined,
);
// An unknown ?view or a malformed ?technicianId (typo, old link) is ignored above; drop it from the address too, so the
// link the manager copies next is clean.
const pageRouter = getCurrentInstance()?.appContext.config.globalProperties.$router as Router | undefined;
onMounted(() => {
  if (!pageRouter?.currentRoute) return;
  const query = { ...pageRouter.currentRoute.value.query };
  const rawView = typeof query.view === 'string' ? query.view : undefined;
  const rawTech = typeof query.technicianId === 'string' ? query.technicianId : undefined;
  let changed = false;
  if (rawView !== undefined && !(WARRANTY_QUEUE_VIEWS as readonly string[]).includes(rawView)) { delete query.view; changed = true; }
  if (rawTech !== undefined && !UUID_RE.test(rawTech.trim())) { delete query.technicianId; changed = true; }
  if (changed) void pageRouter.replace({ query }).catch(() => undefined);
});
/** Names learnt from the rates tab, the rows and the stats; the address only carries the id. */
const technicianNames = ref<Record<string, string>>({});
const technicianFilter = computed<{ id: string; name: string | null } | null>(() => {
  const id = technicianId.value;
  if (!id) return null;
  const name = technicianNames.value[id]
    ?? claims.value.find((row) => row.technician?.id === id)?.technician?.fullName
    ?? stats.value.find((row) => row.technicianId === id)?.fullName
    ?? null;
  return { id, name };
});
const technicianChipLabel = computed(() => technicianFilter.value?.name ?? 'Kỹ thuật viên đã chọn');

/** Counts of the four views from the server, in the current search and filters; null = unknown (never 0). */
const counts = ref<WarrantyQueueCounts | null>(null);
/** The search and filters the counts above were counted in, and those of the read in flight. */
const countsScope = ref<string | null>(null);
const requestedScope = ref<string | null>(null);
const artworkErrors = ref<Record<string, boolean>>({});
function onArtworkError(id: string) {
  artworkErrors.value[id] = true;
}

const modalClaim = ref<StaffWarrantyClaim | null>(null);
const modalMode = ref<WarrantyDecisionMode | null>(null);
watch(canDecide, (allowed) => { if (!allowed) { modalClaim.value = null; modalMode.value = null; } });

const stats = ref<TechnicianWarrantyStat[]>([]);
const statsLoading = ref(false);
const statsError = ref('');
const windowDays = ref(90);
const statsSearchQuery = ref('');
const statsPage = ref(1);
const statsLimit = ref(8);

const pad = (n: number) => String(n).padStart(2, '0');
const todayDate = new Date();
const todayIso = `${todayDate.getFullYear()}-${pad(todayDate.getMonth() + 1)}-${pad(todayDate.getDate())}`;

const customDateFrom = ref(
  (() => {
    const d = new Date(Date.now() - 90 * 86_400_000);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  })(),
);
const customDateTo = ref(todayIso);
const isCustomDateActive = ref(false);
const isDatePickerOpen = ref(false);
const datePickerRef = ref<HTMLElement | null>(null);

function formatIsoToVN(iso: string): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

const windowDateRangeText = computed(() => {
  if (isCustomDateActive.value && customDateFrom.value && customDateTo.value) {
    return `${formatIsoToVN(customDateFrom.value)} – ${formatIsoToVN(customDateTo.value)}`;
  }
  const end = new Date();
  const start = new Date(Date.now() - windowDays.value * 86_400_000);
  const fmt = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  return `${fmt(start)} – ${fmt(end)}`;
});

function selectDatePreset(days: number) {
  windowDays.value = days;
  isCustomDateActive.value = false;
  const start = new Date(Date.now() - days * 86_400_000);
  customDateFrom.value = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  customDateTo.value = todayIso;
  isDatePickerOpen.value = false;
  void loadStats();
}

function applyCustomDate() {
  if (!customDateFrom.value || !customDateTo.value) return;
  const start = new Date(customDateFrom.value);
  const end = new Date(customDateTo.value);
  if (start > end) {
    const temp = customDateFrom.value;
    customDateFrom.value = customDateTo.value;
    customDateTo.value = temp;
  }
  const s = new Date(customDateFrom.value);
  const e = new Date(customDateTo.value);
  const diffDays = Math.max(7, Math.min(365, Math.round((e.getTime() - s.getTime()) / 86_400_000))) || 7;
  windowDays.value = diffDays;
  isCustomDateActive.value = true;
  isDatePickerOpen.value = false;
  void loadStats();
}

function resetDateFilter() {
  selectDatePreset(90);
}

function onDocumentClick(e: MouseEvent) {
  if (isDatePickerOpen.value && datePickerRef.value && !datePickerRef.value.contains(e.target as Node)) {
    isDatePickerOpen.value = false;
  }
}

const totalTechCount = computed(() => stats.value.length);
const techWithClaimsCount = computed(() => stats.value.filter((s) => s.claims > 0).length);
const techWithClaimsPct = computed(() =>
  stats.value.length > 0 ? Math.round((techWithClaimsCount.value / stats.value.length) * 100) : 0,
);
const overallClaimRatePct = computed(() => {
  // Same basis as each row: orders that got a claim over orders under warranty, so the card can never read above 100%.
  const totalClaimed = stats.value.reduce((sum, s) => sum + Math.min(s.claimedOrders ?? s.claims, s.ordersWithWarranty), 0);
  const totalOrders = stats.value.reduce((sum, s) => sum + s.ordersWithWarranty, 0);
  if (totalOrders > 0) return Math.round((totalClaimed / totalOrders) * 100);
  if (!stats.value.length) return 0;
  const validRates = stats.value.map((s) => s.claimRate).filter((r): r is number => r !== null);
  if (!validRates.length) return 0;
  return Math.round((validRates.reduce((a, b) => a + b, 0) / validRates.length) * 100);
});

const filteredStats = computed(() => {
  let list = stats.value;
  const q = statsSearchQuery.value.trim().toLowerCase();
  if (q) {
    list = list.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.technicianId.toLowerCase().includes(q),
    );
  }
  return list;
});

const statsTotalPages = computed(() => Math.max(1, Math.ceil(filteredStats.value.length / statsLimit.value)));
const pagedStats = computed(() => {
  const start = (statsPage.value - 1) * statsLimit.value;
  return filteredStats.value.slice(start, start + statsLimit.value);
});
const statsPageFrom = computed(() => (filteredStats.value.length === 0 ? 0 : (statsPage.value - 1) * statsLimit.value + 1));
const statsPageTo = computed(() => Math.min(statsPage.value * statsLimit.value, filteredStats.value.length));
const statsPaginationItems = computed(() => pageItems(statsPage.value, statsTotalPages.value));

function filterQueueByTech(id: string, name: string) {
  technicianNames.value = { ...technicianNames.value, [id]: name };
  tab.value = 'queue';
  technicianId.value = id;
}

function clearTechnicianFilter() {
  technicianId.value = '';
}

watch([statsSearchQuery, windowDays, statsLimit], () => {
  statsPage.value = 1;
});

let latestRequest = 0;
let activeController: AbortController | null = null;
let statsController: AbortController | null = null;
let statsGeneration = 0;
let searchTimer: ReturnType<typeof setTimeout> | null = null;

function clearSessionData(message = '') {
  latestRequest++;
  statsGeneration++;
  activeController?.abort();
  statsController?.abort();
  activeController = null;
  statsController = null;
  claims.value = [];
  total.value = 0;
  counts.value = null;
  countsScope.value = null;
  stats.value = [];
  statsError.value = message;
  error.value = message;
  modalClaim.value = null;
  modalMode.value = null;
  actionError.value = '';
  notice.value = '';
  loading.value = false;
  statsLoading.value = false;
}

async function loadQueue(quiet = false) {
  if (!canReadConsole.value || !authStore.token) {
    clearSessionData('Bạn không có quyền xem yêu cầu bảo hành.');
    return;
  }
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const token = authStore.token;
  const requestId = ++latestRequest;
  const scope = queueScopeKey.value;
  requestedScope.value = scope;
  if (!quiet) loading.value = true;
  error.value = '';
  try {
    const result = await warrantyManagerApi.listQueue({
      page: page.value,
      limit,
      // "Tất cả" is the server default and is left out: an older server rejects a parameter it does
      // not know (forbidNonWhitelisted), so the default queue still loads before the L05 backend ships.
      view: view.value === 'all' ? undefined : view.value,
      // Same filter as view=needs_action on the L05 backend (which ships before this page). An older server would still
      // refuse the request because view is sent too, so this is not a fallback.
      needsAction: view.value === 'needs_action' || undefined,
      status: statusFilter.value || undefined,
      declineReview: reviewOnly.value ? 'pending' : undefined,
      technicianId: technicianId.value || undefined,
      search: searchQuery.value.trim().slice(0, 100) || undefined,
    }, { accessToken: token, signal: controller.signal });
    if (requestId !== latestRequest) return;
    claims.value = result.data;
    total.value = result.meta.total;
    counts.value = result.meta.counts;
    countsScope.value = scope;
  } catch (reason) {
    if (requestId !== latestRequest) return;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) clearSessionData('Bạn không có quyền xem yêu cầu bảo hành.');
    else {
      claims.value = [];
      total.value = 0;
      counts.value = null;
      countsScope.value = null;
      error.value = getSupportErrorMessage(reason, 'Không thể tải danh sách yêu cầu bảo hành. Vui lòng thử lại.');
      modalClaim.value = null;
      modalMode.value = null;
    }
  } finally {
    if (requestId === latestRequest) loading.value = false;
  }
}

async function loadStats() {
  statsController?.abort();
  const controller = new AbortController();
  statsController = controller;
  const generation = ++statsGeneration;
  const token = authStore.token;
  const session = sessionKey.value;
  if (!canReadConsole.value || !token) {
    stats.value = [];
    statsLoading.value = false;
    statsError.value = 'Bạn không có quyền xem thống kê bảo hành.';
    return;
  }
  statsLoading.value = true;
  statsError.value = '';
  try {
    const rows = await warrantyManagerApi.technicianStats(windowDays.value, { accessToken: token, signal: controller.signal });
    if (generation !== statsGeneration || session !== sessionKey.value || controller.signal.aborted) return;
    stats.value = rows;
  } catch (reason) {
    if (generation !== statsGeneration || session !== sessionKey.value || controller.signal.aborted) return;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) {
      clearSessionData('Bạn không có quyền xem thống kê bảo hành.');
      return;
    }
    stats.value = [];
    statsError.value = getSupportErrorMessage(reason, 'Không thể tải thống kê tỷ lệ bảo hành. Vui lòng thử lại.');
  } finally {
    if (generation === statsGeneration && session === sessionKey.value) statsLoading.value = false;
  }
}

async function openModal(claim: StaffWarrantyClaim, mode: WarrantyDecisionMode) {
  notice.value = '';
  actionError.value = '';
  modalClaim.value = claim;
  modalMode.value = mode;
}

function onDone(updated: StaffWarrantyClaim) {
  const index = claims.value.findIndex((c) => c.id === updated.id);
  if (index >= 0) claims.value[index] = updated;
  modalClaim.value = null;
  modalMode.value = null;
  notice.value = 'Đã ghi nhận quyết định của bạn.';
  void loadQueue();
}

const pct = (value: number | null) => (value === null ? '—' : `${Math.round(value * 100)}%`);
const meta = (claim: StaffWarrantyClaim) => managerClaimDisplayMeta(claim);
/** What the wait is for and since when it started ("Chờ xét thợ không đến · 3 giờ"); see managerWaitLabel. */
const waitedLabel = (claim: StaffWarrantyClaim) => managerWaitLabel(claim);
const closed = (claim: StaffWarrantyClaim) => ['resolved', 'rejected'].includes(claim.status);
/** After a handover the reason may be an earlier technician's: the claim page says whose, and is the place to judge it. */
const handedOver = (claim: StaffWarrantyClaim) => (claim.handoverCount ?? 0) > 0;
/** The review button says what is judged: a refusal, a missed response or a no-show. */
function reviewButtonLabel(claim: StaffWarrantyClaim): string {
  return declineReviewCopy(claim).button;
}
const CLOSABLE_STATUSES = ['in_progress', 'awaiting_customer', 'disputed'];
/**
 * SM UAT L05-S2: the primary "Đóng yêu cầu" follows the same rule as the label and the count. A claim
 * waiting for the customer is closed from the row only when the server says it waits for the manager
 * (customer agreed, not yet closed); an older server sends no rule, so the row keeps the button it always had.
 */
function closeIsPrimary(claim: StaffWarrantyClaim): boolean {
  if (!CLOSABLE_STATUSES.includes(claim.status)) return false;
  if (claim.status !== 'awaiting_customer' || claim.needsActionReason === undefined) return true;
  return claim.needsAction === true || managerNeedsActionReason(claim) === 'customer_agreed';
}
/** Closing stays possible from the more menu when it is not the row's main action. */
const closeInMenu = (claim: StaffWarrantyClaim) => CLOSABLE_STATUSES.includes(claim.status) && !closeIsPrimary(claim);

const viewCards: { key: WarrantyQueueView; label: string; hint: string; icon: Component }[] = [
  { key: 'all', label: 'Tất cả', hint: 'Mới gửi trước', icon: ListOrdered },
  { key: 'needs_action', label: 'Cần SM xử lý', hint: 'Chờ lâu nhất trước', icon: AlertCircle },
  { key: 'following', label: 'Đang theo dõi', hint: 'Đang xử lý, chưa cần SM', icon: Clock },
  { key: 'closed', label: 'Đã kết thúc', hint: 'Mới kết thúc trước', icon: CheckCircle2 },
];
const viewLabel = computed(() => viewCards.find((card) => card.key === view.value)?.label ?? 'Tất cả');
/** Search and filters the counts depend on (not the view, not the page). */
const queueScopeKey = computed(() => JSON.stringify([
  statusFilter.value, reviewOnly.value, technicianId.value, searchQuery.value.trim().slice(0, 100),
]));
/** Placeholder while the counts of the requested scope are not known yet; kept while only the view or page changes. */
const countsLoading = computed(() => loading.value && (counts.value === null || countsScope.value !== requestedScope.value));
function cardValue(key: WarrantyQueueView): string | number {
  return counts.value ? counts.value[key] : '—';
}
function cardSublabel(hint: string): string {
  return counts.value || countsLoading.value ? hint : 'Chưa có số liệu';
}
function selectView(next: WarrantyQueueView) {
  view.value = next;
}

const statusOptions = Object.entries(warrantyClaimStatusMeta) as [WarrantyClaimStatus, { label: string }][];

const hasQueueFilters = computed(() => Boolean(statusFilter.value || technicianId.value || searchQuery.value || reviewOnly.value));
const resetQueueFilters = () => {
  statusFilter.value = '';
  technicianId.value = '';
  searchQuery.value = '';
  reviewOnly.value = false;
};

const filteredClaims = computed(() => claims.value);

const pageFrom = computed(() => (total.value === 0 ? 0 : (page.value - 1) * limit + 1));
const pageTo = computed(() => Math.min(page.value * limit, total.value));
const paginationItems = computed(() => pageItems(page.value, totalPages.value));

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return '—';
  const parts = name.trim().split(/\s+/u);
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

function getServiceIcon(name?: string | null): Component {
  const s = (name || '').toLowerCase();
  if (s.includes('lắp') || s.includes('thay') || s.includes('thiết bị')) return Package;
  if (s.includes('vệ sinh')) return Layers;
  if (s.includes('nước') || s.includes('vòi') || s.includes('ống') || s.includes('bơm')) return Droplets;
  return Wrench;
}

function statusBadgeIcon(claim: StaffWarrantyClaim): Component {
  if (claim.declineReview === 'pending') return Clock;
  if (claim.status === 'resolved') return CheckCircle2;
  if (claim.status === 'rejected') return AlertCircle;
  if (claim.status === 'awaiting_customer') return claim.customerResponse === 'agreed' ? CheckCircle2 : Clock;
  if (claim.status === 'inspected') return FileCheck;
  if (claim.status === 'submitted') return claim.technician ? Clock : UserPlus;
  if (claim.status === 'in_progress') return Wrench;
  return Clock;
}

// Any change of view or filter starts again at page 1 (also when back/forward brings another view).
watch([statusFilter, reviewOnly, view, technicianId], () => {
  if (page.value !== 1) page.value = 1;
  else void loadQueue();
});
watch(searchQuery, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (page.value !== 1) page.value = 1;
    else void loadQueue();
  }, 300);
});
watch(page, () => void loadQueue());
watch(sessionKey, () => {
  clearSessionData();
  if (canReadConsole.value && authStore.token) {
    if (tab.value === 'rates') void loadStats();
    else void loadQueue();
  }
}, { flush: 'pre' });
watch(tab, (next) => {
  if (next === 'rates' && !stats.value.length && !statsLoading.value) void loadStats();
});
watch(windowDays, () => void loadStats());
onMounted(() => {
  void loadQueue();
  if (typeof window !== 'undefined') {
    window.addEventListener('click', onDocumentClick);
  }
});
onUnmounted(() => {
  latestRequest++;
  statsGeneration++;
  activeController?.abort();
  statsController?.abort();
  modalClaim.value = null;
  modalMode.value = null;
  if (searchTimer) clearTimeout(searchTimer);
  if (typeof window !== 'undefined') {
    window.removeEventListener('click', onDocumentClick);
  }
});
useLiveOrderRefresh(['warranty'], () => { if (tab.value === 'queue') void loadQueue(true); });
</script>

<template>
  <div class="w-full space-y-5 pb-12">
    <!-- Header Section (Matching Demo UI) -->
    <div class="animate-slide-up flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-3.5">
        <ConsoleTitleArtwork src="/images/ui/console-warranty.png" />
        <div>
          <!-- Title without count badge as requested -->
          <div class="flex items-center gap-2.5">
            <h1 class="text-2xl font-bold tracking-tight text-ink-900">Yêu cầu bảo hành</h1>
            <span
              v-if="tab === 'rates'"
              class="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 border border-blue-200/50"
            >
              Tỷ lệ theo kỹ thuật viên
            </span>
          </div>
          <p class="mt-0.5 text-xs sm:text-sm text-ink-500">
            {{ tab === 'rates' ? 'Thống kê và theo dõi tỷ lệ xử lý yêu cầu bảo hành của từng kỹ thuật viên' : 'Quản lý các yêu cầu bảo hành từ khách hàng và theo dõi quá trình xử lý.' }}
          </p>
        </div>
      </div>

      <div class="flex items-center gap-3">
        <!-- Read-only badge for Admin -->
        <span
          v-if="!canDecide"
          class="whitespace-nowrap rounded-full border border-ink-200 bg-white px-3.5 py-1 text-xs font-medium text-ink-600 shadow-2xs"
          title="Phân công, duyệt, từ chối và đóng yêu cầu do quản lý dịch vụ thực hiện."
          data-testid="warranty-read-only"
        >
          Chế độ chỉ đọc
        </span>
      </div>
    </div>

    <!-- 2 Tabs Navigation: Hàng đợi & Tỷ lệ theo kỹ thuật viên -->
    <div class="animate-slide-up-delay-1 border-b border-ink-200/80">
      <div class="flex gap-8 overflow-x-auto scrollbar-none" role="tablist" aria-label="Phân loại bảo hành">
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'queue'"
          class="-mb-px flex shrink-0 items-center gap-2 border-b-2 py-3 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          :class="tab === 'queue' ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:border-ink-300 hover:text-ink-800'"
          @click="tab = 'queue'"
        >
          <ListOrdered :size="16" />
          <span>Hàng đợi</span>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'rates'"
          class="-mb-px flex shrink-0 items-center gap-2 border-b-2 py-3 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          :class="tab === 'rates' ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:border-ink-300 hover:text-ink-800'"
          @click="tab = 'rates'"
        >
          <BarChart3 :size="16" />
          <span>Tỷ lệ theo kỹ thuật viên</span>
        </button>
      </div>
    </div>

    <!-- Notification alerts -->
    <Transition name="fh-fade-slide">
      <div v-if="notice" role="status" class="flex items-center gap-2 rounded-xl border border-success-200 bg-success-50 px-4 py-3 text-sm text-success-800">
        <CheckCircle2 :size="16" aria-hidden="true" />
        <span>{{ notice }}</span>
      </div>
    </Transition>
    <Transition name="fh-fade-slide">
      <div v-if="actionError" role="alert" class="rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-800">
        {{ actionError }}
      </div>
    </Transition>

    <!-- TAB 1: HÀNG ĐỢI -->
    <template v-if="tab === 'queue'">
      <!-- SM UAT L05: four views with server counts in the current search and filters (before paging) -->
      <section
        class="animate-slide-up-delay-1 grid grid-cols-2 gap-3 lg:grid-cols-4"
        aria-label="Nhóm yêu cầu bảo hành"
        data-testid="warranty-view-cards"
      >
        <ConsoleStatCard
          v-for="card in viewCards"
          :key="card.key"
          compact
          interactive
          :active="view === card.key"
          :loading="countsLoading"
          :label="card.label"
          :value="cardValue(card.key)"
          :sublabel="cardSublabel(card.hint)"
          :icon="card.icon"
          :data-testid="`warranty-view-${card.key}`"
          @click="selectView(card.key)"
        />
      </section>

      <!-- Toolbar: Filters, Search & Refresh Button -->
      <div class="animate-slide-up-delay-1 relative z-20 rounded-2xl border border-ink-100 bg-white p-3.5 shadow-xs space-y-2.5">
        <div class="flex flex-wrap items-center gap-3">
          <!-- Filter 1: Status Dropdown -->
          <div class="relative shrink-0 min-w-[170px]">
            <select
              v-model="statusFilter"
              class="w-full appearance-none rounded-xl border border-ink-200 bg-white py-2 pl-3.5 pr-8 text-sm text-ink-900 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer transition-colors"
              aria-label="Trạng thái"
            >
              <option value="">Tất cả trạng thái</option>
              <option v-for="[value, item] in statusOptions" :key="value" :value="value">{{ item.label }}</option>
            </select>
            <ChevronDown :size="14" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400" />
          </div>

          <button
            v-if="technicianFilter"
            type="button"
            class="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            :aria-label="`Bỏ lọc ${technicianChipLabel}`"
            data-testid="warranty-technician-chip"
            @click="clearTechnicianFilter"
          >
            Kỹ thuật viên: {{ technicianChipLabel }}
            <span aria-hidden="true">×</span>
          </button>

          <!-- Filter 3: Search Input -->
          <div class="relative flex-1 min-w-[240px]">
            <input
              v-model="searchQuery"
              type="search"
              placeholder="Tìm theo mã đơn, khách hàng, kỹ thuật viên..."
              class="w-full rounded-xl border border-ink-200 bg-white py-2 pl-9 pr-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 transition-colors"
            />
            <Search :size="15" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
          </div>

          <!-- Filter 4: Refresh Button -->
          <button
            type="button"
            class="inline-flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-xl border border-ink-200 bg-white text-ink-600 transition-colors hover:bg-ink-50 hover:text-ink-900 focus:outline-none focus:ring-1 focus:ring-brand-500"
            title="Làm mới"
            :disabled="loading"
            @click="loadQueue()"
          >
            <RotateCw :size="15" :class="{ 'animate-spin': loading }" />
          </button>
        </div>

        <!-- Special Manager Filter Checkboxes & Reset -->
        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-ink-100/70 pt-2 text-xs text-ink-600">
          <div class="flex flex-wrap items-center gap-4">
            <label class="flex cursor-pointer items-center gap-2 whitespace-nowrap text-ink-700 hover:text-ink-900 select-none">
              <input v-model="reviewOnly" type="checkbox" class="h-4 w-4 rounded accent-brand-600" data-testid="decline-review-filter" />
              <span>Chờ xét thợ từ chối, không phản hồi hoặc không đến</span>
            </label>
          </div>
          <button
            v-if="hasQueueFilters"
            type="button"
            class="inline-flex items-center gap-1 font-medium text-ink-500 hover:text-brand-600 transition-colors"
            @click="resetQueueFilters"
          >
            <RotateCcw :size="12" />
            <span>Đặt lại bộ lọc</span>
          </button>
        </div>
      </div>

      <!-- Main Table Container -->
      <div class="animate-slide-up-delay-2 relative z-10 rounded-2xl border border-ink-100 bg-white shadow-xs overflow-hidden">
        <ConsoleLoadError v-if="error" :message="error" class="p-6" @retry="loadQueue()" />
        <template v-else>
          <div class="overflow-x-auto overscroll-x-contain">
            <!-- The action column holds the widest review button and the menu; a narrower screen scrolls the table instead of overlapping it. -->
            <table class="w-full min-w-[1040px] table-fixed text-left text-sm">
              <thead>
                <tr class="border-b border-ink-100 bg-slate-50/70 text-xs font-semibold text-ink-600">
                  <th scope="col" class="w-[19%] px-2.5 py-3 pl-3 sm:pl-4">Mã đơn</th>
                  <th scope="col" class="w-[12.8%] px-2 py-3">Hạng mục</th>
                  <th scope="col" class="w-[16.4%] px-2 py-3">Trạng thái</th>
                  <th scope="col" class="w-[12.4%] px-2 py-3">Kỹ thuật viên</th>
                  <th scope="col" class="w-[10.8%] px-2 py-3">Khách hàng</th>
                  <th scope="col" class="w-[10.5%] px-2 py-3">Thời gian</th>
                  <th scope="col" class="w-[18.1%] px-2 py-3 pr-3 sm:pr-4 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-ink-100">
                <!-- Loading Skeleton -->
                <template v-if="loading && !claims.length">
                  <tr v-for="n in 6" :key="`queue-skel-${n}`" aria-busy="true">
                    <td class="px-2.5 py-3 pl-3 sm:pl-4">
                      <FhSkeleton width="92px" height="14px" />
                    </td>
                    <td class="px-2 py-3">
                      <div class="flex items-center gap-2">
                        <div class="h-7.5 w-7.5 shrink-0 animate-pulse rounded-lg bg-ink-200/70" />
                        <FhSkeleton width="72%" height="14px" />
                      </div>
                    </td>
                    <td class="px-2 py-3">
                      <FhSkeleton width="108px" height="22px" rounded="full" />
                    </td>
                    <td class="px-2 py-3">
                      <div class="flex items-center gap-1.5">
                        <div class="h-6 w-6 shrink-0 animate-pulse rounded-full bg-ink-200/70" />
                        <FhSkeleton width="68%" height="14px" />
                      </div>
                    </td>
                    <td class="px-2 py-3">
                      <FhSkeleton width="74%" height="14px" />
                    </td>
                    <td class="px-2 py-3">
                      <FhSkeleton width="88px" height="13px" />
                    </td>
                    <td class="px-2 py-3 pr-3 sm:pr-4 text-right">
                      <div class="ml-auto h-7 w-7 animate-pulse rounded-lg bg-ink-200/70" />
                    </td>
                  </tr>
                </template>

                <!-- Empty state -->
                <tr v-else-if="!filteredClaims.length">
                  <td colspan="7" class="px-5 py-12 text-center text-sm text-ink-500">
                    {{ view === 'all' ? 'Không có yêu cầu bảo hành.' : `Không có yêu cầu bảo hành trong mục “${viewLabel}”.` }}
                  </td>
                </tr>

                <!-- Data rows -->
                <tr
                  v-for="row in filteredClaims"
                  :key="row.id"
                  class="transition-colors hover:bg-slate-50/70 cursor-pointer"
                  @click="$router.push(`/console/warranty/${row.id}`)"
                >
                  <!-- 1. Mã yêu cầu -->
                  <td class="px-2.5 py-2.5 pl-3 sm:pl-4" @click.stop>
                    <router-link
                      :to="`/console/warranty/${row.id}`"
                      class="font-num text-xs sm:text-[13px] font-semibold text-brand-600 hover:text-brand-700 hover:underline block break-all"
                      :title="'#' + (row.order.code || row.id)"
                    >
                      #{{ row.order.code || row.id.slice(0, 8) }}
                    </router-link>
                  </td>

                  <!-- 2. Hạng mục (Đồng bộ artwork dịch vụ 3D chuẩn FixHome) -->
                  <td class="px-2 py-2.5">
                    <div class="flex items-center gap-2 min-w-0">
                      <div
                        class="flex h-7.5 w-7.5 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-blue-100/80 bg-blue-50/50 p-0.5"
                      >
                        <img
                          v-if="!artworkErrors[row.id]"
                          :src="getServiceArtworkUrl({ name: row.order.serviceName })"
                          :alt="row.order.serviceName || 'Dịch vụ'"
                          class="h-full w-full object-contain select-none pointer-events-none"
                          loading="lazy"
                          @error="onArtworkError(row.id)"
                        />
                        <component
                          v-else
                          :is="getServiceIcon(row.order.serviceName)"
                          :size="15"
                          class="text-brand-600"
                          aria-hidden="true"
                        />
                      </div>
                      <div class="min-w-0 flex-1">
                        <div class="truncate text-xs sm:text-[13px] font-medium text-ink-900" :title="row.order.serviceName">
                          {{ row.order.serviceName || 'Bảo hành dịch vụ' }}
                        </div>
                      </div>
                    </div>
                  </td>

                  <!-- 3. Trạng thái -->
                  <td class="px-2 py-2.5">
                    <div class="flex flex-col items-start gap-1 min-w-0">
                      <span
                        class="inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap"
                        :class="warrantyClaimToneClasses[meta(row).tone]"
                      >
                        <component :is="statusBadgeIcon(row)" :size="11" class="shrink-0" />
                        <span class="truncate">{{ meta(row).label }}</span>
                      </span>
                      <div v-if="row.submittedAfterExpiry || row.autoApproved" class="flex flex-wrap items-center gap-1">
                        <span
                          v-if="row.submittedAfterExpiry"
                          class="inline-flex items-center rounded-full border border-warning-200/60 bg-warning-50 px-1.5 py-0.2 text-[10px] font-medium text-warning-700 whitespace-nowrap"
                        >
                          Gửi sau hạn
                        </span>
                        <span
                          v-if="row.autoApproved"
                          class="inline-flex items-center rounded-full bg-ink-100 px-1.5 py-0.2 text-[10px] font-medium text-ink-600 whitespace-nowrap"
                        >
                          Tự động duyệt
                        </span>
                      </div>
                    </div>
                  </td>

                  <!-- 4. Kỹ thuật viên -->
                  <td class="px-2 py-2.5">
                    <div class="flex items-center gap-1.5 min-w-0">
                      <div class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold text-slate-700 overflow-hidden ring-1 ring-slate-300/50">
                        <span>{{ getInitials(row.technician?.fullName) }}</span>
                      </div>
                      <div class="min-w-0 flex-1">
                        <span class="block truncate text-xs sm:text-[13px] font-medium text-ink-800" :title="row.technician?.fullName">
                          {{ row.technician?.fullName || '—' }}
                        </span>
                      </div>
                    </div>
                  </td>

                  <!-- 5. Khách hàng -->
                  <td class="px-2 py-2.5">
                    <div class="flex items-center gap-1.5 min-w-0 text-xs sm:text-[13px] text-ink-800">
                      <User :size="12" class="text-ink-400 shrink-0" />
                      <div class="min-w-0 flex-1">
                        <span class="block truncate font-medium text-ink-800" :title="row.order.customerName">
                          {{ row.order.customerName }}
                        </span>
                      </div>
                    </div>
                  </td>

                  <!-- 6. Thời gian -->
                  <td class="px-2 py-2.5">
                    <div class="flex items-center gap-1 text-xs font-num text-ink-600" :title="formatDateTimeVN(row.submittedAt)">
                      <Clock :size="12" class="text-ink-400 shrink-0 hidden sm:inline" />
                      <span>{{ formatDateTimeVN(row.submittedAt) }}</span>
                    </div>
                    <span
                      v-if="row.needsAction && waitedLabel(row)"
                      class="mt-1 inline-block max-w-full rounded-lg bg-warning-50 px-2 py-0.5 text-[11px] font-medium leading-snug text-warning-700"
                      :title="row.needsActionSince ? `Bắt đầu chờ lúc ${formatDateTimeVN(row.needsActionSince)}` : 'Tính từ lúc khách gửi yêu cầu'"
                      data-testid="wait-chip"
                    >{{ waitedLabel(row) }}</span>
                  </td>

                  <!-- 7. Thao tác -->
                  <td class="px-2 py-2.5 pr-3 sm:pr-4 text-right whitespace-nowrap" @click.stop>
                    <div class="flex items-center justify-end gap-1">
                      <!-- Decision buttons for Service Manager -->
                      <template v-if="canDecide && (!closed(row) || (row.declineReview === 'pending' && handedOver(row)))">
                        <FhButton
                          v-if="row.declineReview === 'pending'"
                          variant="primary"
                          size="sm"
                          class="!px-2 !py-1 text-xs shrink-0"
                          @click="handedOver(row) ? $router.push(`/console/warranty/${row.id}`) : openModal(row, 'review')"
                        >
                          <span>{{ reviewButtonLabel(row) }}</span>
                        </FhButton>
                        <FhButton
                          v-else-if="row.status === 'inspected'"
                          variant="primary"
                          size="sm"
                          class="!px-2 !py-1 text-xs shrink-0"
                          @click="openModal(row, 'approve')"
                        >
                          <span>Duyệt kết luận</span>
                        </FhButton>
                        <FhButton
                          v-else-if="closeIsPrimary(row)"
                          variant="primary"
                          size="sm"
                          class="!px-2 !py-1 text-xs shrink-0"
                          @click="openModal(row, 'close')"
                        >
                          <span>Đóng yêu cầu</span>
                        </FhButton>
                      </template>

                      <!-- Three dots more menu -->
                      <ConsoleMoreMenu>
                        <ConsoleMenuItem @click="$router.push(`/console/warranty/${row.id}`)">
                          <Eye :size="14" />
                          Xem chi tiết
                        </ConsoleMenuItem>
                        <ConsoleMenuItem
                          v-if="canDecide && !closed(row) && closeInMenu(row)"
                          data-testid="warranty-menu-close"
                          @click="openModal(row, 'close')"
                        >
                          <CheckCircle2 :size="14" />
                          Đóng yêu cầu
                        </ConsoleMenuItem>
                      </ConsoleMoreMenu>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Pagination Footer Matching Demo UI -->
          <div class="flex flex-wrap items-center justify-between gap-4 border-t border-ink-100 p-4">
            <div v-if="loading && !claims.length" class="w-40">
              <FhSkeleton width="100%" height="14px" />
            </div>
            <div v-else class="text-xs sm:text-sm text-ink-500 font-num">
              Hiển thị {{ pageFrom }} – {{ pageTo }} trong {{ total }} yêu cầu
            </div>

            <nav
              v-if="totalPages > 1"
              class="flex items-center gap-1.5"
              aria-label="Phân trang"
              data-testid="pagination"
            >
              <!-- Previous page button -->
              <button
                type="button"
                class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-600 transition-colors hover:bg-ink-50 disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Trang trước"
                data-testid="pagination-prev"
                :disabled="loading || page <= 1"
                @click="page = Math.max(1, page - 1)"
              >
                <ChevronLeft :size="15" />
              </button>

              <!-- Numbered page buttons -->
              <template v-for="(item, index) in paginationItems" :key="item === 'gap' ? `gap-${index}` : item">
                <span v-if="item === 'gap'" class="w-6 text-center text-xs text-ink-400">…</span>
                <button
                  v-else
                  type="button"
                  class="inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-xs font-semibold font-num transition-colors"
                  :class="item === page ? 'bg-brand-600 text-white shadow-2xs' : 'border border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
                  :aria-label="`Trang ${item}`"
                  :aria-current="item === page ? 'page' : undefined"
                  :disabled="loading"
                  :data-testid="`pagination-page-${item}`"
                  @click="page = item"
                >
                  {{ item }}
                </button>
              </template>

              <!-- Next page button -->
              <button
                type="button"
                class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-600 transition-colors hover:bg-ink-50 disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Trang sau"
                :disabled="loading || page >= totalPages"
                @click="page = Math.min(totalPages, page + 1)"
              >
                <ChevronRight :size="15" />
              </button>
            </nav>
          </div>
        </template>
      </div>
    </template>

    <!-- TAB 2: TỶ LỆ THEO KỸ THUẬT VIÊN -->
    <template v-else>
      <!-- 3 Metric Cards -->
      <div class="animate-slide-up-delay-1 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <ConsoleStatCard
          featured
          :loading="statsLoading && !stats.length"
          label="Tổng kỹ thuật viên"
          :value="totalTechCount"
          :icon="Briefcase"
          tone="neutral"
        />

        <ConsoleStatCard
          :loading="statsLoading && !stats.length"
          label="Có yêu cầu bảo hành"
          :value="techWithClaimsCount"
          :icon="Wrench"
          tone="brand"
        >
          <template #badge>
            <span class="inline-flex items-center rounded-[var(--radius-sm)] bg-ink-100 px-1.5 py-0.5 text-xs font-medium text-ink-700 font-num">
              {{ techWithClaimsPct }}%
            </span>
          </template>
        </ConsoleStatCard>

        <ConsoleStatCard
          :loading="statsLoading && !stats.length"
          label="Tỷ lệ bảo hành chung"
          :value="`${overallClaimRatePct}%`"
          :icon="CheckCircle2"
          tone="success"
        />
      </div>

      <!-- Filter Toolbar -->
      <div class="animate-slide-up-delay-2 relative z-20 rounded-2xl border border-ink-100 bg-white p-3.5 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-3 flex-1">
          <!-- Window Days Selector -->
          <div class="relative shrink-0 min-w-[130px]">
            <select
              v-model.number="windowDays"
              class="w-full appearance-none rounded-xl border border-ink-200 bg-white py-2 pl-8.5 pr-8 text-sm text-ink-900 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer transition-colors"
              aria-label="Khoảng thời gian"
            >
              <option :value="30">30 ngày</option>
              <option :value="90">90 ngày</option>
              <option :value="180">180 ngày</option>
              <option :value="365">365 ngày</option>
              <option v-if="![30, 90, 180, 365].includes(windowDays)" :value="windowDays">
                {{ windowDays }} ngày (Tùy chọn)
              </option>
            </select>
            <Calendar :size="14" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-400" />
            <ChevronDown :size="14" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400" />
          </div>

          <!-- Clickable & Searchable Custom Date Range Popover -->
          <div ref="datePickerRef" class="relative shrink-0">
            <button
              type="button"
              class="flex items-center gap-2 rounded-xl border border-ink-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-num text-ink-800 transition-colors focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer shadow-2xs"
              :class="{ 'border-brand-500 text-brand-700 bg-brand-50/30 ring-1 ring-brand-500/20': isCustomDateActive || isDatePickerOpen }"
              aria-label="Tìm kiếm hoặc chọn khoảng thời gian"
              title="Nhấn để tìm kiếm hoặc tùy chỉnh khoảng ngày"
              @click.stop="isDatePickerOpen = !isDatePickerOpen"
            >
              <Calendar :size="14" class="text-ink-400 shrink-0" />
              <span class="font-medium">{{ windowDateRangeText }}</span>
              <ChevronDown
                :size="13"
                class="text-ink-400 transition-transform duration-200"
                :class="{ 'rotate-180': isDatePickerOpen }"
              />
            </button>

            <!-- Date range popover dropdown -->
            <div
              v-if="isDatePickerOpen"
              class="absolute left-0 top-full z-40 mt-1.5 w-76 rounded-2xl border border-ink-200 bg-white p-4 shadow-xl space-y-3"
              @click.stop
            >
              <div class="flex items-center justify-between border-b border-ink-100 pb-2">
                <span class="text-xs font-semibold text-ink-700">Tùy chọn khoảng ngày</span>
                <span class="text-[11px] text-ink-400 font-num">7 – 365 ngày</span>
              </div>

              <!-- Quick presets -->
              <div>
                <div class="mb-1.5 text-[11px] font-medium text-ink-500">Khoảng thời gian mẫu</div>
                <div class="grid grid-cols-2 gap-1.5">
                  <button
                    v-for="preset in [
                      { label: '30 ngày qua', days: 30 },
                      { label: '90 ngày qua', days: 90 },
                      { label: '180 ngày qua', days: 180 },
                      { label: '1 năm qua', days: 365 },
                    ]"
                    :key="preset.days"
                    type="button"
                    class="rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors"
                    :class="!isCustomDateActive && windowDays === preset.days ? 'bg-brand-50 text-brand-700 font-semibold border border-brand-200/50' : 'text-ink-700 hover:bg-slate-50 border border-transparent'"
                    @click="selectDatePreset(preset.days)"
                  >
                    {{ preset.label }}
                  </button>
                </div>
              </div>

              <!-- Custom date range inputs -->
              <div class="border-t border-ink-100 pt-3 space-y-2.5">
                <div class="text-[11px] font-medium text-ink-500">Tìm kiếm ngày tùy chỉnh</div>
                <div class="grid grid-cols-2 gap-2">
                  <div>
                    <label class="mb-1 block text-[11px] text-ink-600">Từ ngày</label>
                    <input
                      v-model="customDateFrom"
                      type="date"
                      :max="todayIso"
                      class="h-8.5 w-full rounded-lg border border-ink-200 bg-white px-2 text-xs text-ink-800 transition-colors focus:border-brand-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label class="mb-1 block text-[11px] text-ink-600">Đến ngày</label>
                    <input
                      v-model="customDateTo"
                      type="date"
                      :max="todayIso"
                      class="h-8.5 w-full rounded-lg border border-ink-200 bg-white px-2 text-xs text-ink-800 transition-colors focus:border-brand-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div class="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    class="rounded-lg px-2 py-1 text-xs text-ink-500 transition-colors hover:bg-ink-50 hover:text-ink-800"
                    @click="resetDateFilter"
                  >
                    Mặc định
                  </button>
                  <FhButton
                    variant="primary"
                    size="sm"
                    @click="applyCustomDate"
                  >
                    Áp dụng
                  </FhButton>
                </div>
              </div>
            </div>
          </div>

          <!-- Search Technician Input -->
          <div class="relative flex-1 min-w-[200px] max-w-sm">
            <input
              v-model="statsSearchQuery"
              type="search"
              placeholder="Tìm theo kỹ thuật viên..."
              class="w-full rounded-xl border border-ink-200 bg-white py-2 pl-9 pr-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 transition-colors"
            />
            <Search :size="15" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
          </div>
        </div>

        <!-- Refresh Button -->
        <button
          type="button"
          class="inline-flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-xl border border-ink-200 bg-white text-ink-600 transition-colors hover:bg-ink-50 hover:text-ink-900 focus:outline-none focus:ring-1 focus:ring-brand-500"
          title="Làm mới thống kê"
          :disabled="statsLoading"
          @click="loadStats()"
        >
          <RotateCw :size="15" :class="{ 'animate-spin': statsLoading }" />
        </button>
      </div>

      <!-- Main Table -->
      <div class="animate-slide-up-delay-3 relative z-10 rounded-2xl border border-ink-100 bg-white shadow-xs overflow-hidden">
        <ConsoleLoadError v-if="statsError" :message="statsError" class="p-6" @retry="loadStats()" />
        <template v-else>
          <div class="w-full overflow-x-auto">
            <table class="w-full text-left text-sm table-auto">
              <thead>
                <tr class="border-b border-ink-100 bg-slate-50/70 text-xs font-semibold text-ink-600">
                  <th scope="col" class="whitespace-nowrap px-3 py-3 pl-4 sm:pl-5 text-center w-10">#</th>
                  <th scope="col" class="whitespace-nowrap px-3.5 py-3">Kỹ thuật viên</th>
                  <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-center">Đơn có bảo hành</th>
                  <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-center">Yêu cầu</th>
                  <th scope="col" class="whitespace-nowrap px-3.5 py-3">Tỷ lệ bảo hành</th>
                  <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-center hidden md:table-cell">Không bảo hành</th>
                  <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-center hidden lg:table-cell">Quản lý dịch vụ đổi kết luận</th>
                  <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-center hidden xl:table-cell">Khách phản đối</th>
                  <th scope="col" class="whitespace-nowrap px-3.5 py-3 pr-4 sm:pr-5 text-right w-10"></th>
                </tr>
              </thead>
              <tbody class="divide-y divide-ink-100">
                <template v-if="statsLoading && !stats.length">
                  <tr v-for="n in 6" :key="`stats-skel-${n}`" aria-busy="true">
                    <td class="px-3 py-3 pl-4 sm:pl-5 text-center">
                      <FhSkeleton width="18px" height="13px" class="mx-auto" />
                    </td>
                    <td class="px-3.5 py-3">
                      <div class="flex items-center gap-2">
                        <div class="h-7 w-7 shrink-0 animate-pulse rounded-full bg-ink-200/70" />
                        <FhSkeleton width="128px" height="14px" />
                      </div>
                    </td>
                    <td class="px-3.5 py-3">
                      <FhSkeleton width="32px" height="14px" class="mx-auto" />
                    </td>
                    <td class="px-3.5 py-3">
                      <FhSkeleton width="28px" height="14px" class="mx-auto" />
                    </td>
                    <td class="px-3.5 py-3">
                      <div class="space-y-1.5">
                        <FhSkeleton width="44px" height="14px" />
                        <FhSkeleton width="96px" height="6px" rounded="full" />
                      </div>
                    </td>
                    <td class="px-3.5 py-3 hidden md:table-cell">
                      <FhSkeleton width="36px" height="14px" class="mx-auto" />
                    </td>
                    <td class="px-3.5 py-3 hidden lg:table-cell">
                      <FhSkeleton width="36px" height="14px" class="mx-auto" />
                    </td>
                    <td class="px-3.5 py-3 hidden xl:table-cell">
                      <FhSkeleton width="36px" height="14px" class="mx-auto" />
                    </td>
                    <td class="px-3.5 py-3 pr-4 sm:pr-5 text-right">
                      <div class="ml-auto h-7 w-7 animate-pulse rounded-lg bg-ink-200/70" />
                    </td>
                  </tr>
                </template>
                <tr v-else-if="!filteredStats.length">
                  <td colspan="9" class="px-5 py-12 text-center text-sm text-ink-500">
                    Chưa có dữ liệu trong khoảng thời gian này.
                  </td>
                </tr>
                <tr
                  v-for="(row, idx) in pagedStats"
                  :key="row.technicianId"
                  class="transition-colors hover:bg-slate-50/70"
                >
                  <!-- 1. STT -->
                  <td class="whitespace-nowrap px-3 py-3 pl-4 sm:pl-5 text-center font-num text-xs text-ink-500">
                    {{ (statsPage - 1) * statsLimit + idx + 1 }}
                  </td>

                  <!-- 2. Kỹ thuật viên -->
                  <td class="whitespace-nowrap px-3.5 py-3">
                    <div class="flex items-center gap-2">
                      <div class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                        <User :size="14" />
                      </div>
                      <span class="font-medium text-ink-900">{{ row.fullName }}</span>
                    </div>
                  </td>

                  <!-- 3. Đơn có bảo hành -->
                  <td class="whitespace-nowrap px-3.5 py-3 text-center font-num text-ink-800">
                    {{ row.ordersWithWarranty }}
                  </td>

                  <!-- 4. Yêu cầu -->
                  <td class="whitespace-nowrap px-3.5 py-3 text-center font-num text-ink-800">
                    {{ row.claims }}
                  </td>

                  <!-- 5. Tỷ lệ bảo hành -->
                  <td class="whitespace-nowrap px-3.5 py-3">
                    <div class="font-num font-semibold text-ink-900 text-sm">
                      {{ pct(row.claimRate) }}
                    </div>
                    <div class="mt-1 h-1.5 w-24 sm:w-28 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        class="h-full rounded-full bg-blue-600 transition-[width] duration-300"
                        :style="{ width: `${Math.min(100, Math.max(0, Math.round((row.claimRate ?? 0) * 100)))}%` }"
                      />
                    </div>
                    <span v-if="row.lowSample" class="mt-1 inline-flex items-center rounded-full bg-ink-100 px-1.5 py-0.5 text-[10px] font-medium text-ink-600">
                      Ít dữ liệu
                    </span>
                  </td>

                  <!-- 6. Không bảo hành -->
                  <td class="whitespace-nowrap px-3.5 py-3 text-center font-num text-ink-700 hidden md:table-cell">
                    {{ pct(row.notCoveredRate) }}
                  </td>

                  <!-- 7. Quản lý bởi kỹ thuật viên -->
                  <td class="whitespace-nowrap px-3.5 py-3 text-center font-num text-ink-700 hidden lg:table-cell">
                    {{ pct(row.overriddenRate) }}
                  </td>

                  <!-- 8. Khách phản đối -->
                  <td class="whitespace-nowrap px-3.5 py-3 text-center font-num text-ink-700 hidden xl:table-cell">
                    {{ pct(row.disputedRate) }}
                  </td>


                  <!-- 10. Actions -->
                  <td class="whitespace-nowrap px-3.5 py-3 pr-4 sm:pr-5 text-right">
                    <ConsoleMoreMenu>
                      <ConsoleMenuItem @click="filterQueueByTech(row.technicianId, row.fullName)">
                        <Eye :size="14" />
                        Xem yêu cầu bảo hành
                      </ConsoleMenuItem>
                    </ConsoleMoreMenu>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Pagination Footer for Tab 2 -->
          <div class="flex flex-wrap items-center justify-between gap-4 border-t border-ink-100 p-4">
            <div class="text-xs sm:text-sm text-ink-500 font-num">
              Hiển thị {{ statsPageFrom }} – {{ statsPageTo }} trên {{ filteredStats.length }} kỹ thuật viên
            </div>

            <div class="flex items-center gap-3">
              <!-- Page size dropdown -->
              <div class="relative shrink-0">
                <select
                  v-model.number="statsLimit"
                  class="appearance-none rounded-lg border border-ink-200 bg-white py-1.5 pl-3 pr-7 text-xs font-medium text-ink-700 focus:border-brand-500 focus:outline-none cursor-pointer"
                  aria-label="Số bản ghi trên trang"
                >
                  <option :value="8">8 / trang</option>
                  <option :value="10">10 / trang</option>
                  <option :value="20">20 / trang</option>
                </select>
                <ChevronDown :size="12" class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink-400" />
              </div>

              <!-- Navigation buttons -->
              <nav v-if="statsTotalPages > 1" class="flex items-center gap-1" aria-label="Phân trang kỹ thuật viên">
                <button
                  type="button"
                  class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-600 transition-colors hover:bg-ink-50 disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label="Trang trước"
                  :disabled="statsPage <= 1"
                  @click="statsPage = Math.max(1, statsPage - 1)"
                >
                  <ChevronLeft :size="15" />
                </button>

                <template v-for="(item, index) in statsPaginationItems" :key="item === 'gap' ? `gap-${index}` : item">
                  <span v-if="item === 'gap'" class="w-6 text-center text-xs text-ink-400">…</span>
                  <button
                    v-else
                    type="button"
                    class="inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-xs font-semibold font-num transition-colors"
                    :class="item === statsPage ? 'bg-brand-600 text-white shadow-2xs' : 'border border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
                    :aria-label="`Trang ${item}`"
                    :aria-current="item === statsPage ? 'page' : undefined"
                    @click="statsPage = item"
                  >
                    {{ item }}
                  </button>
                </template>

                <button
                  type="button"
                  class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-600 transition-colors hover:bg-ink-50 disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label="Trang sau"
                  :disabled="statsPage >= statsTotalPages"
                  @click="statsPage = Math.min(statsTotalPages, statsPage + 1)"
                >
                  <ChevronRight :size="15" />
                </button>
              </nav>
            </div>
          </div>
        </template>
      </div>
    </template>

    <!-- Modal for manager decisions -->
    <WarrantyDecisionModal
      :claim="modalClaim"
      :mode="modalMode"
      :read-scope="{ accessToken: authStore.token, sessionKey, canRead: canReadConsole, active: canDecide && canReadConsole && !!modalClaim && !!modalMode }"
      @close="modalClaim = null; modalMode = null"
      @done="onDone"
      @unsure="void loadQueue(true)"
    />
  </div>
</template>
