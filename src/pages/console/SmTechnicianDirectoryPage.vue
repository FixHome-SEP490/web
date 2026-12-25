<script setup lang="ts">
// Service Manager: read-only look-up of technicians and one technician's schedule
// (R3-32). The server masks phone and email and omits identity documents,
// addresses, coordinates, wallets and totals; this page only renders what it
// receives, never a free-text time-off reason, and never mutates an account.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { CalendarOff, IdCard, PauseCircle, UserCheck, Users } from 'lucide-vue-next';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleCountCards from '../../components/console/ConsoleCountCards.vue';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsolePagination from '../../components/console/ConsolePagination.vue';
import ConsoleSearch from '../../components/console/ConsoleSearch.vue';
import ConsoleTable, { type ConsoleColumn } from '../../components/console/ConsoleTable.vue';
import { CONSOLE_LOAD_ERROR, consoleField } from '../../components/console/console-ui';
import {
  contactLookupBody,
  smDirectoryApi,
  type AvailabilityState,
  type TechnicianDirectoryRow,
} from '../../api/sm-directory.api';
import { getHttpStatus } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import { useFilterCounts } from '../../composables/useFilterCounts';
import { useQueryChoice, useQueryPage, useQueryState } from '../../composables/useQueryState';
import { queryKeys } from '../../lib/query-keys';
import { looksLikeContactSearch, useDirectorySearch } from '../../composables/useDirectorySearch';
import {
  contactLookupErrorText,
  contactMatchText,
} from './sm-directory-rows';
import TechnicianProfileDrawer from '../../components/console/TechnicianProfileDrawer.vue';
import ConsoleTabs from '../../components/console/ConsoleTabs.vue';
import QuoteRefusalsReport from '../../components/console/QuoteRefusalsReport.vue';
import type { QuoteRefusalDays, QuoteRefusalRow } from '../../api/quote-refusals.api';
import { drawerQuoteLine } from '../../utils/quote-refusals';
import TechnicianCooperationTab from '../../components/console/TechnicianCooperationTab.vue';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateString } from '../../utils/vn-time';

type LoadState = 'idle' | 'loading' | 'ready' | 'denied' | 'error';

const columns: ConsoleColumn[] = [
  { key: 'name', label: 'Thợ' },
  { key: 'contact', label: 'Liên hệ', hideBelow: 'xl' },
  { key: 'account', label: 'Tài khoản' },
  { key: 'availability', label: 'Nhận việc' },
  { key: 'rating', label: 'Đánh giá', hideBelow: 'lg' },
  { key: 'orders', label: 'Đơn hoàn tất', hideBelow: 'xl' },
  { key: 'createdAt', label: 'Ngày tạo', hideBelow: '2xl' },
];

const ACCOUNT_LABELS: Record<string, string> = {
  active: 'Đang hoạt động',
  suspended: 'Tạm khoá',
  locked: 'Đã khoá',
  pending_verification: 'Chưa xác minh',
};
const IDENTITY_LABELS: Record<string, string> = {
  verified: 'Đã xác minh',
  pending: 'Chờ xác minh',
  rejected: 'Bị từ chối',
  none: 'Chưa xác minh',
};
const AVAILABILITY_LABELS: Record<string, string> = {
  receiving: 'Đang nhận việc',
  paused: 'Tạm dừng nhận việc',
  off_hours: 'Ngoài giờ làm',
  time_off: 'Đang nghỉ',
  no_schedule: 'Chưa có lịch',
};
const label = (table: Record<string, string>, value: unknown, fallback = 'Chưa rõ') =>
  table[String(value ?? '').trim().toLowerCase()] ?? fallback;

const auth = useAuthStore();
const canRead = computed(() => auth.hasPermission('user:read_all'));
// Every read is tied to this signature: a different token, account, role or
// permission set must never show the previous principal's rows or drawer.
const principal = computed(() =>
  [
    auth.token ?? '',
    auth.user?.id ?? '',
    String(auth.userRole ?? ''),
    [...auth.permissions].sort().join(','),
  ].join('|'),
);

