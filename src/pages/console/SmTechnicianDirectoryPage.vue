<script setup lang="ts">
// Service Manager: read-only look-up of technicians and one technician's schedule
// (R3-32). The server masks phone and email and omits identity documents,
// addresses, coordinates, wallets and totals; this page only renders what it
// receives, never a free-text time-off reason, and never mutates an account.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { CalendarOff, IdCard, PauseCircle, UserCheck, Users, X } from 'lucide-vue-next';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleCountCards from '../../components/console/ConsoleCountCards.vue';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsolePagination from '../../components/console/ConsolePagination.vue';
import ConsoleSearch from '../../components/console/ConsoleSearch.vue';
import ConsoleTable, { type ConsoleColumn } from '../../components/console/ConsoleTable.vue';
import { CONSOLE_LOAD_ERROR, consoleField } from '../../components/console/console-ui';
import {
  orderStatusLabel,
  reviewStageLabel,
  skillLevelLabel,
} from '../../components/console/console-labels';
import {
  contactLookupBody,
  smDirectoryApi,
  type AvailabilityState,
  type TechnicianDirectoryDetail,
  type TechnicianDirectoryRow,
  type TechnicianSchedule,
} from '../../api/sm-directory.api';
import { getHttpStatus } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import { useFilterCounts } from '../../composables/useFilterCounts';
import { useQueryChoice, useQueryPage } from '../../composables/useQueryState';
import { queryKeys } from '../../lib/query-keys';
import { looksLikeContactSearch, useDirectorySearch } from '../../composables/useDirectorySearch';
import {
  contactLookupErrorText,
  contactMatchText,
  DIRECTORY_ROWS_SHOWN,
  orderRowText,
  scheduleTimeZoneLabel,
  serviceAreaSummary,
  supportCodesText,
  supportRowText,
  warrantyRowText,
  workingHoursOn,
} from './sm-directory-rows';
import ContactRevealLine from '../../components/console/ContactRevealLine.vue';
import DirectorySection from '../../components/console/DirectorySection.vue';
import DirectoryContextLine from '../../components/console/DirectoryContextLine.vue';
import { useDialogFocus } from '../../composables/useDialogFocus';
import ConsoleTabs from '../../components/console/ConsoleTabs.vue';
import QuoteRefusalsReport from '../../components/console/QuoteRefusalsReport.vue';
import type { QuoteRefusalDays, QuoteRefusalRow } from '../../api/quote-refusals.api';
import { drawerQuoteLine, quoteStats30dLine } from '../../utils/quote-refusals';
import TechnicianCooperationTab from '../../components/console/TechnicianCooperationTab.vue';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateString, vnDateTimeString, vnDayKey, weekdayOfKey } from '../../utils/vn-time';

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
const VISIT_LABELS: Record<string, string> = {
  scheduled: 'Đã đặt lịch',
  attended: 'Đã có mặt',
  missed: 'Vắng mặt',
  cancelled: 'Đã huỷ',
};
const REVIEW_MODE_LABELS: Record<string, string> = {
  online: 'Trực tuyến',
  in_person: 'Tại trụ sở',
};
const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

const label = (table: Record<string, string>, value: unknown, fallback = 'Chưa rõ') =>
  table[String(value ?? '').trim().toLowerCase()] ?? fallback;

function lineForReviewMode(row: TechnicianDirectoryDetail): string {
  const mode = row.profileStatus.reviewMode;
  if (!mode) return 'Chưa rõ hình thức duyệt';
  return REVIEW_MODE_LABELS[mode] ?? 'Chưa rõ hình thức duyệt';
}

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
// Part B: the report line shown in the drawer when it was opened from the report.
const drawerQuote = ref('');
// Opened from the report: the report's own period. Otherwise the profile's 30-day figure (hidden when null).
const drawerQuoteText = computed(() => {
  if (drawerQuote.value) return drawerQuote.value;
  const stats = detail.value?.quoteStats30d;
  return canReadQuoteReport.value && stats ? quoteStats30dLine(stats) : '';
});
const reportOpenError = ref('');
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

