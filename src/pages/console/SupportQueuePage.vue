<script setup lang="ts">
import { useSupportCaseRefresh } from '../../composables/useSupportCaseRefresh';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { RotateCcw, Search } from 'lucide-vue-next';
import { FhButton, FhStatusPill } from '../../components';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleSearch from '../../components/console/ConsoleSearch.vue';
import ConsolePagination from '../../components/console/ConsolePagination.vue';
import ConsoleTable, { type ConsoleColumn } from '../../components/console/ConsoleTable.vue';
import ConsoleTabs from '../../components/console/ConsoleTabs.vue';
import ConsoleStatCard from '../../components/console/ConsoleStatCard.vue';
import RefundApprovalQueue from '../../components/console/RefundApprovalQueue.vue';
import { consoleField } from '../../components/console/console-ui';
import {
  SUPPORT_CASE_SCOPES,
  SUPPORT_GENERAL_CATEGORIES,
  supportCasesApi,
  SupportCaseContractError,
  type SupportCaseCounts,
  type SupportCaseScope,
  type SupportCaseSummary,
  type SupportCaseType,
  type SupportGeneralCategory,
} from '../../api/support-cases.api';
import {
  formatSupportDate,
  isCashCase,
  isResponseOverdue,
  supportCaseStatusLabels,
  supportCaseTypeLabels,
  technicianReportCodeLabels,
  supportExecutionLabel,
  supportOwnerLabel,
  supportWaitingLabel,
  CONTACT_SOURCE_LABELS,
  SUPPORT_QUEUE_CASE_TYPES,
  SUPPORT_QUEUE_SCOPES,
  SUPPORT_CASE_SCOPE_LABELS,
  SUPPORT_QUEUE_STATUSES,
  encodeSupportQueueQuery,
  supportQueueSearchParams,
  stopOrReplaceTitle,
  type SupportQueueStatus,
} from './support-cases.utils';
import { GENERAL_CATEGORY_LABELS } from '../../utils/my-support-case';
import SupportCaseCode from '../../components/support/SupportCaseCode.vue';
import { useRoute, useRouter } from 'vue-router';
import { SEARCH_MAX_LENGTH, useQueryChoice, useQueryPage, useQueryState } from '../../composables/useQueryState';
import { useAuthStore } from '../../stores/auth';
import { getHttpStatus } from '../../api/client';
import { userFacingError } from '../../utils/user-facing-error';

// V4 W2: inside the support page's "Hồ sơ" tab the page header and tabs belong to the page; the count goes up.
const props = withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false });
const emit = defineEmits<{ (e: 'total', total: number | null): void }>();
const router = useRouter();
const route = useRoute();
const auth = useAuthStore();
const isAdmin = computed(() => auth.userRole === 'ADMIN');
// D3: "Chờ duyệt hoàn tiền" only for an Admin with refund:approve; a service manager proposes (PO 24/12/2026).
type QueueView = 'cases' | 'refunds';
const canApproveRefunds = computed(() => isAdmin.value && auth.hasPermission('refund:approve'));
const viewQuery = useQueryChoice<QueueView>('view', ['cases', 'refunds'], 'cases');
const view = computed<QueueView>({
  get: () => (canApproveRefunds.value ? viewQuery.value : 'cases'),
  set: (value) => { viewQuery.value = value; },
});
/** The pending count only when the server sent one (meta.total); never a 0 or a guess. */
const refundTotal = ref<number | null>(null);
const viewTabs = computed(() => [
  { key: 'cases' as const, label: 'Danh sách hồ sơ', testId: 'support-view-cases' },
  {
    key: 'refunds' as const,
    label: 'Chờ duyệt hoàn tiền',
    count: refundTotal.value && refundTotal.value > 0 ? refundTotal.value : null,
    ariaLabel: refundTotal.value && refundTotal.value > 0 ? `Chờ duyệt hoàn tiền, ${refundTotal.value} đề xuất` : undefined,
    testId: 'support-view-refunds',
  },
]);
// Scope, type, status, search and page live in the address bar (A03), so going back from a case keeps them.
const scope = useQueryChoice('scope', SUPPORT_QUEUE_SCOPES, 'all');
const allScopes = { all: 'Tất cả', actionable: 'Đến lượt bạn', mine: 'Tôi phụ trách', unassigned: 'Chưa có người nhận', overdue: 'Quá hạn' } as const;
// V4b B1c: "Đến lượt bạn" is the server's own filter, for an SM who can read and resolve. Never filtered here.
const canActionable = computed(() => auth.userRole === 'SERVICE_MANAGER'
  && auth.hasPermission('support:read_all') && auth.hasPermission('support:resolve'));