// V3 A02: filters and page live in the address, so going back from an order or a case lands on the same list.
// L07: a phone number or email typed in the box is searched but never written to the address.
const search = useDirectorySearch();
const verificationStatus = useQueryChoice<string>('verification', ['', 'verified', 'pending', 'rejected'], '');
const availability = useQueryChoice<AvailabilityState | ''>('availability', ['', 'receiving', 'paused', 'off_hours', 'time_off', 'no_schedule'], '');
const page = useQueryPage();
const pageSize = 20;
// V3 C05: "Nghỉ & quay lại" only for an account that may read it; the tab says "Chưa khả dụng" when the server has no API.
const canReadCooperation = computed(() => auth.hasPermission('technician_cooperation:read'));
// Part B: "Báo giá bị từ chối" only with quote_report:read (SM and Admin by default); without it the tab is hidden.
const canReadQuoteReport = computed(() => auth.hasPermission('quote_report:read'));
const tab = useQueryChoice<'list' | 'cooperation' | 'refusals'>('tab', ['list', 'cooperation', 'refusals'], 'list');
const showCooperation = computed(() => canReadCooperation.value && tab.value === 'cooperation');
const showRefusals = computed(() => canReadQuoteReport.value && tab.value === 'refusals');
const directoryTabs = computed(() => [
  { key: 'list' as const, label: 'Danh sách KTV', testId: 'directory-tab-list' },
  ...(canReadCooperation.value ? [{ key: 'cooperation' as const, label: 'Nghỉ & quay lại', testId: 'directory-tab-cooperation' }] : []),
  ...(canReadQuoteReport.value ? [{ key: 'refusals' as const, label: 'Báo giá bị từ chối', testId: 'directory-tab-refusals' }] : []),
]);
// FH-10: count cards. Each is one filter of the list, counted by the server for the same search; a phone or email
// search never goes into them (the exact look-up ignores filters), so the cards then count everyone.
type TechnicianCard = 'all' | 'receiving' | 'paused' | 'time_off' | 'pending';
const cardQuery = (card: TechnicianCard) => ({
  verificationStatus: card === 'pending' ? 'pending' : '',
  availability: (card === 'all' || card === 'pending' ? '' : card) as AvailabilityState | '',
});
const cardSearch = computed(() => (looksLikeContactSearch(search.value) ? '' : search.value.trim()));
const { counts: cardCounts, supported: cardsSupported, loading: cardsLoading, reload: reloadCards } = useFilterCounts<TechnicianCard>({
  key: () => queryKeys.directoryCounts('technicians', `${auth.user?.id ?? ''}|${auth.userRole ?? ''}`, { search: cardSearch.value }),
  cards: ['all', 'receiving', 'paused', 'time_off', 'pending'],
  enabled: () => canRead.value && !!auth.token && !showCooperation.value && !showRefusals.value,
  // Asked with the search only: each card sets both filters itself, so its number is the list it opens.
  read: async () => {
    const { availability: byAvailability, verificationStatus: byVerification } =
      await smDirectoryApi.technicianCounts(cardSearch.value, { accessToken: auth.token ?? '', signal: new AbortController().signal });
    const { all, receiving, paused, time_off } = byAvailability;
    return { all, receiving, paused, time_off, pending: byVerification.pending };
  },
});
const cards = computed(() => [
  { key: 'all' as const, label: 'Tất cả thợ', count: cardCounts.value?.all ?? null, icon: Users },
  { key: 'receiving' as const, label: 'Đang nhận việc', count: cardCounts.value?.receiving ?? null, icon: UserCheck },
  { key: 'paused' as const, label: 'Tạm dừng nhận', count: cardCounts.value?.paused ?? null, icon: PauseCircle },
  { key: 'time_off' as const, label: 'Đang nghỉ', count: cardCounts.value?.time_off ?? null, icon: CalendarOff },
  { key: 'pending' as const, label: 'Chờ xác minh', count: cardCounts.value?.pending ?? null, icon: IdCard },
]);
const activeCard = computed<TechnicianCard | null>({
  get: () => (['all', 'receiving', 'paused', 'time_off', 'pending'] as const).find((card) => {
    const query = cardQuery(card);
    return query.verificationStatus === verificationStatus.value && query.availability === availability.value;
  }) ?? null,
  set: (card) => {
    const query = cardQuery(card ?? 'all');
    if (looksLikeContactSearch(search.value)) search.value = '';
    verificationStatus.value = query.verificationStatus;
    availability.value = query.availability;
  },
});
const rows = ref<TechnicianDirectoryRow[]>([]);
const total = ref(0);
const state = ref<LoadState>('idle');
const loadError = ref('');
/** L07(b): set while the rows come from the exact phone/email look-up (POST, never in the address). */
const contactMatch = ref<{ match: 'phone' | 'email' | null } | null>(null);
const loading = computed(() => state.value === 'loading');
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));
const hasFilters = computed(
  () => search.value.trim() !== '' || verificationStatus.value !== '' || availability.value !== '',
);

