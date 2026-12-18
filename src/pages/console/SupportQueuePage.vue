<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { RotateCcw, Search } from 'lucide-vue-next';
import { FhButton, FhStatusPill } from '../../components';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleSearch from '../../components/console/ConsoleSearch.vue';
import ConsolePagination from '../../components/console/ConsolePagination.vue';
import ConsoleTable, { type ConsoleColumn } from '../../components/console/ConsoleTable.vue';
import { consoleField } from '../../components/console/console-ui';
import {
  supportCasesApi,
  SupportCaseContractError,
  type SupportCaseStatus,
  type SupportCaseSummary,
  type SupportCaseType,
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
} from './support-cases.utils';
import { useRoute, useRouter } from 'vue-router';
import { useQueryChoice } from '../../composables/useQueryState';
import { useAuthStore } from '../../stores/auth';
import { getHttpStatus } from '../../api/client';
import { userFacingError } from '../../utils/user-facing-error';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();
const isAdmin = computed(() => auth.userRole === 'ADMIN');
const scope = useQueryChoice('scope', ['all', 'mine', 'unassigned', 'overdue'] as const, 'all');
const allScopes = { all: 'Tất cả', mine: 'Tôi phụ trách', unassigned: 'Chưa có người nhận', overdue: 'Quá hạn' } as const;
// Admin only reads the queue and is never the assigned manager, so "mine" would always be empty.
const scopes = computed(() => isAdmin.value
  ? { all: allScopes.all, unassigned: allScopes.unassigned, overdue: allScopes.overdue }
  : allScopes);
const ownScope = computed(() => scope.value === 'mine' && !isAdmin.value);
// One way into a case per row (handoff 18/12): who holds it and who it waits for sit next to the button.
const columns: ConsoleColumn[] = [
  { key: 'type', label: 'Vấn đề' },
  { key: 'waiting', label: 'Đang chờ · hạn', hideBelow: 'md' },
  { key: 'status', label: 'Trạng thái', hideBelow: 'lg' },
  { key: 'references', label: 'Đơn', hideBelow: 'xl' },
  { key: 'createdAt', label: 'Tạo lúc', hideBelow: 'xl' },
  { key: 'action', label: '', align: 'right' },
];
const isClosed = (row: SupportCaseSummary) => row.status === 'resolved' || row.status === 'rejected';
const openLabel = (row: SupportCaseSummary) => isAdmin.value || isClosed(row) ? 'Xem hồ sơ' : 'Xử lý hồ sơ';

const caseTypes: SupportCaseType[] = [
  'matching_exhausted',
  'arrival_abnormal',
  'technician_delay',
  'cash_non_response',
  'cash_mismatch',
  'cancellation_review',
  'parts_dispute',
  'warranty_dispute',
  'mid_job_interruption',
  'property_damage',
  'quality',
  'pricing_dispute',
  'conduct',
  'other',
  'technician_replacement',
];
const STOP_OR_REPLACE_FILTER = '__stop_or_replace__';
const statuses: SupportCaseStatus[] = ['open', 'in_review', 'resolved', 'rejected'];
const cases = ref<SupportCaseSummary[]>([]);
const searchQuery = ref('');
// A link may open the queue already filtered, e.g. the overview's "Cần thay đổi thợ" count.
const queryValue = <T extends string>(value: unknown, allowed: readonly T[]): T | '' =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : '';
const isStopOrReplaceQuery = (value: unknown): boolean => value === '1' || value === 'true';
const caseTypeFilter = ref<SupportCaseType | typeof STOP_OR_REPLACE_FILTER | ''>(
  isStopOrReplaceQuery(route?.query?.stopOrReplace)
    ? STOP_OR_REPLACE_FILTER
    : queryValue(route?.query?.caseType, caseTypes),
);
const statusFilter = ref<SupportCaseStatus | ''>(queryValue(route?.query?.status, statuses));
const serviceOrderIdFilter = computed(() => typeof route.query.serviceOrderId === 'string' ? route.query.serviceOrderId.trim() : '');
const page = ref(1);
const pageSize = 10;
const total = ref(0);
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));
const loading = ref(true);
const error = ref('');
let latestRequest = 0;

function displayCaseTypeLabel(row: SupportCaseSummary): string {
  if (row.requestIntent === 'stop_or_replace') {
    return 'Khách yêu cầu dừng sửa / Đổi thợ';
  }
  if (row.caseType === 'technician_replacement' && row.reasonCode) {
    return technicianReportCodeLabels[row.reasonCode] ?? supportCaseTypeLabels[row.caseType];
  }
  return supportCaseTypeLabels[row.caseType];
}

async function loadCases() {
  const requestId = ++latestRequest;
  loading.value = true;
  error.value = '';
  try {
    const selectedType = caseTypeFilter.value;
    const isStopOrReplace = selectedType === STOP_OR_REPLACE_FILTER;
    const caseType = selectedType === STOP_OR_REPLACE_FILTER || selectedType === '' ? undefined : selectedType;
    const response = await supportCasesApi.listCases({
      page: page.value,
      limit: pageSize,
      caseType,
      stopOrReplace: isStopOrReplace ? true : undefined,
      status: statusFilter.value || undefined,
      assignedManagerId: ownScope.value ? auth.user?.id : undefined,
      unassigned: scope.value === 'unassigned' || undefined,
      overdue: scope.value === 'overdue' || undefined,
      serviceOrderId: serviceOrderIdFilter.value || undefined,
      search: searchQuery.value.trim() || undefined,
      sort: 'priority',
    });
    if (requestId !== latestRequest) return;
    cases.value = response.data;
    total.value = response.meta.total;
  } catch (failure) {
    if (requestId !== latestRequest) return;
    cases.value = [];
    total.value = 0;
    const status = getHttpStatus(failure);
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
  });
}