// Admin only reads the queue and is never the assigned manager, so "mine" would always be empty.
const scopes = computed(() => {
  if (isAdmin.value) return { all: allScopes.all, unassigned: allScopes.unassigned, overdue: allScopes.overdue };
  if (canActionable.value) return allScopes;
  return { all: allScopes.all, mine: allScopes.mine, unassigned: allScopes.unassigned, overdue: allScopes.overdue };
});
/**
 * "Đến lượt bạn" was asked for but the server did not confirm it (no echo, an older server, 400 or 403). The rows
 * are not shown under that label and nothing is filtered in the browser; the full list is one link away.
 */
const scopeUnconfirmed = ref(false);
const ownScope = computed(() => scope.value === 'mine' && !isAdmin.value);
// One way into a case per row (handoff 18/12): who holds it and who it waits for sit next to the button.
const columns: ConsoleColumn[] = [
  { key: 'type', label: 'Vấn đề' },
  { key: 'waiting', label: 'Đang chờ · hạn', hideBelow: 'md' },
  { key: 'status', label: 'Trạng thái', hideBelow: 'lg' },
  { key: 'references', label: 'Đơn', hideBelow: 'xl' },
  { key: 'createdAt', label: 'Tạo lúc', hideBelow: 'xl' },
  { key: 'action', label: '', align: 'right', hideBelow: 'sm' },
];
const isClosed = (row: SupportCaseSummary) => row.status === 'resolved' || row.status === 'rejected';
const openLabel = (row: SupportCaseSummary) => isAdmin.value || isClosed(row) ? 'Xem hồ sơ' : 'Xử lý hồ sơ';

const caseTypes = SUPPORT_QUEUE_CASE_TYPES;
const STOP_OR_REPLACE_FILTER = '__stop_or_replace__';
const statuses = SUPPORT_QUEUE_STATUSES;
const cases = ref<SupportCaseSummary[]>([]);
// A link may open the queue already filtered, e.g. the overview's "Cần thay đổi thợ" count.
const isStopOrReplaceQuery = (value: unknown): boolean => value === '1' || value === 'true';
const caseTypeQuery = useQueryState<SupportCaseType | ''>(
  'caseType',
  raw => (caseTypes as readonly string[]).includes(raw ?? '') ? raw as SupportCaseType : '',
  value => value || undefined,
);
const stopOrReplaceQuery = useQueryState<boolean>('stopOrReplace', isStopOrReplaceQuery, value => value ? '1' : undefined);
const caseTypeFilter = computed<SupportCaseType | typeof STOP_OR_REPLACE_FILTER | ''>({
  get: () => stopOrReplaceQuery.value ? STOP_OR_REPLACE_FILTER : caseTypeQuery.value,
  set: value => {
    stopOrReplaceQuery.value = value === STOP_OR_REPLACE_FILTER;
    caseTypeQuery.value = value === STOP_OR_REPLACE_FILTER ? '' : value;
  },
});
const statusFilter = useQueryState<SupportQueueStatus | ''>(
  'status',
  raw => raw === 'closed' || (statuses as readonly string[]).includes(raw ?? '') ? raw as SupportQueueStatus : '',
  value => value || undefined,
);
// What the case is about (?caseScope=; ?scope= already says who holds it). Only general cases have a topic.
const caseScopeFilter = useQueryChoice<SupportCaseScope | ''>('caseScope', ['', ...SUPPORT_CASE_SCOPES], '');
const categoryQuery = useQueryChoice<SupportGeneralCategory | ''>('category', ['', ...SUPPORT_GENERAL_CATEGORIES], '');
const categoryFilter = computed<SupportGeneralCategory | ''>({
  get: () => (caseScopeFilter.value === 'GENERAL' ? categoryQuery.value : ''),
  set: value => { categoryQuery.value = value; },
});
function onCaseScopeChanged() {
  if (caseScopeFilter.value !== 'GENERAL') categoryQuery.value = '';
  onFilterChanged();
}
// The box shows what is typed; the search sent to the server changes only on "Tìm".
const committedSearch = useQueryState<string>(
  'q',
  raw => (raw ?? '').trim().slice(0, SEARCH_MAX_LENGTH),
  value => value.trim() || undefined,
);
const searchQuery = ref(committedSearch.value);
watch(committedSearch, value => {
  if (value !== searchQuery.value.trim()) searchQuery.value = value;
});
const serviceOrderIdFilter = computed(() => typeof route.query.serviceOrderId === 'string' ? route.query.serviceOrderId.trim() : '');
const page = useQueryPage();
const pageSize = 10;
// Light periodic read while the queue is on screen (S03); hidden tabs do not read.
const QUEUE_POLL_MS = 30_000;
const total = ref(0);
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));
const loading = ref(true);
const error = ref('');
// V3 A03 (S03): a background refresh that fails keeps the rows already read for the same view, with a notice.
const refreshError = ref('');
let latestRequest = 0;
const viewKey = () => [principal.value, scope.value, caseTypeFilter.value, statusFilter.value, caseScopeFilter.value, categoryFilter.value, committedSearch.value, serviceOrderIdFilter.value, page.value].join('|');
let rowsKey = '';