let listGeneration = 0;
let listController: AbortController | null = null;

/** The profile on screen, by exact id; the drawer reads it itself. */
const openPerson = ref<{ id: string; row: TechnicianDirectoryRow | null; quoteLine: string } | null>(null);
/** FH-05: ?technician=<id> opens that profile whatever page or filter the list is on, then leaves the address. */
const linkedTechnician = useQueryState<string>('technician',
  value => value && /^[a-zA-Z0-9_-]{1,96}$/.test(value) ? value : '',
  value => value || undefined);

function abortReads() {
  listGeneration += 1;
  listController?.abort();
  listController = null;
}

/** Drops the rows on screen, keeping the chosen filters and page. */
function clearVisibleData() {
  abortReads();
  rows.value = [];
  total.value = 0;
  state.value = 'idle';
  loadError.value = '';
}

/** Drops every row, the drawer and the page position of the previous principal. */
function clearAll() {
  clearVisibleData();
  openPerson.value = null;
  page.value = 1;
}

async function loadList() {
  const accessToken = auth.token ?? '';
  if (!canRead.value || !accessToken) {
    clearAll();
    state.value = 'denied';
    return;
  }
  const run = ++listGeneration;
  listController?.abort();
  const controller = new AbortController();
  listController = controller;
  const signature = principal.value;
  state.value = 'loading';
  loadError.value = '';
  const contactText = looksLikeContactSearch(search.value) ? search.value.trim() : '';
  contactMatch.value = null;
  try {
    const found = contactText
      ? await smDirectoryApi.contactLookupTechnicians(contactLookupBody(contactText), { page: page.value, pageSize }, { accessToken, signal: controller.signal })
      : null;
    const result = found ?? await smDirectoryApi.listTechnicians(
      {
        page: page.value,
        pageSize,
        search: search.value.trim() || undefined,
        verificationStatus: verificationStatus.value || undefined,
        availability: availability.value || undefined,
      },
      { accessToken, signal: controller.signal },
    );
    if (run !== listGeneration || signature !== principal.value) return;
    rows.value = result.items;
    total.value = result.total;
    contactMatch.value = found ? { match: found.match } : null;
    state.value = 'ready';
  } catch (reason) {
    if (run !== listGeneration || signature !== principal.value || controller.signal.aborted) return;
    rows.value = [];
    total.value = 0;
    const statusCode = getHttpStatus(reason) ?? 0;
    if (contactText && statusCode !== 401) {
      // The look-up has its own refusals (400, 403, 429, 503), each said in its own words.
      state.value = 'error';
      loadError.value = contactLookupErrorText(statusCode);
      return;
    }
    if ([401, 403].includes(statusCode)) {
      clearAll();
      state.value = 'denied';
      return;
    }
    state.value = 'error';
    loadError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (listController === controller) listController = null;
  }
}

function openDetail(row: TechnicianDirectoryRow) {
  if (canRead.value && auth.token) openPerson.value = { id: row.id, row, quoteLine: '' };
}

