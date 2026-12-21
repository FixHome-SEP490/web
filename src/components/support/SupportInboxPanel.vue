<script setup lang="ts">
// V4 W2 "Hội thoại": the Service Manager's support inbox (GET /support/cases/inbox). One row per (case, channel)
// that has messages; the thread opens next to the list and "Chi tiết" opens one side panel. Reading the list never
// marks anything read and never claims; the thread uses the existing support chat (send, retry, read marks).
// Narrow screens go list → thread → details, one at a time; the address keeps filters, page and the open row.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { ChevronLeft, Info, RotateCcw, X } from 'lucide-vue-next';
import { FhButton } from '..';
import ConsoleSearch from '../console/ConsoleSearch.vue';
import ConsolePagination from '../console/ConsolePagination.vue';
import ConsoleLoadError from '../console/ConsoleLoadError.vue';
import SupportCaseContactPanel from './SupportCaseContactPanel.vue';
import SupportCaseCode from './SupportCaseCode.vue';
import {
  smConsoleApi,
  SmConsoleContractError,
  SUPPORT_INBOX_ASSIGNEES,
  SUPPORT_INBOX_SEARCH_MAX,
  type SupportInboxAssignee,
  type SupportInboxChannel,
  type SupportInboxRow,
} from '../../api/sm-console.api';
import { supportCasesApi, type SupportCaseDetail } from '../../api/support-cases.api';
import { getHttpStatus } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import { useQueryChoice, useQueryPage, useQueryState } from '../../composables/useQueryState';
import { useSupportCaseRefresh } from '../../composables/useSupportCaseRefresh';
import { orderStatusLabel } from '../console/console-labels';
import {
  encodeSupportQueueQuery,
  formatSupportDate,
  isCashCase,
  stopOrReplaceTitle,
  supportCaseStatusLabels,
  supportCaseTypeLabels,
  supportOwnerLabel,
  supportWaitingLabel,
} from '../../pages/console/support-cases.utils';
import { formatDateTimeVN } from '../../utils/formatters';

const PAGE_SIZE = 20;
const POLL_MS = 30_000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const ROLE_LABELS: Record<SupportInboxChannel, string> = { customer: 'Khách hàng', technician: 'Kỹ thuật viên' };
const ASSIGNEE_LABELS: Record<SupportInboxAssignee, string> = { ALL: 'Mọi người phụ trách', MINE: 'Tôi phụ trách', UNASSIGNED: 'Chưa có người nhận' };
const CONFLICT_TEXT = 'Hồ sơ vừa thay đổi. Kiểm tra trạng thái mới trước khi thao tác lại.';

const emit = defineEmits<{ (e: 'total', total: number | null): void }>();

const auth = useAuthStore();
const principal = computed(() => [auth.user?.id, auth.token, auth.userRole, [...(auth.permissions ?? [])].sort().join(',')].join('|'));
const canRead = computed(() => auth.userRole === 'SERVICE_MANAGER' && auth.hasPermission('support:read_all'));

// ---- address state (opaque ids and enums only; never message text or a phone number)
const committedSearch = useQueryState<string>(
  'iq',
  (raw) => (raw ?? '').trim().slice(0, SUPPORT_INBOX_SEARCH_MAX),
  (value) => value.trim() || undefined,
);
const searchInput = ref(committedSearch.value);
watch(committedSearch, (value) => { if (value !== searchInput.value.trim()) searchInput.value = value; });
const unreadOnly = useQueryState<boolean>('iunread', (raw) => raw === '1', (value) => (value ? '1' : undefined));
const assignee = useQueryChoice<SupportInboxAssignee>('iassignee', SUPPORT_INBOX_ASSIGNEES, 'ALL');
const page = useQueryPage('ipage');
const selectedCaseId = useQueryState<string>('icase', (raw) => (raw && ID_PATTERN.test(raw) ? raw : ''), (value) => value || undefined);
const selectedChannel = useQueryChoice<SupportInboxChannel | ''>('ichannel', ['', 'customer', 'technician'], '');
const selectedKey = computed(() => (selectedCaseId.value && selectedChannel.value ? `${selectedCaseId.value}:${selectedChannel.value}` : ''));