function displayCaseTypeLabel(row: SupportCaseSummary): string {
  if (row.requestIntent === 'stop_or_replace') {
    return stopOrReplaceTitle(row);
  }
  if (row.caseType === 'technician_replacement' && row.reasonCode) {
    return technicianReportCodeLabels[row.reasonCode] ?? supportCaseTypeLabels[row.caseType];
  }
  return supportCaseTypeLabels[row.caseType];
}

// The filters the list and the Hồ sơ cards share (status, page and sort belong to the list only).
function sharedFilters() {
  const selectedType = caseTypeFilter.value;
  return {
    caseType: selectedType === STOP_OR_REPLACE_FILTER || selectedType === '' ? undefined : selectedType,
    stopOrReplace: selectedType === STOP_OR_REPLACE_FILTER ? true : undefined,
    assignedManagerId: ownScope.value ? auth.user?.id : undefined,
    unassigned: scope.value === 'unassigned' || undefined,
    overdue: scope.value === 'overdue' || undefined,
    actionable: scope.value === 'actionable' || undefined,
    scope: caseScopeFilter.value || undefined,
    category: categoryFilter.value || undefined,
    serviceOrderId: serviceOrderIdFilter.value || undefined,
    ...supportQueueSearchParams(committedSearch.value),
  };
}

// Hồ sơ cards (Backend 5c30b4b GET /support/cases/counts): a number, a grey frame while reading, or "Chưa tải được".
// A failed read never shows 0. A background refresh that fails keeps the last numbers for the same filters.
type CountKey = 'total' | 'open' | 'inReview' | 'closed';
const statusCards: ReadonlyArray<{ key: CountKey; label: string; status: SupportQueueStatus | '' }> = [
  { key: 'total', label: 'Tổng', status: '' },
  { key: 'open', label: 'Đang mở', status: 'open' },
  { key: 'inReview', label: 'Đang rà soát', status: 'in_review' },
  // Resolved and rejected together (statusGroup=closed), so the list holds exactly what the card counts.
  { key: 'closed', label: 'Đã đóng', status: 'closed' },
];
const counts = ref<SupportCaseCounts | null>(null);
const countsFailed = ref(false);
let latestCountsRequest = 0;
let countsKey = '';
let countsAskedKey = '';
const countsViewKey = () => [principal.value, scope.value, caseTypeFilter.value, caseScopeFilter.value, categoryFilter.value, committedSearch.value, serviceOrderIdFilter.value].join('|');

function failCounts() {
  counts.value = null;
  countsFailed.value = true;
  countsKey = '';
}