const drawerOpen = ref(false);
const techDrawerDialog = ref<HTMLElement | null>(null);
const { onDialogKeydown: onTechDrawerKeydown } = useDialogFocus(
  techDrawerDialog,
  () => drawerOpen.value,
  () => { closeDrawer(); },
);
const selected = ref<TechnicianDirectoryRow | null>(null);
const detail = ref<TechnicianDirectoryDetail | null>(null);
const detailLoading = ref(false);
const detailError = ref('');
const schedule = ref<TechnicianSchedule | null>(null);
const scheduleLoading = ref(false);
const scheduleError = ref('');
const scheduleFrom = ref(vnDayKey());
const scheduleDays = ref(7);
// `/console/reputation` is a Service Manager page (its route has no ADMIN role),
// so the link is shown only when both the section and the role allow it.
const canOpenReputation = computed(
  () => auth.hasRole('SERVICE_MANAGER') && detail.value?.availableSections.reputation === true,
);

// L07e: the drawer header and folded parts. Lists show 5 rows, then "Xem thêm" shows the rest the server sent.
const contact = computed(() => {
  const source = detail.value ?? selected.value;
  return source ? { phone: source.maskedPhone, email: source.maskedEmail } : null;
});
const headerBadges = computed(() => {
  const source = detail.value ?? selected.value;
  if (!source) return [];
  const availabilityText = source.availability.certainty === 'unknown' ? 'Chưa xác định nhận việc' : label(AVAILABILITY_LABELS, source.availability.state);
  return [
    { key: 'identity', text: label(IDENTITY_LABELS, source.identityStatus), good: source.identityStatus === 'verified' },
    { key: 'availability', text: availabilityText, good: source.availability.certainty !== 'unknown' && source.availability.state === 'receiving' },
  ];
});
const expandedLists = ref<string[]>([]);
function shownRows<T>(list: T[] | null | undefined, key: string): T[] {
  const all = list ?? [];
  return expandedLists.value.includes(key) ? all : all.slice(0, DIRECTORY_ROWS_SHOWN);
}
function toggleRows(key: string) {
  expandedLists.value = expandedLists.value.includes(key)
    ? expandedLists.value.filter((item) => item !== key)
    : [...expandedLists.value, key];
}
const todaySummary = computed(() => {
  const current = detail.value;
  if (!current) return '';
  const today = vnDayKey();
  const hours = workingHoursOn(current.schedules, weekdayOfKey(today)) || 'Không có giờ làm';
  const plan = schedule.value;
  if (!plan || !plan.availableSections.orders || !plan.scheduledOrders) return hours;
  const orders = plan.scheduledOrders.filter((order) => order.scheduledAt && vnDayKey(order.scheduledAt) === today).length;
  return `${hours} · ${orders} đơn`;
});
const skillSummary = computed(() => [...new Set((detail.value?.skills ?? []).map((skill) => skill.serviceName))].join(' · '));

let detailGeneration = 0;
let detailController: AbortController | null = null;
let scheduleGeneration = 0;
let scheduleController: AbortController | null = null;

function abortReads() {
  listGeneration += 1;
  listController?.abort();
  listController = null;
  detailGeneration += 1;
  detailController?.abort();
  detailController = null;
  scheduleGeneration += 1;
  scheduleController?.abort();
  scheduleController = null;
}

/** Drops the rows and drawer on screen, keeping the chosen filters and page. */
function clearVisibleData() {
  abortReads();
  rows.value = [];
  total.value = 0;
  state.value = 'idle';
  loadError.value = '';
  drawerOpen.value = false;
  selected.value = null;
  detail.value = null;
  detailLoading.value = false;
  detailError.value = '';
  schedule.value = null;
  scheduleLoading.value = false;
  scheduleError.value = '';
}

/** Drops every row, the drawer and the page position of the previous principal. */
function clearAll() {
  clearVisibleData();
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

async function loadSchedule(
  id: string,
  fromDate: string,
  days: number,
  signature: string,
  accessToken: string,
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) return;
  const run = ++scheduleGeneration;
  scheduleController?.abort();
  const controller = new AbortController();
  scheduleController = controller;
  scheduleLoading.value = true;
  scheduleError.value = '';
  try {
    const result = await smDirectoryApi.getTechnicianSchedule(
      id,
      { fromDate, days },
      { accessToken, signal: controller.signal },
    );
    if (run !== scheduleGeneration || signature !== principal.value || selected.value?.id !== id) return;
    schedule.value = result;
  } catch (reason) {
    if (run !== scheduleGeneration || signature !== principal.value || controller.signal.aborted) return;
    schedule.value = null;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) {
      clearAll();
      state.value = 'denied';
      return;
    }
    scheduleError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (run === scheduleGeneration) scheduleLoading.value = false;
    if (scheduleController === controller) scheduleController = null;
  }
}