// Another account, role or permission set must never see the rows read for the previous one.
const principal = computed(() => [auth.user?.id, auth.token, auth.userRole, [...(auth.permissions ?? [])].sort().join(',')].join('|'));
watch(principal, () => {
  ++latestRequest;
  cases.value = [];
  total.value = 0;
  error.value = '';
  if (auth.user && auth.hasPermission('support:read_all')) requestReload();
  else loading.value = false;
}, { flush: 'sync' });

function applySearch() {
  if (page.value !== 1) {
    page.value = 1;
  } else {
    requestReload();
  }
}

const hasFilters = computed(
  () => scope.value !== 'all' || !!(searchQuery.value.trim() || caseTypeFilter.value || statusFilter.value || serviceOrderIdFilter.value),
);

function resetFilters() {
  scope.value = 'all';
  searchQuery.value = '';
  caseTypeFilter.value = '';
  statusFilter.value = '';
  page.value = 1;
  // The search box is not a watched filter, so a search-only reset must reload by itself.
  requestReload();
  if (serviceOrderIdFilter.value) {
    void router.push('/console/support');
  }
}

function openCase(item: SupportCaseSummary) {
  const path = !isAdmin.value && isCashCase(item.caseType)
    ? `/console/support/cash/${encodeURIComponent(item.id)}`
    : `/console/support/${encodeURIComponent(item.id)}`;
  void router.push(path);
}

onMounted(() => {
  void loadCases();
});

watch([caseTypeFilter, statusFilter, scope, () => auth.user?.id], () => {
  if (page.value !== 1) {
    page.value = 1;
  } else {
    requestReload();
  }
});
watch(serviceOrderIdFilter, applySearch);

watch(page, (nextPage, previousPage) => {
  if (nextPage !== previousPage) requestReload();
});
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader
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
    <p v-if="isAdmin" class="animate-slide-up text-sm text-ink-600" role="status">Chỉ xem. Quản lý dịch vụ thực hiện các thao tác xử lý.</p>
    <p v-if="serviceOrderIdFilter" class="animate-slide-up text-sm text-ink-600" role="status">Đang xem yêu cầu hỗ trợ của một đơn. <router-link :to="`/console/orders/${encodeURIComponent(serviceOrderIdFilter)}`" class="font-medium text-brand-700 underline">Xem đơn sửa chữa</router-link> · <router-link to="/console/support" class="font-medium text-brand-700 underline">Xem tất cả yêu cầu</router-link></p>

    <div class="flex flex-wrap gap-1.5" role="group" aria-label="Phân công và thời hạn">
      <button
        v-for="(label, key) in scopes" :key="key" type="button"
        :data-testid="`support-scope-${key}`" :aria-pressed="scope === key"
        :class="scope === key ? 'border-brand-200 bg-brand-50 text-brand-800' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
        class="min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-500"
        @click="scope = key"
      >{{ label }}</button>
    </div>
    <form class="animate-slide-up-delay-1 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-3 shadow-(--shadow-e1)" role="search" @submit.prevent="applySearch">
      <ConsoleSearch v-model="searchQuery" placeholder="Tìm theo lý do, mã yêu cầu" label="Tìm yêu cầu hỗ trợ" />
      <select class="max-w-full" v-model="caseTypeFilter" :class="consoleField" aria-label="Loại yêu cầu">
        <option value="">Tất cả loại</option>
        <option :value="STOP_OR_REPLACE_FILTER">Dừng sửa / Đổi thợ (Khách &amp; Thợ)</option>
        <option v-for="caseType in caseTypes" :key="caseType" :value="caseType">
          {{ supportCaseTypeLabels[caseType] }}
        </option>
      </select>
      <select v-model="statusFilter" :class="consoleField" aria-label="Trạng thái">
        <option value="">Tất cả trạng thái</option>
        <option v-for="status in statuses" :key="status" :value="status">
          {{ supportCaseStatusLabels[status] }}
        </option>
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
      <ConsoleLoadError v-if="error" :message="error" @retry="loadCases" />
      <ConsoleTable
        v-else
        :columns="columns"
        :rows="cases"
        :loading="loading"
        empty-text="Không có yêu cầu nào phù hợp."
      >
        <template #cell-type="{ row }">
          <span class="font-medium text-ink-900">{{ displayCaseTypeLabel(row) }}</span>
          <span class="mt-1 line-clamp-2 max-w-96 text-xs text-ink-700 [overflow-wrap:anywhere]" :title="row.description || row.reason">{{ row.reason }}</span>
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
          >Xem đơn</router-link>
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
            <span v-if="row.holdCompletion" class="rounded-full bg-info-50 px-2 py-0.5 text-xs font-medium text-info-600">Đang giữ đơn</span>
            <span v-if="row.resolutionCode || row.resolutionExecutionKind" class="text-xs text-ink-600">{{ supportExecutionLabel(row) }}</span>
          </div>
        </template>
        <template #cell-references="{ row }">
          <router-link
            v-if="row.serviceOrderId"
            :to="`/console/orders/${row.serviceOrderId}`"
            class="whitespace-nowrap font-medium text-brand-700 hover:underline"
          >Xem đơn</router-link>
          <span v-else-if="row.bookingId" class="whitespace-nowrap text-ink-600">Chưa có đơn</span>
          <span v-else class="text-ink-400">—</span>
        </template>
        <template #cell-createdAt="{ row }">
          <span class="whitespace-nowrap font-num text-ink-600">{{ formatSupportDate(row.createdAt) }}</span>
        </template>
      </ConsoleTable>

      <ConsolePagination v-model:page="page" :total-pages="totalPages" :disabled="loading" />
    </div>
  </div>
</template>