async function loadCounts(options: { background?: boolean } = {}) {
  const requestId = ++latestCountsRequest;
  const key = countsViewKey();
  countsAskedKey = key;
  const actionable = scope.value === 'actionable';
  if (actionable && !canActionable.value) {
    failCounts();
    return;
  }
  const background = !!options.background && countsKey === key && counts.value !== null;
  if (!background) {
    counts.value = null;
    countsFailed.value = false;
  }
  try {
    const result = await supportCasesApi.countCases(sharedFilters());
    if (requestId !== latestCountsRequest) return;
    if (actionable && result.appliedScope !== 'actionable') {
      failCounts();
      return;
    }
    counts.value = result;
    countsFailed.value = false;
    countsKey = key;
  } catch {
    if (requestId !== latestCountsRequest || background) return;
    failCounts();
  }
}

function cardActive(status: SupportQueueStatus | '') {
  return statusFilter.value === status;
}

function selectStatus(status: SupportQueueStatus | '') {
  statusFilter.value = status;
  page.value = 1;
}

async function loadCases(options: { background?: boolean } = {}) {
  const requestId = ++latestRequest;
  const key = viewKey();
  const actionable = scope.value === 'actionable';
  if (actionable && !canActionable.value) {
    cases.value = [];
    total.value = 0;
    rowsKey = '';
    error.value = '';
    scopeUnconfirmed.value = true;
    loading.value = false;
    return;
  }
  // A background refresh keeps the table (no skeleton, no focus move); a change of view shows the loader.
  const background = !!options.background && rowsKey === key && !error.value;
  if (!background) loading.value = true;
  error.value = '';
  try {
    const response = await supportCasesApi.listCases({
      ...sharedFilters(),
      page: page.value,
      limit: pageSize,
      ...(statusFilter.value === 'closed' ? { statusGroup: 'closed' as const } : { status: statusFilter.value || undefined }),
      sort: 'priority',
    });
    if (requestId !== latestRequest) return;
    if (actionable && response.appliedScope !== 'actionable') {
      cases.value = [];
      total.value = 0;
      rowsKey = '';
      refreshError.value = '';
      scopeUnconfirmed.value = true;
      return;
    }
    scopeUnconfirmed.value = false;
    cases.value = response.data;
    total.value = response.meta.total;
    rowsKey = key;
    refreshError.value = '';
    // A page kept in the address can be past the end after cases were closed or claimed: go to the last one.
    const lastPage = Math.max(1, Math.ceil(response.meta.total / pageSize));
    if (response.data.length === 0 && page.value > lastPage) page.value = lastPage;
  } catch (failure) {
    if (requestId !== latestRequest) return;
    const status = getHttpStatus(failure);
    if (actionable && (status === 400 || status === 403)) {
      cases.value = [];
      total.value = 0;
      rowsKey = '';
      refreshError.value = '';
      scopeUnconfirmed.value = true;
      return;
    }
    if (background && status !== 401 && status !== 403) {
      refreshError.value = 'Chưa làm mới được danh sách. Đang hiển thị kết quả lần tải trước.';
      return;
    }
    cases.value = [];
    total.value = 0;
    rowsKey = '';
    refreshError.value = '';
    const fallback = failure instanceof SupportCaseContractError
      ? 'Dữ liệu danh sách hỗ trợ không đúng định dạng. Thử lại; nếu vẫn lỗi, báo nhóm hỗ trợ kiểm tra phản hồi danh sách.'
      : 'Chưa tải được danh sách hỗ trợ. Kiểm tra kết nối rồi thử lại.';
    error.value = userFacingError(failure, fallback);
    if (status === 403) error.value += ' Cần tài khoản quản lý dịch vụ hoặc quản trị viên có quyền xem tất cả yêu cầu hỗ trợ.';
  } finally {
    if (requestId === latestRequest) loading.value = false;
  }
}

// Filter, page and search changes can land in the same tick (for example "Xoá lọc" clears the search
// box, three filters and the page). Coalesce them so the queue and its total are read exactly once.
let reloadQueued = false;
function requestReload() {
  if (reloadQueued) return;
  reloadQueued = true;
  void nextTick(() => {
    reloadQueued = false;
    void loadCases();
    // Status and page changes keep the cards; other filters (or a failed read) read them again.
    if (countsViewKey() !== countsAskedKey || countsFailed.value) void loadCounts();
  });
}