// ---- list
const rows = ref<SupportInboxRow[]>([]);
const total = ref(0);
const totalPages = ref(1);
const loading = ref(false);
const loaded = ref(false);
const error = ref('');
const refreshError = ref('');
let listRun = 0;
let listController: AbortController | null = null;
let rowsKey = '';
const viewKey = () => [principal.value, committedSearch.value, unreadOnly.value, assignee.value, page.value].join('|');
const hasFilters = computed(() => !!committedSearch.value || unreadOnly.value || assignee.value !== 'ALL');

async function loadList(options: { background?: boolean } = {}) {
  if (!canRead.value) return;
  const run = ++listRun;
  const key = viewKey();
  const background = !!options.background && rowsKey === key && !error.value;
  listController?.abort();
  const controller = new AbortController();
  listController = controller;
  if (!background) loading.value = true;
  error.value = '';
  try {
    const result = await smConsoleApi.inbox({
      page: page.value,
      limit: PAGE_SIZE,
      unreadOnly: unreadOnly.value || undefined,
      assignee: assignee.value,
      q: committedSearch.value || undefined,
    }, { signal: controller.signal });
    if (run !== listRun) return;
    rows.value = result.data;
    total.value = result.meta.total;
    totalPages.value = result.meta.totalPages;
    rowsKey = key;
    refreshError.value = '';
    emit('total', result.meta.total);
    if (result.data.length === 0 && page.value > result.meta.totalPages) page.value = result.meta.totalPages;
  } catch (failure) {
    if (run !== listRun || controller.signal.aborted) return;
    const status = getHttpStatus(failure);
    if (background && status !== 401 && status !== 403) {
      refreshError.value = 'Chưa làm mới được danh sách. Đang hiển thị kết quả lần tải trước.';
      return;
    }
    rows.value = [];
    total.value = 0;
    rowsKey = '';
    emit('total', null);
    if (status === 403) error.value = 'Bạn không có quyền xem hộp thư hỗ trợ.';
    else if (status === 400) error.value = 'Bộ lọc hoặc từ khoá chưa hợp lệ. Tìm bằng tên, mã đơn hoặc mã hồ sơ.';
    else if (failure instanceof SmConsoleContractError) error.value = 'Dữ liệu hộp thư không đúng định dạng. Thử lại sau.';
    else error.value = 'Chưa tải được dữ liệu.';
  } finally {
    if (run === listRun) {
      loading.value = false;
      loaded.value = true;
      if (listController === controller) listController = null;
    }
  }
}

let reloadQueued = false;
function requestReload() {
  if (reloadQueued) return;
  reloadQueued = true;
  void nextTick(() => { reloadQueued = false; void loadList(); });
}
watch(() => [committedSearch.value, unreadOnly.value, assignee.value, page.value].join('|'), requestReload);
watch(principal, () => {
  // Another account must never see the rows, the open thread or the details read for the previous one.
  ++listRun;
  ++detailRun;
  rows.value = [];
  total.value = 0;
  rowsKey = '';
  detail.value = null;
  detailOpen.value = false;
  selectedCaseId.value = '';
  selectedChannel.value = '';
  requestReload();
}, { flush: 'sync' });
requestReload();

// The existing foreground refresh: focus, reconnect, support events and a light read every 30 s while visible.
useSupportCaseRefresh({
  scope: principal,
  enabled: computed(() => canRead.value && loaded.value && !loading.value),
  accepts: () => true,
  refresh: () => loadList({ background: true }),
  pollMs: POLL_MS,
});

function applySearch() {
  committedSearch.value = searchInput.value.trim().slice(0, SUPPORT_INBOX_SEARCH_MAX);
  page.value = 1;
  requestReload();
}
function setUnread(value: boolean) {
  unreadOnly.value = value;
  page.value = 1;
}
function onAssigneeChanged() {
  page.value = 1;
}
function resetFilters() {
  searchInput.value = '';
  committedSearch.value = '';
  unreadOnly.value = false;
  assignee.value = 'ALL';
  page.value = 1;
  requestReload();
}