/** The link names one person: it opens by id whatever page, search or filter the list is on. */
function openLinkedTechnician() {
  const id = linkedTechnician.value;
  if (!id) return;
  linkedTechnician.value = '';
  if (canRead.value) openPerson.value = { id, row: null, quoteLine: '' };
}

/** Part B: a report row carries only the id; the drawer reads the profile and says when it cannot. */
function openFromReport(reportRow: QuoteRefusalRow, days: QuoteRefusalDays) {
  if (canRead.value && auth.token) openPerson.value = { id: reportRow.technicianId, row: null, quoteLine: drawerQuoteLine(reportRow, days) };
}

function closeDrawer() {
  openPerson.value = null;
}

function onDrawerDenied() {
  clearAll();
  state.value = 'denied';
}

function resetFilters() {
  search.value = '';
  verificationStatus.value = '';
  availability.value = '';
}

let revalidating = false;

/**
 * Re-entry or focus: the protected read endpoints are the authority on the
 * staff session, so stale rows are dropped before fresh data arrives. Filters
 * and page are kept; the open profile reads itself again.
 */
async function revalidate() {
  if (revalidating) return;
  revalidating = true;
  try {
    clearVisibleData();
    if (!canRead.value || !(auth.token ?? '')) {
      clearAll();
      state.value = 'denied';
      return;
    }
    await loadList();
  } finally {
    revalidating = false;
  }
}

function onWindowFocus() {
  void revalidate();
}

function onVisibilityChange() {
  if (typeof document === 'undefined') return;
  // A hidden tab must not keep the previous rows or drawer in memory.
  if (document.visibilityState === 'hidden') {
    clearVisibleData();
    return;
  }
  void revalidate();
}

onMounted(() => {
  if (canRead.value) void loadList();
  else state.value = 'denied';
  openLinkedTechnician();
  if (typeof window !== 'undefined') window.addEventListener('focus', onWindowFocus);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
});

watch(linkedTechnician, openLinkedTechnician);

watch(principal, () => {
  clearAll();
  if (canRead.value) void loadList();
  else state.value = 'denied';
});

watch([search, verificationStatus, availability], () => {
  if (!canRead.value) return;
  if (page.value !== 1) page.value = 1;
  else void loadList();
});