async function openDetail(row: TechnicianDirectoryRow, prefetched: TechnicianDirectoryDetail | null = null, quoteLine = '') {
  const accessToken = auth.token ?? '';
  if (!canRead.value || !accessToken) return;
  const run = ++detailGeneration;
  detailController?.abort();
  scheduleGeneration += 1;
  scheduleController?.abort();
  scheduleController = null;
  const controller = new AbortController();
  detailController = controller;
  const signature = principal.value;
  drawerOpen.value = true;
  selected.value = row;
  drawerQuote.value = quoteLine;
  detail.value = null;
  detailError.value = '';
  detailLoading.value = true;
  expandedLists.value = [];
  schedule.value = null;
  scheduleError.value = '';
  scheduleLoading.value = false;
  scheduleFrom.value = vnDayKey();
  scheduleDays.value = 7;
  try {
    const fresh = prefetched ?? await smDirectoryApi.getTechnician(row.id, {
      accessToken,
      signal: controller.signal,
    });
    if (run !== detailGeneration || signature !== principal.value || selected.value?.id !== row.id) return;
    detail.value = fresh;
    await loadSchedule(row.id, scheduleFrom.value, scheduleDays.value, signature, accessToken);
  } catch (reason) {
    if (run !== detailGeneration || signature !== principal.value || controller.signal.aborted) return;
    detail.value = null;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) {
      clearAll();
      state.value = 'denied';
      return;
    }
    detailError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (run === detailGeneration) detailLoading.value = false;
    if (detailController === controller) detailController = null;
  }
}

/** Part B: a report row carries only the id, so the profile is read first and then opened as a directory row. */
let reportOpenRun = 0;
async function openFromReport(reportRow: QuoteRefusalRow, days: QuoteRefusalDays) {
  const accessToken = auth.token ?? '';
  if (!canRead.value || !accessToken) return;
  const current = ++reportOpenRun;
  const signature = principal.value;
  reportOpenError.value = '';
  try {
    const fresh = await smDirectoryApi.getTechnician(reportRow.technicianId, { accessToken, signal: new AbortController().signal });
    if (current !== reportOpenRun || signature !== principal.value) return;
    await openDetail(fresh, fresh, drawerQuoteLine(reportRow, days));
  } catch {
    if (current !== reportOpenRun) return;
    reportOpenError.value = 'Chưa mở được hồ sơ thợ. Bạn thử lại sau ít phút.';
  }
}

function closeDrawer() {
  detailGeneration += 1;
  detailController?.abort();
  detailController = null;
  scheduleGeneration += 1;
  scheduleController?.abort();
  scheduleController = null;
  drawerOpen.value = false;
  selected.value = null;
  drawerQuote.value = '';
  detail.value = null;
  detailLoading.value = false;
  detailError.value = '';
  schedule.value = null;
  scheduleLoading.value = false;
  scheduleError.value = '';
}

function resetFilters() {
  search.value = '';
  verificationStatus.value = '';
  availability.value = '';
}

let revalidating = false;

/**
 * Re-entry or focus: the protected read endpoints are the authority on the
 * staff session, so stale rows, drawer sections and links are dropped before
 * fresh data arrives. Filters and page are kept; one drawer is re-opened only
 * when its row is still in the fresh list.
 */
async function revalidate() {
  if (revalidating) return;
  revalidating = true;
  try {
    const openId = drawerOpen.value ? selected.value?.id ?? null : null;
    clearVisibleData();
    if (!canRead.value || !(auth.token ?? '')) {
      clearAll();
      state.value = 'denied';
      return;
    }
    await loadList();
    if (openId && state.value === 'ready') {
      const freshRow = rows.value.find((row) => row.id === openId);
      if (freshRow) await openDetail(freshRow);
    }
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
  if (typeof window !== 'undefined') window.addEventListener('focus', onWindowFocus);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
});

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