// Another account, role or permission set must never see the rows read for the previous one.
const principal = computed(() => [auth.user?.id, auth.token, auth.userRole, [...(auth.permissions ?? [])].sort().join(',')].join('|'));
// V3 A03 (S03): events, focus and reconnect refresh at once; while the screen is visible a light periodic read also
// catches unread changes the server does not push (a first message before anyone claims). Never marks anything read.
useSupportCaseRefresh({ scope: principal, enabled: computed(() => !loading.value && !!auth.user && auth.hasPermission('support:read_all')),
  accepts: () => true, refresh: () => { void loadCounts({ background: true }); return loadCases({ background: true }); }, pollMs: QUEUE_POLL_MS });
watch(principal, () => {
  ++latestRequest;
  ++latestCountsRequest;
  counts.value = null;
  countsFailed.value = false;
  countsKey = '';
  countsAskedKey = '';
  cases.value = [];
  total.value = 0;
  rowsKey = '';
  error.value = '';
  refreshError.value = '';
  if (auth.user && auth.hasPermission('support:read_all')) requestReload();
  else loading.value = false;
}, { flush: 'sync' });

function applySearch() {
  committedSearch.value = searchQuery.value.trim().slice(0, SEARCH_MAX_LENGTH);
  page.value = 1;
  // "Tìm" with the same text still reads again; the watcher below coalesces this with any change.
  requestReload();
}

// A filter picked in the screen starts from page 1; one read covers the change.
function onFilterChanged() {
  page.value = 1;
}

function selectScope(key: string) {
  scope.value = key as typeof scope.value;
  page.value = 1;
}

const hasFilters = computed(
  () => scope.value !== 'all' || !!(searchQuery.value.trim() || committedSearch.value || caseTypeFilter.value || statusFilter.value || caseScopeFilter.value || serviceOrderIdFilter.value),
);

function resetFilters() {
  scope.value = 'all';
  searchQuery.value = '';
  committedSearch.value = '';
  caseTypeFilter.value = '';
  statusFilter.value = '';
  caseScopeFilter.value = '';
  categoryQuery.value = '';
  page.value = 1;
  // The search box is not a watched filter, so a search-only reset must reload by itself.
  requestReload();
  if (serviceOrderIdFilter.value) {
    void router.push(props.embedded ? { path: '/console/support', query: { tab: 'cases' } } : '/console/support');
  }
}

// The filters in use right now, carried to the case so its "Yêu cầu hỗ trợ" link comes back to them.
function currentQueueQuery(): Record<string, unknown> {
  return {
    tab: props.embedded ? 'cases' : undefined,
    scope: scope.value,
    caseType: caseTypeQuery.value,
    stopOrReplace: stopOrReplaceQuery.value ? '1' : undefined,
    status: statusFilter.value,
    caseScope: caseScopeFilter.value,
    category: categoryFilter.value,
    q: committedSearch.value,
    page: String(page.value),
    serviceOrderId: serviceOrderIdFilter.value,
  };
}

function openCase(item: SupportCaseSummary) {
  const path = !isAdmin.value && isCashCase(item.caseType)
    ? `/console/support/cash/${encodeURIComponent(item.id)}`
    : `/console/support/${encodeURIComponent(item.id)}`;
  const queue = encodeSupportQueueQuery(currentQueueQuery());
  void router.push(queue ? { path, query: { queue } } : path);
}

onMounted(() => {
  void loadCases();
  void loadCounts();
});
watch([loading, error, total, scopeUnconfirmed], () => emit('total', loading.value || error.value || scopeUnconfirmed.value ? null : total.value), { immediate: true });
watch(scope, () => { scopeUnconfirmed.value = false; });