// ---- selection, thread and details
const rememberedRow = ref<SupportInboxRow | null>(null);
const selectedRow = computed<SupportInboxRow | null>(() => {
  if (!selectedKey.value) return null;
  const inPage = rows.value.find((row) => row.caseId === selectedCaseId.value && row.channel === selectedChannel.value);
  if (inPage) return inPage;
  const kept = rememberedRow.value;
  return kept && kept.caseId === selectedCaseId.value && kept.channel === selectedChannel.value ? kept : null;
});
const detail = ref<SupportCaseDetail | null>(null);
const detailError = ref('');
const detailLoading = ref(false);
const detailOpen = ref(false);
const claimBusy = ref(false);
const notice = ref('');
const conflict = ref('');
let detailRun = 0;
let refreshAfterOpen: ReturnType<typeof setTimeout> | null = null;

function selectRow(row: SupportInboxRow) {
  rememberedRow.value = row;
  selectedCaseId.value = row.caseId;
  selectedChannel.value = row.channel;
}
function backToList() {
  selectedCaseId.value = '';
  selectedChannel.value = '';
  detailOpen.value = false;
}

async function loadDetail(caseId: string, quiet = false) {
  const run = ++detailRun;
  if (!quiet) {
    detail.value = null;
    detailLoading.value = true;
  }
  detailError.value = '';
  try {
    const next = await supportCasesApi.getCase(caseId);
    if (run !== detailRun || next.id !== caseId) return;
    detail.value = next;
  } catch (failure) {
    if (run !== detailRun) return;
    const status = getHttpStatus(failure);
    // Lost access: nothing from this case stays on screen.
    detail.value = null;
    detailError.value = status === 403 || status === 404 ? 'Không mở được hồ sơ này.' : 'Chưa tải được hồ sơ.';
  } finally {
    if (run === detailRun) detailLoading.value = false;
  }
}

watch(selectedCaseId, (caseId, previous) => {
  if (caseId === previous) return;
  notice.value = '';
  conflict.value = '';
  claimBusy.value = false;
  if (refreshAfterOpen) clearTimeout(refreshAfterOpen);
  if (!caseId) {
    ++detailRun;
    detail.value = null;
    detailError.value = '';
    return;
  }
  void loadDetail(caseId);
  // The thread marks what was read when it shows it; read the unread counts again a moment later.
  refreshAfterOpen = setTimeout(() => { refreshAfterOpen = null; void loadList({ background: true }); }, 2_500);
}, { immediate: true });
onBeforeUnmount(() => {
  ++listRun;
  ++detailRun;
  listController?.abort();
  if (refreshAfterOpen) clearTimeout(refreshAfterOpen);
});

const isClosed = computed(() => detail.value?.status === 'resolved' || detail.value?.status === 'rejected');
/** One business action in the header: claim when the server allows it now, otherwise open the full case. */
const canClaim = computed(() => {
  const current = detail.value;
  return !!current && current.status === 'open' && !current.assignedManagerId
    && auth.hasPermission('support:resolve')
    && typeof current.workflowVersion === 'number' && Number.isSafeInteger(current.workflowVersion) && current.workflowVersion >= 0;
});
const caseVersion = computed(() => (detail.value
  ? `${detail.value.status}:${detail.value.assignedManagerId ?? ''}:${detail.value.updatedAt}`
  : 'pending'));

function inboxQueueCarry(): string | undefined {
  return encodeSupportQueueQuery({
    tab: 'inbox',
    iq: committedSearch.value,
    iunread: unreadOnly.value ? '1' : undefined,
    iassignee: assignee.value,
    ipage: String(page.value),
    icase: selectedCaseId.value,
    ichannel: selectedChannel.value,
  });
}
const caseLink = computed(() => {
  const current = detail.value;
  if (!current) return null;
  const path = isCashCase(current.caseType)
    ? `/console/support/cash/${encodeURIComponent(current.id)}`
    : `/console/support/${encodeURIComponent(current.id)}`;
  const queue = inboxQueueCarry();
  return queue ? { path, query: { queue } } : path;
});