watch([scheduleDays, scheduleFrom], () => {
  const row = selected.value;
  const accessToken = auth.token ?? '';
  if (!drawerOpen.value || !detail.value || !row || !scheduleFrom.value || !accessToken) return;
  void loadSchedule(row.id, scheduleFrom.value, scheduleDays.value, principal.value, accessToken);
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
      <p v-if="reportOpenError" class="text-xs text-danger-700" role="alert" data-testid="quote-refusals-open-error">{{ reportOpenError }}</p>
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

    <Teleport to="body">
      <Transition name="fh-drawer">
        <div
          v-if="drawerOpen && selected"
          ref="techDrawerDialog"
          class="fixed inset-0 z-50 flex justify-end bg-ink-950/45 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sm-technician-title"
          data-testid="technician-drawer"
          @click.self="closeDrawer"
          @keydown="onTechDrawerKeydown"
        >
          <section class="fh-drawer-panel flex h-full w-full max-w-2xl flex-col overflow-y-auto overscroll-contain border-l border-ink-200 bg-white shadow-(--shadow-e3)">
            <header class="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ink-200/80 bg-ink-25/95 px-6 py-4 backdrop-blur">
              <div class="min-w-0">
                <h2 id="sm-technician-title" class="truncate text-lg font-semibold text-ink-900">{{ selected.fullName }}</h2>
                <p class="mt-1 flex flex-wrap items-center gap-1.5 text-xs" data-testid="technician-drawer-badges">
                  <span class="font-num text-ink-500">{{ selected.code }}</span>
                  <span
                    v-for="badge in headerBadges"
                    :key="badge.key"
                    class="rounded-full px-2 py-0.5 font-medium"
                    :class="badge.good ? 'bg-success-50 text-success-800' : 'bg-ink-100 text-ink-700'"
                  >{{ badge.text }}</span>
                </p>
                <ContactRevealLine
                  v-if="contact"
                  kind="technician"
                  :person-id="selected.id"
                  :masked-phone="contact.phone"
                  :masked-email="contact.email"
                  data-testid="technician-drawer-contact"
                />
                <p v-if="drawerQuoteText" class="mt-1 text-xs text-ink-700" data-testid="technician-drawer-quote-line">{{ drawerQuoteText }}</p>
              </div>
              <button type="button" class="cursor-pointer rounded-lg p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-900" aria-label="Đóng" @click="closeDrawer">
                <X :size="18" aria-hidden="true" />
              </button>
            </header>

            <div class="space-y-6 px-6 py-5 text-sm">
              <p v-if="detailLoading" class="text-sm text-ink-500" role="status">Đang tải hồ sơ thợ…</p>
              <p v-else-if="detailError" role="alert" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-4 py-3 text-danger-800">{{ detailError }}</p>

              <template v-else-if="detail">
                <section aria-label="Thông tin chung">
                  <dl class="grid grid-cols-2 gap-x-5 gap-y-2 rounded-[var(--radius-sm)] border border-ink-200/80 bg-ink-50/70 px-4 py-3 text-xs">
                    <div><dt class="text-ink-500">Tài khoản</dt><dd class="text-ink-900">{{ label(ACCOUNT_LABELS, detail.accountStatus) }}</dd></div>
                    <div><dt class="text-ink-500">Điểm uy tín</dt><dd class="font-num text-ink-900">{{ detail.reputationPoints }}</dd></div>
                    <div><dt class="text-ink-500">Đánh giá</dt><dd class="font-num text-ink-900">{{ detail.averageRating !== null ? `${detail.averageRating.toFixed(1)} (${detail.ratingCount})` : 'Chưa có đánh giá' }}</dd></div>
                    <div><dt class="text-ink-500">Kinh nghiệm</dt><dd class="font-num text-ink-900">{{ detail.yearsExperience !== null ? `${detail.yearsExperience} năm` : '—' }}</dd></div>
                    <div><dt class="text-ink-500">Bán kính phục vụ</dt><dd class="font-num text-ink-900">{{ detail.serviceRadiusKm !== null ? `${detail.serviceRadiusKm} km` : '—' }}</dd></div>
                    <div class="min-w-0"><dt class="text-ink-500">Mã tài khoản</dt><dd class="break-all font-num text-xs text-ink-600">{{ detail.id }}</dd></div>
                  </dl>
                  <p v-if="detail.availability.newJobBannedUntil && new Date(detail.availability.newJobBannedUntil) > new Date()" class="mt-2 text-xs text-danger-700" data-testid="sm-job-ban">
                    Tạm ngưng nhận đơn mới tới <span class="font-num">{{ vnDateTimeString(detail.availability.newJobBannedUntil) }}</span> (từ chối bảo hành không chính đáng). Bảo hành vẫn nhận bình thường.
                  </p>
                  <p v-if="detail.availability.workSuspendedUntil" class="mt-2 text-xs text-danger-700">
                    Tạm khoá nhận việc tới <span class="font-num">{{ vnDateTimeString(detail.availability.workSuspendedUntil) }}</span>
                  </p>
                </section>

                <div class="divide-y divide-ink-100">
                  <DirectorySection v-if="detail.availableSections.orders" title="Đơn sửa chữa" :count="detail.recentOrders?.length ?? 0" default-open data-testid="directory-section-orders">
                    <p v-if="detail.orderCounts" class="text-xs text-ink-700">
                      <span v-for="(count, status) in detail.orderCounts" :key="status" class="mr-2">{{ orderStatusLabel(status) }}: <span class="font-num">{{ count }}</span></span>
                    </p>
                    <ul v-if="detail.recentOrders?.length" class="divide-y divide-ink-100 text-xs">
                      <li v-for="order in shownRows(detail.recentOrders, 'orders')" :key="order.id" class="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="directory-order-row">
                        <div class="min-w-0">
                          <router-link :to="`/console/orders/${encodeURIComponent(order.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ orderRowText(order).title }}</router-link>
                          <span class="block text-ink-500">{{ orderRowText(order).meta }}</span>
                        </div>
                        <!-- V3 A02: one technician can hold several orders; each row filters the queue by its own ID. -->
                        <router-link
                          v-if="detail.availableSections.support"
                          :to="`/console/support?serviceOrderId=${encodeURIComponent(order.id)}`"
                          class="basis-full font-medium text-brand-700 hover:underline"
                          data-testid="directory-order-support"
                        >
                          Xem yêu cầu liên quan
                        </router-link>
                      </li>
                    </ul>
                    <p v-else class="pb-2 text-xs text-ink-500">Chưa có đơn gần đây.</p>
                    <button v-if="(detail.recentOrders?.length ?? 0) > DIRECTORY_ROWS_SHOWN" type="button" class="mb-2 inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :aria-expanded="expandedLists.includes('orders')" data-testid="directory-more-orders" @click="toggleRows('orders')">{{ expandedLists.includes('orders') ? 'Thu gọn' : `Xem thêm ${(detail.recentOrders?.length ?? 0) - DIRECTORY_ROWS_SHOWN} đơn` }}</button>
                  </DirectorySection>

                  <DirectorySection v-if="detail.availableSections.support" title="Yêu cầu hỗ trợ" :count="detail.supportCases?.length ?? 0" data-testid="directory-section-support">
                    <ul v-if="detail.supportCases?.length" class="divide-y divide-ink-100 text-xs">
                      <li v-for="item in shownRows(detail.supportCases, 'support')" :key="item.id" class="py-2" data-testid="directory-support-row">
                        <router-link :to="`/console/support/${encodeURIComponent(item.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ supportRowText(item).title }}</router-link>
                        <span class="block text-ink-500">{{ supportRowText(item).meta }}</span>
                        <span v-if="supportCodesText(item)" class="block text-ink-500" data-testid="directory-support-codes">{{ supportCodesText(item) }}</span>
                        <DirectoryContextLine :context="item.context" :can-open-order="detail.availableSections.orders" />
                      </li>
                    </ul>
                    <p v-else class="pb-2 text-xs text-ink-500">Chưa có yêu cầu hỗ trợ.</p>
                    <button v-if="(detail.supportCases?.length ?? 0) > DIRECTORY_ROWS_SHOWN" type="button" class="mb-2 inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :aria-expanded="expandedLists.includes('support')" data-testid="directory-more-support" @click="toggleRows('support')">{{ expandedLists.includes('support') ? 'Thu gọn' : `Xem thêm ${(detail.supportCases?.length ?? 0) - DIRECTORY_ROWS_SHOWN} yêu cầu` }}</button>
                    <router-link
                      v-if="detail.currentOrder && !detail.recentOrders?.some(order => order.id === detail?.currentOrder?.id)"
                      :to="`/console/support?serviceOrderId=${encodeURIComponent(detail.currentOrder.id)}`"
                      class="mb-2 inline-block text-xs font-medium text-brand-700 hover:underline"
                      data-testid="directory-current-order-support"
                    >
                      Xem yêu cầu liên quan · {{ detail.currentOrder.serviceName || detail.currentOrder.code || 'đơn đang làm' }}
                    </router-link>
                  </DirectorySection>

                  <DirectorySection v-if="detail.availableSections.warranty" title="Bảo hành" :count="detail.warrantyClaims?.length ?? 0" default-open data-testid="directory-section-warranty">
                    <template #action>
                      <!-- L07: the warranty queue reads ?technicianId= and shows every claim of this technician. -->
                      <router-link
                        v-if="detail.warrantyClaims?.length"
                        :to="`/console/warranty?technicianId=${encodeURIComponent(detail.id)}`"
                        class="inline-flex min-h-11 shrink-0 items-center text-xs font-medium text-brand-700 hover:underline"
                        data-testid="directory-warranty-all"
                      >
                        Xem tất cả
                      </router-link>
                    </template>
                    <ul v-if="detail.warrantyClaims?.length" class="divide-y divide-ink-100 text-xs">
                      <li v-for="claim in shownRows(detail.warrantyClaims, 'warranty')" :key="claim.id" class="py-2" data-testid="directory-warranty-row">
                        <router-link :to="`/console/warranty/${encodeURIComponent(claim.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ warrantyRowText(claim).title }}</router-link>
                        <span class="block text-ink-500">{{ warrantyRowText(claim).meta }}</span>
                        <DirectoryContextLine :context="claim.context" :can-open-order="detail.availableSections.orders" />
                      </li>
                    </ul>
                    <p v-else class="pb-2 text-xs text-ink-500">Chưa có phiếu bảo hành.</p>
                  </DirectorySection>

                  <DirectorySection title="Khu vực" :summary="detail.serviceAreas.length ? serviceAreaSummary(detail.serviceAreas) : 'Chưa đăng ký'" data-testid="directory-section-areas">
                    <p class="pb-2 text-xs text-ink-700">
                      <template v-if="detail.serviceAreas.length">
                        {{ detail.serviceAreas.map((area) => `${area.districtName}, ${area.provinceName}`).join(' · ') }}
                      </template>
                      <template v-else>Chưa đăng ký khu vực.</template>
                    </p>
                  </DirectorySection>

                  <DirectorySection title="Nghề" :summary="skillSummary || 'Chưa có nghề'" data-testid="directory-section-skills">
                    <p v-if="detail.categories.length" class="text-xs text-ink-500">Nhóm nghề: {{ detail.categories.map((category) => category.name).join(', ') }}</p>
                    <ul v-if="detail.skills.length" class="my-2 flex flex-wrap gap-1.5 text-xs">
                      <li v-for="skill in detail.skills" :key="skill.id" class="rounded-full border border-ink-200 bg-white px-2.5 py-1 text-ink-800">
                        {{ skill.serviceName }} · {{ skillLevelLabel(skill.level) }}
                        <span class="text-ink-500">· {{ label(IDENTITY_LABELS, skill.verificationStatus) }}<template v-if="!skill.isActive"> · Đã tắt</template></span>
                      </li>
                    </ul>
                    <p v-else class="pb-2 text-xs text-ink-500">Chưa có nghề.</p>
                  </DirectorySection>

                  <DirectorySection title="Hồ sơ duyệt" :summary="label({ verified: 'Đã duyệt hồ sơ', pending: 'Chờ duyệt hồ sơ', rejected: 'Hồ sơ bị từ chối', none: 'Chưa gửi hồ sơ' }, detail.profileStatus.verificationStatus, 'Chưa rõ trạng thái hồ sơ')" data-testid="directory-section-profile">
                    <p class="text-xs text-ink-700">{{ lineForReviewMode(detail) }}</p>
                    <p v-if="detail.profileStatus.reviewStage" class="text-xs text-ink-500">{{ reviewStageLabel(detail.profileStatus.reviewStage) }}</p>
                    <!-- KYC / reviews / visits are valid links only while technician:verify remains granted. -->
                    <div v-if="detail.availableSections.kyc" class="my-2 flex flex-wrap gap-2">
                      <router-link to="/console/technicians" class="rounded-[var(--radius-sm)] border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:underline">Duyệt danh tính</router-link>
                      <router-link to="/console/admin/profile-reviews" class="rounded-[var(--radius-sm)] border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:underline">Duyệt hồ sơ</router-link>
                      <router-link to="/console/office-visits" class="rounded-[var(--radius-sm)] border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:underline">Lịch hẹn trụ sở</router-link>
                    </div>
                  </DirectorySection>

                  <DirectorySection v-if="detail.availableSections.kyc" title="Lịch hẹn trụ sở" :count="detail.officeVisits.length" data-testid="directory-section-visits">
                    <ul v-if="detail.officeVisits.length" class="divide-y divide-ink-100 text-xs">
                      <li v-for="visit in detail.officeVisits" :key="visit.id" class="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span class="text-ink-800">{{ label(VISIT_LABELS, visit.status) }} · {{ visit.officeName }}</span>
                        <span class="font-num text-ink-500">{{ vnDateTimeString(visit.scheduledAt) }}<template v-if="visit.isCurrentAttempt === false"> · Lần trước</template></span>
                      </li>
                    </ul>
                    <p v-else class="pb-2 text-xs text-ink-500">Chưa có lịch hẹn.</p>
                  </DirectorySection>

                  <DirectorySection v-if="detail.availableSections.reputation" title="Thay đổi điểm uy tín" :count="detail.reputationEvents?.length ?? 0" data-testid="directory-section-reputation">
                    <template #action>
                      <router-link v-if="canOpenReputation" to="/console/reputation" class="inline-flex min-h-11 shrink-0 items-center text-xs font-medium text-brand-700 hover:underline">Trang điểm uy tín</router-link>
                    </template>
                    <ul v-if="detail.reputationEvents?.length" class="divide-y divide-ink-100 text-xs">
                      <li v-for="(event, index) in detail.reputationEvents" :key="index" class="flex items-start justify-between gap-2 py-2">
                        <span class="break-words text-ink-700">{{ event.reason }}</span>
                        <span class="shrink-0 font-num font-semibold" :class="event.delta < 0 ? 'text-danger-700' : 'text-success-700'">{{ event.delta > 0 ? '+' : '' }}{{ event.delta }}</span>
                      </li>
                    </ul>
                    <p v-else class="pb-2 text-xs text-ink-500">Chưa có thay đổi.</p>
                  </DirectorySection>

                  <DirectorySection title="Hôm nay" :summary="todaySummary" default-open data-testid="directory-section-today">
                    <p class="text-xs text-ink-500">Giờ Việt Nam</p>
                    <h4 class="mt-2 text-xs font-semibold text-ink-800">Lịch làm việc hằng tuần</h4>
                    <p v-if="detail.schedules.length" class="mt-1 text-xs text-ink-700">
                      <span v-for="(slot, index) in detail.schedules" :key="index">{{ WEEKDAYS[slot.dayOfWeek] ?? '—' }} <span class="font-num">{{ slot.startTime }}–{{ slot.endTime }}</span><template v-if="index < detail.schedules.length - 1"> · </template></span>
                    </p>
                    <p v-else class="mt-1 text-xs text-ink-500">Chưa đặt lịch.</p>
                    <p class="mt-1 text-xs text-ink-500">
                      Nghỉ sắp tới: <span class="font-num">{{ detail.upcomingTimeOff.length }}</span>
                      <template v-if="detail.upcomingTimeOff.length"> — {{ detail.upcomingTimeOff.map((span) => `${vnDateTimeString(span.startAt)} → ${vnDateTimeString(span.endAt)}`).join(' · ') }}</template>
                    </p>
                  <section aria-label="Lịch thợ trong khoảng ngày" class="mt-3 pb-2" data-testid="technician-schedule">
                    <div class="flex flex-wrap items-end justify-between gap-2">
                      <h4 class="text-xs font-semibold text-ink-800">Lịch trong khoảng ngày</h4>
                      <div class="flex flex-wrap items-center gap-2">
                        <input v-model="scheduleFrom" type="date" :class="consoleField" aria-label="Từ ngày" />
                        <select v-model.number="scheduleDays" :class="consoleField" aria-label="Số ngày xem lịch">
                          <option :value="7">7 ngày</option>
                          <option :value="14">14 ngày</option>
                        </select>
                      </div>
                    </div>
                    <p v-if="scheduleLoading" class="mt-2 text-xs text-ink-500" role="status">Đang tải lịch…</p>
                    <p v-else-if="scheduleError" role="alert" class="mt-2 text-xs text-danger-700">{{ scheduleError }}</p>
                    <template v-else-if="schedule">
                      <p class="mt-2 text-xs text-ink-500">
                        {{ vnDateString(schedule.fromDate) }} – trước {{ vnDateString(schedule.toDateExclusive) }} (không gồm ngày cuối)<template v-if="scheduleTimeZoneLabel(schedule.timeZone)"> · {{ scheduleTimeZoneLabel(schedule.timeZone) }}</template>
                        · {{ schedule.availability.certainty === 'unknown' ? 'Chưa xác định' : label(AVAILABILITY_LABELS, schedule.availability.state) }}
                        · <span class="font-num">{{ schedule.weeklySchedules.length }}</span> khung giờ
                      </p>
                      <p v-if="schedule.timeOffs.length" class="mt-1 text-xs text-ink-700">
                        Nghỉ: {{ schedule.timeOffs.map((span) => `${vnDateTimeString(span.startAt)} → ${vnDateTimeString(span.endAt)}`).join(' · ') }}
                      </p>
                      <ul v-if="schedule.availableSections.kyc && schedule.officeVisits.length" class="mt-2 divide-y divide-ink-100 text-xs">
                        <li v-for="visit in schedule.officeVisits" :key="visit.id" class="flex justify-between gap-2 py-2">
                          <span class="text-ink-800">{{ label(VISIT_LABELS, visit.status) }} · {{ visit.officeName }}</span>
                          <span class="font-num text-ink-500">{{ vnDateTimeString(visit.scheduledAt) }}<template v-if="visit.isCurrentAttempt === false"> · Lần trước</template></span>
                        </li>
                      </ul>
                      <ul v-if="schedule.availableSections.orders && schedule.scheduledOrders?.length" class="mt-2 divide-y divide-ink-100 text-xs">
                        <li v-for="order in schedule.scheduledOrders" :key="order.id" class="py-2" data-testid="schedule-order-row">
                          <router-link :to="`/console/orders/${encodeURIComponent(order.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ orderRowText(order, 'scheduled').title }}</router-link>
                          <span class="block text-ink-500">{{ orderRowText(order, 'scheduled').meta }}</span>
                        </li>
                      </ul>
                      <ul v-if="schedule.availableSections.warranty && schedule.warrantyVisits?.length" class="mt-2 divide-y divide-ink-100 text-xs">
                        <li v-for="claim in schedule.warrantyVisits" :key="claim.id" class="py-2" data-testid="schedule-warranty-row">
                          <router-link :to="`/console/warranty/${encodeURIComponent(claim.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ warrantyRowText(claim).title }}</router-link>
                          <span class="block text-ink-500">{{ warrantyRowText(claim).meta }}</span>
                          <DirectoryContextLine :context="claim.context" :can-open-order="schedule.availableSections.orders" />
                        </li>
                      </ul>
                      <p v-if="!schedule.availableSections.orders && !schedule.availableSections.warranty && !schedule.availableSections.kyc" class="mt-2 text-xs text-ink-500">
                        Bạn không có quyền xem đơn, bảo hành hay lịch hẹn trong khung này; chỉ hiện lịch làm việc và thời gian nghỉ.
                      </p>
                    </template>
                  </section>
                  </DirectorySection>
                </div>
              </template>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