// Any change of what is asked (from the screen, back/forward or a link) reads the queue once.
watch(
  () => [scope.value, caseTypeFilter.value, statusFilter.value, caseScopeFilter.value, categoryFilter.value, committedSearch.value, serviceOrderIdFilter.value, page.value].join('|'),
  () => requestReload(),
);
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader
      v-if="!props.embedded"
      class="animate-slide-up"
      title="Yêu cầu hỗ trợ"
      artwork-src="/images/ui/console-support-desk.png"
      :count="loading || error ? null : total"
    >
      <template #actions>
        <router-link
          to="/console/orders"
          data-testid="support-find-order"
          class="inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-md)] border border-ink-200 bg-white px-3.5 text-sm font-medium text-ink-800 shadow-(--shadow-e1) hover:bg-ink-25 focus-visible:ring-2 focus-visible:ring-brand-500"
        ><Search :size="16" aria-hidden="true" />Tra cứu đơn</router-link>
      </template>
    </ConsolePageHeader>
    <p v-if="isAdmin && view === 'cases'" class="animate-slide-up text-sm text-ink-600" role="status">Chỉ xem. Quản lý dịch vụ thực hiện các thao tác xử lý.</p>
    <p v-if="serviceOrderIdFilter" class="animate-slide-up text-sm text-ink-600" role="status">Đang xem yêu cầu hỗ trợ của một đơn. <router-link :to="`/console/orders/${encodeURIComponent(serviceOrderIdFilter)}`" class="font-medium text-brand-700 underline">Xem đơn sửa chữa</router-link> · <router-link to="/console/support" class="font-medium text-brand-700 underline">Xem tất cả yêu cầu</router-link></p>

    <ConsoleTabs v-if="canApproveRefunds" v-model="view" :tabs="viewTabs" variant="pill" aria-label="Hồ sơ hoặc đề xuất hoàn tiền" />
    <RefundApprovalQueue v-if="canApproveRefunds" v-show="view === 'refunds'" @total="refundTotal = $event" />

    <template v-if="view === 'cases'">
    <div data-testid="support-case-cards">
      <div class="grid grid-cols-2 gap-2 lg:grid-cols-4" role="group" aria-label="Số hồ sơ theo trạng thái">
        <ConsoleStatCard
          v-for="card in statusCards"
          :key="card.key"
          interactive
          compact
          :active="cardActive(card.status)"
          :loading="counts === null && !countsFailed"
          :label="card.label"
          :value="counts ? counts[card.key] : '—'"
          :sublabel="countsFailed ? 'Chưa tải được' : ''"
          :data-testid="`support-card-${card.key}`"
          @click="selectStatus(card.status)"
        />
      </div>
      <p class="mt-1.5 flex flex-wrap items-center gap-x-3 text-xs text-ink-600" data-testid="support-cards-scope">
        <span>Theo bộ lọc đang chọn</span>
        <button
          v-if="countsFailed"
          type="button"
          class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
          data-testid="support-cards-retry"
          @click="loadCounts()"
        >Thử lại</button>
      </p>
    </div>
    <div class="flex flex-wrap gap-1.5" role="group" aria-label="Phân công và thời hạn">
      <button
        v-for="(label, key) in scopes" :key="key" type="button"
        :data-testid="`support-scope-${key}`" :aria-pressed="scope === key"
        :class="scope === key ? 'border-brand-200 bg-brand-50 text-brand-800' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
        class="min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-500"
        @click="selectScope(key)"
      >{{ label }}</button>
    </div>
    <form class="animate-slide-up-delay-1 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-3 shadow-(--shadow-e1)" role="search" @submit.prevent="applySearch">
      <ConsoleSearch v-model="searchQuery" placeholder="Mã yêu cầu, mã đơn hoặc nội dung" label="Tìm yêu cầu hỗ trợ" />
      <select class="max-w-full" v-model="caseTypeFilter" :class="consoleField" aria-label="Loại yêu cầu" @change="onFilterChanged">
        <option value="">Tất cả loại</option>
        <option :value="STOP_OR_REPLACE_FILTER">Dừng sửa / Đổi thợ (Khách &amp; Thợ)</option>
        <option v-for="caseType in caseTypes" :key="caseType" :value="caseType">
          {{ supportCaseTypeLabels[caseType] }}
        </option>
      </select>
      <select v-model="statusFilter" :class="consoleField" aria-label="Trạng thái" @change="onFilterChanged">
        <option value="">Tất cả trạng thái</option>
        <option v-for="status in statuses" :key="status" :value="status">
          {{ supportCaseStatusLabels[status] }}
        </option>
        <option value="closed">Đã đóng (giải quyết và từ chối)</option>
      </select>
      <select v-model="caseScopeFilter" class="max-w-full" :class="consoleField" aria-label="Phạm vi hồ sơ" data-testid="support-case-scope" @change="onCaseScopeChanged">
        <option value="">Tất cả phạm vi</option>
        <option v-for="value in SUPPORT_CASE_SCOPES" :key="value" :value="value">{{ SUPPORT_CASE_SCOPE_LABELS[value] }}</option>
      </select>
      <select v-if="caseScopeFilter === 'GENERAL'" v-model="categoryFilter" class="max-w-full" :class="consoleField" aria-label="Chủ đề" data-testid="support-category" @change="onFilterChanged">
        <option value="">Tất cả chủ đề</option>
        <option v-for="value in SUPPORT_GENERAL_CATEGORIES" :key="value" :value="value">{{ GENERAL_CATEGORY_LABELS[value] }}</option>
      </select>
      <FhButton type="submit" variant="secondary" size="sm">Tìm</FhButton>
      <button
        v-if="hasFilters"
        type="button"
        class="inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] px-2.5 text-xs font-medium text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900"
        :disabled="loading"
        @click="resetFilters"
      >
        <RotateCcw :size="14" aria-hidden="true" />
        Xoá lọc
      </button>
    </form>

    <div class="animate-slide-up-delay-2 space-y-5">
      <p v-if="refreshError && !error" role="status" class="flex flex-wrap items-center gap-x-3 text-sm text-warning-800" data-testid="support-queue-refresh-error">
        <span>{{ refreshError }}</span>
        <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500" @click="loadCases()">Thử lại</button>
      </p>
      <ConsoleLoadError v-if="error" :message="error" @retry="loadCases()" />
      <div
        v-else-if="scope === 'actionable' && scopeUnconfirmed && !loading"
        role="status"
        class="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[var(--radius-md)] border border-ink-200 bg-white px-5 py-4 text-sm text-ink-700 shadow-(--shadow-e1)"
        data-testid="support-actionable-unconfirmed"
      >
        <span>Chưa lọc được hồ sơ đến lượt bạn.</span>
        <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500" @click="loadCases()">Tải lại</button>
        <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500" data-testid="support-actionable-all" @click="selectScope('all')">Xem danh sách hồ sơ</button>
      </div>
      <ConsoleTable
        v-else
        :columns="columns"
        :rows="cases"
        :loading="loading"
        :empty-text="scope === 'actionable' ? 'Không có hồ sơ nào đến lượt bạn.' : 'Không có yêu cầu nào phù hợp.'"
      >
        <template #cell-type="{ row }">
          <span class="font-medium text-ink-900">{{ displayCaseTypeLabel(row) }}</span>
          <span class="mt-0.5 block text-xs"><SupportCaseCode :case-id="row.id" label="Mã yêu cầu" /></span>
          <span class="mt-1 line-clamp-2 max-w-96 text-xs text-ink-700 [overflow-wrap:anywhere]" :title="row.description || row.reason">{{ row.reason }}</span>
          <span v-if="row.unreadMessageCount" class="mt-1 block text-xs font-medium text-brand-700">Có tin mới{{ !row.assignedManagerId ? ' · Chưa có người nhận' : '' }}</span>
          <span v-if="row.contactSource" class="mt-1 block text-xs text-ink-600" data-testid="support-row-contact-source">Nguồn: {{ CONTACT_SOURCE_LABELS[row.contactSource] }}</span>
          <!-- Below md the waiting column is hidden: who holds the case and who it waits for stay on the row. -->
          <span class="mt-1 block text-xs text-ink-700 md:hidden" data-testid="support-row-waiting-compact">{{ supportOwnerLabel(row, auth.user?.id) }} · {{ supportWaitingLabel(row, auth.user?.id) }}</span>
          <span class="mt-1 flex flex-wrap gap-1.5 lg:hidden">
            <FhStatusPill :status="row.status" :label="supportCaseStatusLabels[row.status]" />
            <span v-if="row.isUrgent && !isClosed(row)" class="rounded-full border border-danger-200 bg-danger-50 px-2 py-0.5 text-xs font-medium text-danger-700">Cần xử lý ngay</span>
          </span>
          <!-- The order column is hidden below xl; keep the order link reachable on phones and tablets. -->
          <router-link
            v-if="row.serviceOrderId"
            :to="`/console/orders/${encodeURIComponent(row.serviceOrderId)}`"
            data-testid="support-row-order-compact"
            class="mt-1 inline-flex min-h-11 items-center text-xs font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500 xl:hidden"
          ><template v-if="row.serviceOrderCode">Đơn <span class="ml-1 font-num">{{ row.serviceOrderCode }}</span></template><template v-else>Xem đơn</template></router-link>
          <!-- On phones the action column would sit past the edge; the same button goes under the row. -->
          <span class="mt-1 block sm:hidden"><FhButton :variant="isAdmin || isClosed(row) ? 'secondary' : 'primary'" size="sm" data-testid="support-open-case-compact"
            :aria-label="`${openLabel(row)}: ${displayCaseTypeLabel(row)}`" @click="openCase(row)">{{ openLabel(row) }}</FhButton></span>
        </template>
        <template #cell-waiting="{ row }">
          <span class="block font-medium text-ink-900" data-testid="support-row-waiting">{{ supportWaitingLabel(row, auth.user?.id) }}</span>
          <span class="mt-1 block text-xs text-ink-600">{{ supportOwnerLabel(row, auth.user?.id) }}</span>
          <span v-if="row.respondBy && !isClosed(row)" class="mt-1 block text-xs font-num text-ink-600">Hạn: {{ formatSupportDate(row.respondBy) }}</span>
        </template>
        <template #cell-action="{ row }">
          <FhButton
            :variant="isAdmin || isClosed(row) ? 'secondary' : 'primary'"
            size="sm"
            data-testid="support-open-case"
            :aria-label="`${openLabel(row)}: ${displayCaseTypeLabel(row)}`"
            @click="openCase(row)"
          >{{ openLabel(row) }}</FhButton>
        </template>
        <template #cell-status="{ row }">
          <div class="flex flex-wrap items-center gap-1.5">
            <FhStatusPill :status="row.status" :label="supportCaseStatusLabels[row.status]" />
            <span v-if="row.isUrgent && (row.status === 'open' || row.status === 'in_review')" class="rounded-full border border-danger-200 bg-danger-50 px-2 py-0.5 text-xs font-medium text-danger-700">Cần xử lý ngay</span>
            <span v-if="isResponseOverdue(row.status, row.respondBy)" class="rounded-full border border-warning-200 bg-warning-50 px-2 py-0.5 text-xs font-medium text-warning-800">Quá hạn phản hồi</span>
            <span v-if="row.holdCompletion" class="rounded-full bg-info-50 px-2 py-0.5 text-xs font-medium text-info-600">Tạm giữ bước hoàn tất</span>
            <span v-if="row.resolutionCode || row.resolutionExecutionKind" class="text-xs text-ink-600">{{ supportExecutionLabel(row) }}</span>
          </div>
        </template>
        <template #cell-references="{ row }">
          <router-link
            v-if="row.serviceOrderId"
            :to="`/console/orders/${row.serviceOrderId}`"
            class="whitespace-nowrap font-medium text-brand-700 hover:underline"
            data-testid="support-row-order"
          ><span v-if="row.serviceOrderCode" class="font-num">{{ row.serviceOrderCode }}</span><template v-else>Xem đơn</template></router-link>
          <span v-else-if="row.bookingId" class="whitespace-nowrap text-ink-600">Chưa có đơn</span>
          <span v-else class="text-ink-400">—</span>
        </template>
        <template #cell-createdAt="{ row }">
          <span class="whitespace-nowrap font-num text-ink-600">{{ formatSupportDate(row.createdAt) }}</span>
        </template>
      </ConsoleTable>

      <ConsolePagination v-model:page="page" :total-pages="totalPages" :disabled="loading" />
    </div>
    </template>
  </div>
</template>