async function claim() {
  const current = detail.value;
  if (!canClaim.value || !current || claimBusy.value) return;
  const run = detailRun;
  claimBusy.value = true;
  notice.value = '';
  conflict.value = '';
  try {
    const next = await supportCasesApi.startReview(current.id, current.workflowVersion);
    if (run !== detailRun || next.id !== current.id) return;
    detail.value = next;
    notice.value = 'Bạn đã nhận phụ trách hồ sơ này.';
    void loadList({ background: true });
  } catch (failure) {
    if (run !== detailRun) return;
    if (getHttpStatus(failure) === 409) {
      // Someone else took it or it changed: read it again, keep what was typed, never claim again by itself.
      conflict.value = CONFLICT_TEXT;
      void loadDetail(current.id, true);
      void loadList({ background: true });
    } else if (getHttpStatus(failure) === 403 || getHttpStatus(failure) === 404) {
      detail.value = null;
      detailError.value = 'Không mở được hồ sơ này.';
    } else {
      conflict.value = 'Chưa nhận được hồ sơ. Kiểm tra kết nối rồi thử lại.';
    }
  } finally {
    if (run === detailRun) claimBusy.value = false;
  }
}

function caseTitle(current: SupportCaseDetail): string {
  return current.requestIntent === 'stop_or_replace' ? stopOrReplaceTitle(current) : (supportCaseTypeLabels[current.caseType] ?? 'Yêu cầu hỗ trợ');
}
function counterpartName(row: SupportInboxRow): string {
  return row.counterpart.displayName ?? ROLE_LABELS[row.channel];
}
function initial(row: SupportInboxRow): string {
  return counterpartName(row).trim().charAt(0).toLocaleUpperCase('vi') || '?';
}
function rowCode(row: SupportInboxRow): string {
  return row.context.orderCode ?? `#${row.caseId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

// ---- details panel: one panel, opened by the person; on narrow screens it covers the thread with focus kept inside
const detailButton = ref<InstanceType<typeof FhButton> | null>(null);
const detailHeading = ref<HTMLElement | null>(null);
async function openDetails() {
  detailOpen.value = true;
  await nextTick();
  detailHeading.value?.focus();
}
function closeDetails() {
  detailOpen.value = false;
  void nextTick(() => {
    const el = (detailButton.value as unknown as { $el?: HTMLElement } | null)?.$el;
    el?.focus?.();
  });
}
watch(selectedKey, () => { detailOpen.value = false; });
</script>

<template>
  <div class="space-y-3" data-testid="support-inbox">
    <form
      class="flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-3 shadow-(--shadow-e1)"
      role="search"
      @submit.prevent="applySearch"
    >
      <ConsoleSearch v-model="searchInput" placeholder="Tên, mã đơn hoặc mã hồ sơ" label="Tìm hội thoại" />
      <div class="flex gap-1.5" role="group" aria-label="Tin chưa đọc">
        <button
          v-for="option in [{ value: false, label: 'Tất cả' }, { value: true, label: 'Chưa đọc' }]"
          :key="String(option.value)"
          type="button"
          :aria-pressed="unreadOnly === option.value"
          :data-testid="option.value ? 'inbox-filter-unread' : 'inbox-filter-all'"
          :class="unreadOnly === option.value ? 'border-brand-200 bg-brand-50 text-brand-800' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
          class="min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-500"
          @click="setUnread(option.value)"
        >{{ option.label }}</button>
      </div>
      <select
        v-model="assignee"
        class="min-h-11 rounded-[var(--radius-sm)] border border-ink-200 bg-white px-3 text-sm text-ink-800 focus-visible:ring-2 focus-visible:ring-brand-500"
        aria-label="Người phụ trách"
        data-testid="inbox-filter-assignee"
        @change="onAssigneeChanged"
      >
        <option v-for="key in SUPPORT_INBOX_ASSIGNEES" :key="key" :value="key">{{ ASSIGNEE_LABELS[key] }}</option>
      </select>
      <FhButton type="submit" variant="secondary" size="sm">Tìm</FhButton>
      <button
        v-if="hasFilters"
        type="button"
        class="inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] px-2.5 text-xs font-medium text-ink-600 hover:bg-ink-100 hover:text-ink-900"
        data-testid="inbox-reset"
        @click="resetFilters"
      ><RotateCcw :size="14" aria-hidden="true" />Xoá lọc</button>
    </form>

    <p v-if="refreshError && !error" role="status" class="flex flex-wrap items-center gap-x-3 text-sm text-warning-800" data-testid="inbox-refresh-error">
      <span>{{ refreshError }}</span>
      <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline" @click="loadList()">Thử lại</button>
    </p>

    <div
      class="grid min-h-[32rem] grid-cols-1 gap-3 lg:grid-cols-[19rem_minmax(0,1fr)]"
      :class="detailOpen ? 'xl:grid-cols-[19rem_minmax(0,1fr)_22.5rem]' : ''"
    >
      <!-- List: hidden on narrow screens while a thread is open -->
      <section
        class="min-w-0 flex-col rounded-[var(--radius-md)] border border-ink-200 bg-white shadow-(--shadow-e1)"
        :class="selectedKey ? 'hidden lg:flex' : 'flex'"
        aria-label="Danh sách hội thoại"
        data-testid="inbox-list"
      >
        <ConsoleLoadError v-if="error" :message="error" class="m-3" @retry="loadList()" />
        <div v-else-if="loading && rows.length === 0" class="space-y-2 p-3" aria-busy="true" data-testid="inbox-loading">
          <span class="sr-only">Đang tải hội thoại…</span>
          <div v-for="n in 4" :key="n" class="h-14 animate-pulse rounded-lg bg-ink-100 motion-reduce:animate-none" />
        </div>
        <p v-else-if="loaded && rows.length === 0" class="p-4 text-sm text-ink-600" data-testid="inbox-empty">
          {{ hasFilters ? 'Không tìm thấy trong bộ lọc này.' : 'Chưa có hội thoại nào.' }}
        </p>
        <ul v-else class="flex-1 divide-y divide-ink-100 overflow-y-auto" :aria-busy="loading">
          <li v-for="row in rows" :key="`${row.caseId}:${row.channel}`">
            <button
              type="button"
              class="flex w-full cursor-pointer gap-3 px-3 py-2.5 text-left hover:bg-ink-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
              :class="selectedKey === `${row.caseId}:${row.channel}` ? 'bg-brand-50' : ''"
              :aria-current="selectedKey === `${row.caseId}:${row.channel}` ? 'true' : undefined"
              :data-testid="`inbox-row-${row.caseId}-${row.channel}`"
              @click="selectRow(row)"
            >
              <span class="flex size-9 shrink-0 items-center justify-center rounded-full bg-ink-100 text-sm font-semibold text-ink-700" aria-hidden="true">{{ initial(row) }}</span>
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-2">
                  <span class="truncate font-medium text-ink-900">{{ counterpartName(row) }}</span>
                  <span class="shrink-0 text-xs text-ink-600">· {{ row.channel === 'customer' ? 'Khách' : 'Thợ' }}</span>
                  <span
                    v-if="row.unreadCount > 0"
                    class="ml-auto inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 px-1.5 font-num text-[11px] font-semibold text-white"
                    data-testid="inbox-row-unread"
                  ><span aria-hidden="true">{{ row.unreadCount > 99 ? '99+' : row.unreadCount }}</span><span class="sr-only">{{ row.unreadCount }} tin chưa đọc</span></span>
                </span>
                <span class="block truncate text-xs text-ink-600">
                  <span class="font-num">{{ rowCode(row) }}</span>
                  <template v-if="row.lastMessage"> · <time class="font-num" :datetime="row.lastMessage.createdAt">{{ formatDateTimeVN(row.lastMessage.createdAt) }}</time></template>
                </span>
                <span v-if="row.lastMessage?.preview" class="block truncate text-xs text-ink-700">{{ row.lastMessage.preview }}</span>
              </span>
            </button>
          </li>
        </ul>
        <div v-if="totalPages > 1" class="border-t border-ink-100 p-2">
          <ConsolePagination v-model:page="page" :total-pages="totalPages" :disabled="loading" />
        </div>
      </section>

      <!-- Thread -->
      <section
        class="min-w-0 flex-col rounded-[var(--radius-md)] border border-ink-200 bg-white shadow-(--shadow-e1)"
        :class="selectedKey ? 'flex' : 'hidden lg:flex'"
        aria-label="Hội thoại đang mở"
        data-testid="inbox-thread"
      >
        <p v-if="!selectedKey" class="m-auto p-6 text-sm text-ink-600" data-testid="inbox-pick">Chọn một hội thoại để xem tin.</p>
        <template v-else>
          <header class="space-y-2 border-b border-ink-100 px-4 py-3">
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg pr-2 text-sm font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500 lg:hidden"
                data-testid="inbox-back"
                @click="backToList"
              ><ChevronLeft :size="16" aria-hidden="true" />Danh sách</button>
              <h2 class="min-w-0 flex-1 truncate text-base font-semibold text-ink-900" data-testid="inbox-thread-title">
                {{ selectedRow ? counterpartName(selectedRow) : ROLE_LABELS[selectedChannel as SupportInboxChannel] }}
                <span class="text-sm font-medium text-ink-600">· {{ ROLE_LABELS[selectedChannel as SupportInboxChannel] }}</span>
                <span v-if="selectedRow?.context.orderCode" class="font-num text-sm font-medium text-ink-600"> · {{ selectedRow.context.orderCode }}</span>
              </h2>
              <FhButton
                ref="detailButton"
                variant="secondary"
                size="sm"
                :aria-expanded="detailOpen"
                aria-controls="inbox-details"
                data-testid="inbox-open-details"
                @click="detailOpen ? closeDetails() : openDetails()"
              ><Info :size="16" aria-hidden="true" class="mr-1" />Chi tiết</FhButton>
            </div>
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-700" data-testid="inbox-thread-states">
              <span v-if="selectedRow?.context.orderStatus">Đơn: <span class="font-medium">{{ orderStatusLabel(selectedRow.context.orderStatus) }}</span></span>
              <span v-else-if="selectedRow?.context.bookingId && !selectedRow?.context.serviceOrderId">Chưa có đơn</span>
              <span v-if="detail">Hồ sơ: <span class="font-medium">{{ supportCaseStatusLabels[detail.status] }}</span> · {{ supportWaitingLabel(detail, auth.user?.id) }}</span>
              <span v-if="detail" data-testid="inbox-owner">{{ supportOwnerLabel(detail, auth.user?.id) }}</span>
            </div>
            <div v-if="detail && !isClosed" class="flex flex-wrap items-center gap-2">
              <FhButton
                v-if="canClaim"
                size="sm"
                :loading="claimBusy"
                :disabled="claimBusy"
                data-testid="inbox-claim"
                @click="claim"
              >Nhận phụ trách</FhButton>
              <router-link
                v-else-if="caseLink"
                :to="caseLink"
                class="inline-flex min-h-11 items-center rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                data-testid="inbox-open-case"
              >Mở hồ sơ</router-link>
            </div>
            <p v-if="notice" role="status" class="text-sm text-success-700" data-testid="inbox-notice">{{ notice }}</p>
            <p v-if="conflict" role="alert" class="text-sm text-warning-800" data-testid="inbox-conflict">{{ conflict }}</p>
            <p v-if="detailError" role="alert" class="text-sm text-ink-700" data-testid="inbox-detail-error">{{ detailError }}</p>
          </header>
          <div class="min-h-0 flex-1 px-4 py-3">
            <SupportCaseContactPanel
              v-if="!detailError"
              :key="selectedKey"
              :case-id="selectedCaseId"
              :channel="selectedChannel as SupportInboxChannel"
              :case-version="caseVersion"
              :can-claim="false"
              :claiming="false"
              :case-closed="isClosed"
            />
          </div>
        </template>
      </section>

      <!-- Details: a side column on wide screens, a panel over the thread on narrower ones -->
      <div
        v-if="detailOpen && selectedKey"
        class="fixed inset-0 z-40 bg-ink-900/30 xl:hidden"
        aria-hidden="true"
        @click="closeDetails"
      />
      <aside
        v-if="detailOpen && selectedKey"
        id="inbox-details"
        class="fixed inset-y-0 right-0 z-50 w-full max-w-sm overflow-y-auto border-l border-ink-200 bg-white p-4 shadow-xl xl:static xl:z-auto xl:max-w-none xl:rounded-[var(--radius-md)] xl:border xl:shadow-(--shadow-e1)"
        aria-labelledby="inbox-details-title"
        data-testid="inbox-details"
        @keydown.esc.stop.prevent="closeDetails"
      >
        <div class="mb-3 flex items-center justify-between gap-2">
          <h2 id="inbox-details-title" ref="detailHeading" tabindex="-1" class="text-base font-semibold text-ink-900 focus:outline-none">Chi tiết</h2>
          <button
            type="button"
            class="inline-flex size-11 cursor-pointer items-center justify-center rounded-lg text-ink-600 hover:bg-ink-100 focus-visible:ring-2 focus-visible:ring-brand-500"
            aria-label="Đóng chi tiết"
            data-testid="inbox-close-details"
            @click="closeDetails"
          ><X :size="18" aria-hidden="true" /></button>
        </div>
        <p v-if="detailLoading" role="status" class="text-sm text-ink-600">Đang tải hồ sơ…</p>
        <p v-else-if="detailError" role="alert" class="text-sm text-ink-700">{{ detailError }}</p>
        <div v-else-if="detail" class="space-y-5 text-sm">
          <section aria-labelledby="inbox-details-order" data-testid="inbox-details-order">
            <h3 id="inbox-details-order" class="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">Đơn</h3>
            <template v-if="detail.serviceOrderId">
              <p class="text-ink-900">
                <span class="font-num font-medium">{{ selectedRow?.context.orderCode ?? detail.serviceOrderCode ?? 'Đơn sửa chữa' }}</span>
                <template v-if="selectedRow?.context.orderStatus"> · {{ orderStatusLabel(selectedRow.context.orderStatus) }}</template>
              </p>
              <router-link
                :to="`/console/orders/${encodeURIComponent(detail.serviceOrderId)}`"
                class="mt-1 inline-flex min-h-11 items-center font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
                data-testid="inbox-details-order-link"
              >Mở chi tiết đơn</router-link>
            </template>
            <p v-else class="text-ink-600">Chưa có đơn sửa chữa.</p>
          </section>
          <section aria-labelledby="inbox-details-case" data-testid="inbox-details-case">
            <h3 id="inbox-details-case" class="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">Hồ sơ</h3>
            <p class="font-medium text-ink-900">{{ caseTitle(detail) }}</p>
            <p class="text-xs"><SupportCaseCode :case-id="detail.id" label="Mã hồ sơ" /></p>
            <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-ink-700">
              <dt class="text-ink-500">Trạng thái</dt><dd>{{ supportCaseStatusLabels[detail.status] }}</dd>
              <dt class="text-ink-500">Đang chờ</dt><dd>{{ supportWaitingLabel(detail, auth.user?.id) }}</dd>
              <dt class="text-ink-500">Phụ trách</dt><dd>{{ supportOwnerLabel(detail, auth.user?.id) }}</dd>
              <template v-if="detail.respondBy && !isClosed"><dt class="text-ink-500">Hạn phản hồi</dt><dd class="font-num">{{ formatSupportDate(detail.respondBy) }}</dd></template>
            </dl>
            <p v-if="detail.reason" class="mt-2 whitespace-pre-line text-ink-700 [overflow-wrap:anywhere]">{{ detail.reason }}</p>
            <router-link
              v-if="caseLink"
              :to="caseLink"
              class="mt-1 inline-flex min-h-11 items-center font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
              data-testid="inbox-details-case-link"
            >Mở hồ sơ đầy đủ</router-link>
          </section>
          <section aria-labelledby="inbox-details-person" data-testid="inbox-details-person">
            <h3 id="inbox-details-person" class="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">{{ ROLE_LABELS[selectedChannel as SupportInboxChannel] }}</h3>
            <p class="text-ink-900">{{ selectedRow ? counterpartName(selectedRow) : ROLE_LABELS[selectedChannel as SupportInboxChannel] }}</p>
            <p class="text-xs text-ink-600">Liên hệ và hồ sơ đầy đủ xem trong trang hồ sơ theo quyền của bạn.</p>
          </section>
        </div>
      </aside>
    </div>
  </div>
</template>