watch(page, (nextPage, previousPage) => {
  if (nextPage !== previousPage) void loadList();
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('focus', onWindowFocus);
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
  abortReads();
});
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader
      class="animate-slide-up"
      title="Tra cứu thợ"
      :count="state === 'ready' && !showCooperation && !showRefusals ? total : null"
      subtitle="Chỉ đọc: liên hệ đã được máy chủ che, không có CCCD, địa chỉ, ví hay tổng tiền."
    />

    <ConsoleTabs v-if="directoryTabs.length > 1" v-model="tab" :tabs="directoryTabs" aria-label="Danh bạ kỹ thuật viên" />
    <TechnicianCooperationTab v-if="showCooperation" />
    <template v-else-if="showRefusals">
      <QuoteRefusalsReport :can-export="auth.hasRole('ADMIN')" @open="openFromReport" />
    </template>
    <template v-else>
      <ConsoleCountCards v-if="state !== 'denied' && cardsSupported" v-model="activeCard" class="animate-slide-up-delay-1" :cards="cards" clear-to="all" group-label="Lọc thợ theo tình trạng" :loading="cardsLoading" @retry="reloadCards" />
      <div class="animate-slide-up-delay-1 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200/90 bg-white p-3 shadow-(--shadow-e1)">
        <ConsoleSearch v-model="search" :maxlength="100" placeholder="Tên (không dấu cũng được), số điện thoại hoặc mã" label="Tìm thợ" />
        <select v-model="verificationStatus" :class="consoleField" aria-label="Trạng thái xác minh">
          <option value="">Tất cả xác minh</option>
          <option value="verified">Đã xác minh</option>
          <option value="pending">Chờ xác minh</option>
          <option value="rejected">Bị từ chối</option>
        </select>
        <select v-model="availability" :class="consoleField" aria-label="Trạng thái nhận việc">
          <option value="">Tất cả nhận việc</option>
          <option value="receiving">Đang nhận việc</option>
          <option value="paused">Tạm dừng nhận việc</option>
          <option value="off_hours">Ngoài giờ làm</option>
          <option value="time_off">Đang nghỉ</option>
          <option value="no_schedule">Chưa có lịch</option>
        </select>
        <button
          v-if="hasFilters"
          type="button"
          class="inline-flex h-9 cursor-pointer items-center rounded-[var(--radius-sm)] border border-ink-200 bg-ink-50 px-3 text-xs font-semibold text-ink-700 transition-colors hover:bg-ink-100 hover:text-ink-900"
          @click="resetFilters"
        >
          Đặt lại
        </button>
      </div>

      <div class="animate-slide-up-delay-2 space-y-5">
        <p
          v-if="state === 'denied'"
          role="alert"
          class="rounded-[var(--radius-md)] border border-warning-200 bg-warning-50 px-5 py-8 text-center text-sm text-warning-800"
          data-testid="technician-denied"
        >
          Bạn không có quyền tra cứu danh bạ thợ.
        </p>
        <ConsoleLoadError v-else-if="state === 'error'" :message="loadError" @retry="loadList" />
        <template v-else>
          <p v-if="contactMatch && state === 'ready'" class="text-xs text-ink-600" role="status" data-testid="directory-contact-match">{{ contactMatchText(contactMatch.match) }}</p>
          <ConsoleTable
            :columns="columns"
            :rows="rows"
            :loading="loading"
            :row-test-id="(row: TechnicianDirectoryRow) => `technician-row-${row.id}`"
            empty-text="Không tìm thấy thợ phù hợp."
          >
            <template #cell-name="{ row }">
              <button
                type="button"
                class="block max-w-full cursor-pointer truncate text-left font-semibold text-ink-900 transition-colors hover:text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                @click="openDetail(row)"
              >
                {{ row.fullName }}
              </button>
              <span class="block truncate font-num text-xs text-ink-500">{{ row.code }}</span>
            </template>
            <template #cell-contact="{ row }">
              <span class="block truncate font-num text-ink-700">{{ row.maskedPhone ?? '—' }}</span>
              <span class="block truncate text-xs text-ink-500">{{ row.maskedEmail ?? '—' }}</span>
            </template>
            <template #cell-account="{ row }">
              <span class="block text-ink-800">{{ label(ACCOUNT_LABELS, row.accountStatus) }}</span>
              <span class="block text-xs text-ink-500">{{ label(IDENTITY_LABELS, row.identityStatus) }}</span>
            </template>
            <template #cell-availability="{ row }">
              <span v-if="row.availability.certainty === 'unknown'" class="text-ink-500">Chưa xác định</span>
              <span v-else class="text-ink-800">{{ label(AVAILABILITY_LABELS, row.availability.state) }}</span>
            </template>
            <template #cell-rating="{ row }">
              <span class="whitespace-nowrap font-num text-ink-800">
                {{ row.averageRating !== null ? row.averageRating.toFixed(1) : '—' }}
                <span class="text-xs text-ink-500">({{ row.ratingCount }})</span>
              </span>
            </template>
            <template #cell-orders="{ row }">
              <span class="font-num text-ink-800">{{ row.completedOrdersCount ?? '—' }}</span>
            </template>
            <template #cell-createdAt="{ row }">
              <span class="whitespace-nowrap font-num text-ink-600">{{ vnDateString(row.createdAt) }}</span>
            </template>
          </ConsoleTable>
          <ConsolePagination v-model:page="page" :total-pages="totalPages" :total="total" :page-size="pageSize" :disabled="loading" />
        </template>
      </div>

    </template>

    <TechnicianProfileDrawer
      :person-id="openPerson?.id ?? null"
      :preview="openPerson?.row ?? null"
      :quote-line="openPerson?.quoteLine ?? ''"
      @close="closeDrawer"
      @denied="onDrawerDenied"
    />
  </div>
</template>
