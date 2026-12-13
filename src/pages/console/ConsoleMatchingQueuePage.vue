<script setup lang="ts">
// Service Manager: read-only matching queue, unit detail and candidate
// diagnostics (R4-41). Every request pins the captured staff token + signal,
// drops stale state on principal/focus/tab-hide, withholds unpermitted order or
// support links, and never displays raw PII, free-form notes or manual assign.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsolePagination from '../../components/console/ConsolePagination.vue';
import ConsoleSearch from '../../components/console/ConsoleSearch.vue';
import ConsoleTable, { type ConsoleColumn } from '../../components/console/ConsoleTable.vue';
import { CONSOLE_LOAD_ERROR, consoleField } from '../../components/console/console-ui';
import {
  bookingStatusLabel,
  looksLikeCode,
  orderStatusLabel,
} from '../../components/console/console-labels';
import { supportCaseStatusLabels, supportCaseTypeLabels } from './support-cases.utils';
import {
  MATCHING_BOOKING_MODES,
  MATCHING_BOOKING_STATUSES,
  MATCHING_QUEUE_BUCKETS,
  MATCHING_QUEUE_SORTS,
  MATCHING_UNIT_TYPES,
  smMatchingApi,
  type ExhaustionReasonCode,
  type MatchingBookingMode,
  type MatchingBookingStatus,
  type MatchingCandidateDiagnostics,
  type MatchingDistanceBand,
  type MatchingInvitationStatus,
  type MatchingQueueBucket,
  type MatchingQueueRow,
  type MatchingQueueSort,
  type MatchingState,
  type MatchingUnitDetail,
  type MatchingUnitType,
} from '../../api/sm-matching.api';
import type { CandidateEmptyReason } from '../../api/bookings.api';
import { getHttpStatus } from '../../api/client';
import { useQueryChoice, useQueryPage, useQueryState } from '../../composables/useQueryState';
import { useAuthStore } from '../../stores/auth';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateTimeString, vnTimeString } from '../../utils/vn-time';

type LoadState = 'idle' | 'loading' | 'ready' | 'denied' | 'error';

const columns: ConsoleColumn[] = [
  { key: 'unit', label: 'Đơn vị điều phối' },
  { key: 'services', label: 'Dịch vụ' },
  { key: 'appointment', label: 'Lịch hẹn & Khu vực', hideBelow: 'md' },
  { key: 'customer', label: 'Khách hàng', hideBelow: 'lg' },
  { key: 'matchingState', label: 'Trạng thái điều phối' },
  { key: 'invites', label: 'Lời mời', hideBelow: 'xl' },
  { key: 'order', label: 'Đơn sửa chữa', hideBelow: '2xl' },
];

const BUCKET_LABELS: Record<MatchingQueueBucket, string> = {
  waiting: 'Đang chờ ghép',
  active_matching: 'Đang gửi lời mời',
  exhausted: 'Hết danh sách gợi ý',
  closed_other: 'Đã đóng (lý do khác)',
  overdue: 'Quá hạn cửa sổ hẹn',
  all: 'Tất cả đơn vị',
};

const SORT_LABELS: Record<MatchingQueueSort, string> = {
  attention: 'Ưu tiên cần chú ý',
  appointment_asc: 'Giờ hẹn gần nhất',
  created_desc: 'Mới tạo nhất',
};

const MATCHING_STATE_META: Record<MatchingState, { label: string; toneClass: string }> = {
  uninvited: { label: 'Chưa gửi lời mời', toneClass: 'bg-ink-100 text-ink-700' },
  pending_invite: { label: 'Đang chờ kỹ thuật viên phản hồi', toneClass: 'bg-warning-50 text-warning-700' },
  pending_expired_awaiting_sweep: { label: 'Lời mời đã quá hạn, chờ quét', toneClass: 'bg-warning-50 text-warning-800' },
  exhausted: { label: 'Hết danh sách kỹ thuật viên gợi ý', toneClass: 'bg-danger-50 text-danger-700' },
  closed_unsent_timeout: { label: 'Đóng do quá hạn chưa gửi mời', toneClass: 'bg-ink-100 text-ink-700' },
  closed_withdrawn: { label: 'Đóng do không còn người thay thế', toneClass: 'bg-ink-100 text-ink-700' },
  closed_released: { label: 'Đóng do giải phóng vì quá giờ', toneClass: 'bg-ink-100 text-ink-700' },
  closed_unknown: { label: 'Đã đóng (chưa rõ nguyên nhân)', toneClass: 'bg-ink-100 text-ink-700' },
  matched: { label: 'Đã ghép kỹ thuật viên', toneClass: 'bg-success-50 text-success-700' },
  cancelled: { label: 'Đã hủy', toneClass: 'bg-ink-100 text-ink-600' },
};

const EFFECTIVE_STATUS_LABELS: Record<string, string> = {
  submitted: 'Đã gửi yêu cầu',
  matching: 'Đang tìm kỹ thuật viên',
  no_technician: 'Chưa có kỹ thuật viên',
  accepted: 'Đã nhận đơn',
  en_route: 'Đang di chuyển',
  under_repair: 'Đang sửa chữa',
  completed: 'Hoàn thành',
  cancelled: 'Đã hủy',
  failed: 'Không hoàn thành',
  quote_declined: 'Khách từ chối báo giá',
  mixed: 'Nhiều trạng thái',
};

const INVITATION_STATUS_LABELS: Record<MatchingInvitationStatus, string> = {
  standby: 'Dự bị',
  pending: 'Đang chờ phản hồi',
  accepted: 'Đã nhận việc',
  declined: 'Đã từ chối',
  expired: 'Đã hết hạn',
  cancelled: 'Đã hủy',
};

const EXHAUSTION_REASON_LABELS: Record<ExhaustionReasonCode, string> = {
  EXHAUSTED_SHORTLIST: 'Toàn bộ lời mời đã bị từ chối hoặc hết hạn, chưa có đơn sửa chữa',
  UNSENT_TIMEOUT: 'Quá hạn lịch hẹn khi chưa kịp gửi lời mời',
  OVERDUE_STALE_INVITES: 'Đã đóng quá hạn và còn lời mời cũ chưa chốt',
  WITHDRAWAL_NO_REPLACEMENT: 'Kỹ thuật viên rút và không tìm được người thay thế',
  OVERRUN_RELEASE: 'Giải phóng kỹ thuật viên do quá giờ ca trước',
  STILL_ACTIVE: 'Vẫn đang trong quá trình điều phối',
  CANCELLED: 'Yêu cầu đặt lịch đã bị hủy',
  MATCHED: 'Đã ghép được kỹ thuật viên',
  UNKNOWN_CLOSED: 'Đã đóng nhưng chưa đủ dữ liệu xác minh nguyên nhân',
};

const EVIDENCE_FLAG_LABELS: Record<string, string> = {
  exhaustion_notification: 'Có thông báo hết danh sách gợi ý',
  all_invitations_terminal: 'Mọi lời mời đều ở trạng thái kết thúc',
  no_linked_order: 'Chưa ghi nhận đơn sửa chữa',
  BOOKING_MATCHING_EXHAUSTED: 'Có thông báo hết danh sách gợi ý',
  ALL_INVITES_TERMINAL: 'Mọi lời mời đều ở trạng thái kết thúc',
  NO_ACTIVE_ORDER: 'Không có đơn sửa chữa đang hoạt động',
  NO_OPEN_INVITES: 'Không còn lời mời đang chờ hoặc dự bị',
  STALE_OPEN_INVITES: 'Còn lời mời chờ hoặc dự bị chưa đóng',
  UNSENT_PAST_WINDOW: 'Quá cửa sổ hẹn khi chưa gửi lời mời',
  OVERRUN_RELEASE_LOG: 'Có nhật ký giải phóng kỹ thuật viên quá giờ',
  WITHDRAWAL_LOG: 'Có nhật ký rút nhận việc không tìm được người thay thế',
  BOOKING_CLOSED_NOTICE: 'Có thông báo đóng yêu cầu',
};

const EMPTY_REASON_LABELS: Record<CandidateEmptyReason, string> = {
  BOOKING_LOCATION_MISSING: 'Chưa xác định được vị trí đặt lịch.',
  OUTSIDE_COVERAGE: 'Địa chỉ nằm ngoài khu vực phục vụ hiện tại.',
  TIME_UNAVAILABLE: 'Không có kỹ thuật viên rảnh trong khung giờ hẹn này.',
  UNAVAILABLE: 'Hiện chưa có kỹ thuật viên phù hợp khả dụng.',
};

const REJECTION_CODE_LABELS: Record<string, string> = {
  OUTSIDE_COVERAGE: 'Ngoài khu vực phục vụ',
  TIME_UNAVAILABLE: 'Trùng lịch hoặc ngoài giờ làm việc',
  UNAVAILABLE: 'Đang tạm dừng hoặc bận đơn khác',
  SKILL_MISMATCH: 'Chưa đáp ứng kỹ năng dịch vụ',
  BOOKING_LOCATION_MISSING: 'Thiếu vị trí đặt lịch',
  LOW_RELIABILITY: 'Chưa đạt ngưỡng độ tin cậy',
};

const SLOT_LABELS: Record<string, string> = {
  morning: '08:00–12:00',
  afternoon: '13:00–18:00',
  evening: '18:00–23:00',
};

const labelFrom = (table: Record<string, string>, value: unknown, fallback: string): string => {
  const key = String(value ?? '').trim();
  if (!key) return fallback;
  return table[key] ?? table[key.toLowerCase()] ?? table[key.toUpperCase()] ?? (looksLikeCode(key) ? fallback : key);
};

const formatNullableCount = (value: number | null | undefined, unavailableLabel = '—'): string =>
  value === null || value === undefined ? unavailableLabel : String(value);

function formatDistanceBand(band: MatchingDistanceBand | null): string {
  if (!band) return 'Chưa xác định khoảng cách';
  if (band.maxKm === null) return `Từ ${band.minKm} km trở lên`;
  if (band.minKm === 0) return `Dưới ${band.maxKm} km`;
  return `${band.minKm} – dưới ${band.maxKm} km`;
}

function formatAppointmentWindow(row: MatchingQueueRow): string {
  if (row.preferredStartAt && row.preferredEndAt) {
    return `${vnDateTimeString(row.preferredStartAt)} – ${vnTimeString(row.preferredEndAt)}`;
  }
  if (row.preferredStartAt) return vnDateTimeString(row.preferredStartAt);
  if (row.preferredEndAt) return `Trước ${vnDateTimeString(row.preferredEndAt)}`;
  return 'Chưa có khung giờ hẹn';
}

function formatArea(row: MatchingQueueRow): string {
  const district = row.area?.districtName;
  const province = row.area?.provinceName;
  if (district && province) return `${district}, ${province}`;
  return district ?? province ?? '—';
}

function supportTypeLabel(caseType: string | null): string {
  if (!caseType) return 'Yêu cầu hỗ trợ';
  return labelFrom(supportCaseTypeLabels, caseType, 'Yêu cầu hỗ trợ');
}

function supportStatusLabel(status: string): string {
  return labelFrom(supportCaseStatusLabels, status, 'Trạng thái chưa xác định');
}

const auth = useAuthStore();
const canRead = computed(() => auth.hasPermission('booking:read_all'));
const canReadOrders = computed(() => auth.hasPermission('order:read_related'));
const canReadSupport = computed(() => auth.hasPermission('support:read_all'));

const principal = computed(() =>
  [
    auth.token ?? '',
    auth.user?.id ?? '',
    String(auth.userRole ?? ''),
    [...auth.permissions].sort().join(','),
  ].join('|'),
);

const bucket = useQueryChoice<MatchingQueueBucket>('bucket', MATCHING_QUEUE_BUCKETS, 'waiting');
const status = useQueryChoice<MatchingBookingStatus | ''>('status', ['', ...MATCHING_BOOKING_STATUSES], '');
const bookingMode = useQueryChoice<MatchingBookingMode | ''>('bookingMode', ['', ...MATCHING_BOOKING_MODES], '');
const unitType = useQueryChoice<MatchingUnitType | ''>('unitType', ['', ...MATCHING_UNIT_TYPES], '');
const overdue = useQueryState<boolean>(
  'overdue',
  (raw) => raw === 'true' || raw === '1',
  (value) => (value ? 'true' : undefined),
);
const sort = useQueryChoice<MatchingQueueSort>('sort', MATCHING_QUEUE_SORTS, 'attention');
const search = useQueryState<string>(
  'search',
  (raw) => (raw ?? '').trim().slice(0, 100),
  (value) => value.trim().slice(0, 100) || undefined,
);
const page = useQueryPage('page');
const pageSize = 20;

const rows = ref<MatchingQueueRow[]>([]);
const total = ref<number | null>(null);
const state = ref<LoadState>('idle');
const loadError = ref('');
const loading = computed(() => state.value === 'loading');
const totalPages = computed(() => (total.value !== null ? Math.max(1, Math.ceil(total.value / pageSize)) : null));
const hasFilters = computed(
  () =>
    bucket.value !== 'waiting' ||
    status.value !== '' ||
    bookingMode.value !== '' ||
    unitType.value !== '' ||
    overdue.value ||
    sort.value !== 'attention' ||
    search.value.trim() !== '',
);

let listGeneration = 0;
let listController: AbortController | null = null;
let detailGeneration = 0;
let detailController: AbortController | null = null;
let diagnosticsGeneration = 0;
let diagnosticsController: AbortController | null = null;
let suppressFilterWatch = false;
let suppressPageWatch = false;

const drawerOpen = ref(false);
const selected = ref<MatchingQueueRow | null>(null);
const detail = ref<MatchingUnitDetail | null>(null);
const detailLoading = ref(false);
const detailError = ref('');
const diagnostics = ref<MatchingCandidateDiagnostics | null>(null);
const diagnosticsLoading = ref(false);
const diagnosticsError = ref('');

function abortReads() {
  listGeneration += 1;
  listController?.abort();
  listController = null;
  detailGeneration += 1;
  detailController?.abort();
  detailController = null;
  diagnosticsGeneration += 1;
  diagnosticsController?.abort();
  diagnosticsController = null;
}

function clearDrawerState() {
  detailGeneration += 1;
  detailController?.abort();
  detailController = null;
  diagnosticsGeneration += 1;
  diagnosticsController?.abort();
  diagnosticsController = null;
  drawerOpen.value = false;
  selected.value = null;
  detail.value = null;
  detailLoading.value = false;
  detailError.value = '';
  diagnostics.value = null;
  diagnosticsLoading.value = false;
  diagnosticsError.value = '';
}

function clearVisibleData() {
  abortReads();
  rows.value = [];
  total.value = null;
  state.value = 'idle';
  loadError.value = '';
  clearDrawerState();
}

function clearAll() {
  clearVisibleData();
  if (page.value !== 1) {
    suppressPageWatch = true;
    page.value = 1;
    suppressPageWatch = false;
  }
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
  try {
    const result = await smMatchingApi.listQueue(
      {
        bucket: bucket.value,
        status: bucket.value === 'all' && status.value ? status.value : undefined,
        bookingMode: bookingMode.value || undefined,
        unitType: unitType.value || undefined,
        overdue: overdue.value ? true : undefined,
        search: search.value.trim() || undefined,
        sort: sort.value,
        page: page.value,
        pageSize,
      },
      { accessToken, signal: controller.signal },
    );
    if (run !== listGeneration || signature !== principal.value || controller.signal.aborted) return;
    rows.value = result.items;
    total.value = result.total;
    state.value = 'ready';
  } catch (reason) {
    if (run !== listGeneration || signature !== principal.value || controller.signal.aborted) return;
    rows.value = [];
    total.value = null;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) {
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

async function loadDiagnostics(unitId: string, signature: string, accessToken: string) {
  const run = ++diagnosticsGeneration;
  diagnosticsController?.abort();
  const controller = new AbortController();
  diagnosticsController = controller;
  diagnosticsLoading.value = true;
  diagnosticsError.value = '';
  try {
    const result = await smMatchingApi.getCandidateDiagnostics(unitId, {
      accessToken,
      signal: controller.signal,
    });
    if (
      run !== diagnosticsGeneration ||
      signature !== principal.value ||
      selected.value?.unitId !== unitId ||
      controller.signal.aborted
    ) {
      return;
    }
    diagnostics.value = result;
  } catch (reason) {
    if (run !== diagnosticsGeneration || signature !== principal.value || controller.signal.aborted) return;
    diagnostics.value = null;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) {
      clearAll();
      state.value = 'denied';
      return;
    }
    diagnosticsError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (run === diagnosticsGeneration) diagnosticsLoading.value = false;
    if (diagnosticsController === controller) diagnosticsController = null;
  }
}

async function openDetail(row: MatchingQueueRow) {
  const accessToken = auth.token ?? '';
  if (!canRead.value || !accessToken) return;
  const run = ++detailGeneration;
  detailController?.abort();
  diagnosticsGeneration += 1;
  diagnosticsController?.abort();
  diagnosticsController = null;

  const controller = new AbortController();
  detailController = controller;
  const signature = principal.value;

  drawerOpen.value = true;
  selected.value = row;
  detail.value = null;
  detailError.value = '';
  detailLoading.value = true;
  diagnostics.value = null;
  diagnosticsError.value = '';
  diagnosticsLoading.value = true;

  const diagnosticsPromise = loadDiagnostics(row.unitId, signature, accessToken);
  try {
    const fresh = await smMatchingApi.getUnitDetail(row.unitId, {
      accessToken,
      signal: controller.signal,
    });
    if (
      run !== detailGeneration ||
      signature !== principal.value ||
      selected.value?.unitId !== row.unitId ||
      controller.signal.aborted
    ) {
      return;
    }
    detail.value = fresh;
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
  await diagnosticsPromise;
}

function closeDrawer() {
  clearDrawerState();
}

function resetFilters() {
  suppressFilterWatch = true;
  suppressPageWatch = true;
  bucket.value = 'waiting';
  status.value = '';
  bookingMode.value = '';
  unitType.value = '';
  overdue.value = false;
  sort.value = 'attention';
  search.value = '';
  page.value = 1;
  suppressPageWatch = false;
  suppressFilterWatch = false;
  if (canRead.value) void loadList();
}

let revalidating = false;

async function revalidate() {
  if (revalidating) return;
  revalidating = true;
  try {
    const openUnitId = drawerOpen.value ? selected.value?.unitId ?? null : null;
    clearVisibleData();
    if (!canRead.value || !(auth.token ?? '')) {
      clearAll();
      state.value = 'denied';
      return;
    }
    await loadList();
    if (openUnitId && state.value === 'ready') {
      const freshRow = rows.value.find((row) => row.unitId === openUnitId);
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

watch(bucket, (nextBucket) => {
  if (suppressFilterWatch) return;
  if (nextBucket !== 'all' && status.value !== '') {
    suppressFilterWatch = true;
    status.value = '';
    suppressFilterWatch = false;
  }
});

watch([bucket, status, bookingMode, unitType, overdue, sort, search], () => {
  if (suppressFilterWatch || !canRead.value) return;
  if (page.value !== 1) page.value = 1;
  else void loadList();
});

watch(page, (nextPage, previousPage) => {
  if (suppressPageWatch) return;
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
      title="Hàng đợi điều phối"
      :count="state === 'ready' ? total : null"
      subtitle="Chỉ đọc: theo dõi đơn vị điều phối, nhóm nhiều thiết bị và chẩn đoán ứng viên kỹ thuật viên."
    />

    <p
      class="rounded-[var(--radius-md)] border border-ink-200/80 bg-ink-50/70 px-4 py-2.5 text-xs text-ink-600"
      data-testid="matching-unit-scope-note"
    >
      Mỗi hàng là một đơn vị điều phối: yêu cầu đơn lẻ hoặc 1 nhóm nhiều thiết bị gộp chung lượt. Số đếm trên Tổng quan tính theo từng yêu cầu đặt lịch riêng lẻ, nên tổng hai nơi có thể khác nhau. Chế độ chỉ đọc, không hỗ trợ gán thủ công.
    </p>

    <div class="animate-slide-up-delay-1 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200/90 bg-white p-3 shadow-(--shadow-e1)">
      <ConsoleSearch
        v-model="search"
        :maxlength="100"
        placeholder="Mã đơn vị, dịch vụ hoặc tên khách hàng"
        label="Tìm đơn vị điều phối"
      />
      <select v-model="bucket" :class="consoleField" aria-label="Nhóm trạng thái">
        <option v-for="(labelText, key) in BUCKET_LABELS" :key="key" :value="key">{{ labelText }}</option>
      </select>
      <select v-if="bucket === 'all'" v-model="status" :class="consoleField" aria-label="Trạng thái đặt lịch">
        <option value="">Tất cả trạng thái đặt lịch</option>
        <option v-for="bookingStatus in MATCHING_BOOKING_STATUSES" :key="bookingStatus" :value="bookingStatus">
          {{ bookingStatusLabel(bookingStatus) }}
        </option>
      </select>
      <select v-model="unitType" :class="consoleField" aria-label="Loại đơn vị">
        <option value="">Tất cả loại đơn vị</option>
        <option value="booking">Đơn lẻ</option>
        <option value="visit_group">Nhóm nhiều thiết bị</option>
      </select>
      <select v-model="bookingMode" :class="consoleField" aria-label="Chế độ đặt lịch">
        <option value="">Mọi chế độ</option>
        <option value="scheduled">Đặt lịch trước</option>
        <option value="urgent">Khẩn cấp</option>
      </select>
      <select v-model="sort" :class="consoleField" aria-label="Sắp xếp">
        <option v-for="(labelText, key) in SORT_LABELS" :key="key" :value="key">{{ labelText }}</option>
      </select>
      <label class="inline-flex h-9 cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] border border-ink-200 bg-white px-3 text-sm text-ink-700">
        <input v-model="overdue" type="checkbox" class="h-4 w-4 accent-brand-600" aria-label="Quá hạn cửa sổ hẹn" />
        <span>Quá hạn cửa sổ hẹn</span>
      </label>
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
        data-testid="matching-denied"
      >
        Bạn không có quyền xem hàng đợi điều phối.
      </p>
      <ConsoleLoadError v-else-if="state === 'error'" :message="loadError" @retry="loadList" />
      <template v-else>
        <ConsoleTable
          :columns="columns"
          :rows="rows"
          :loading="loading"
          :row-key="(row: MatchingQueueRow) => row.unitId"
          :row-test-id="(row: MatchingQueueRow) => `matching-row-${row.unitId}`"
          empty-text="Không có đơn vị điều phối phù hợp."
        >
          <template #cell-unit="{ row }">
            <button
              type="button"
              class="block max-w-full cursor-pointer truncate text-left font-num font-semibold text-brand-700 transition-colors hover:text-brand-800 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              @click="openDetail(row)"
            >
              {{ row.unitCode }}
            </button>
            <div class="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
              <span
                class="inline-flex items-center rounded px-1.5 py-0.5 font-medium"
                :class="row.unitType === 'visit_group' ? 'bg-brand-50 text-brand-700' : 'bg-ink-100 text-ink-700'"
              >
                <template v-if="row.unitType === 'visit_group'">
                  {{ row.deviceCount !== null ? `Nhóm ${row.deviceCount} thiết bị` : 'Nhóm nhiều thiết bị' }}
                </template>
                <template v-else>
                  {{ row.deviceCount !== null && row.deviceCount > 1 ? `${row.deviceCount} thiết bị` : 'Đơn lẻ' }}
                </template>
              </span>
              <span
                v-if="row.bookingMode === 'urgent'"
                class="inline-flex items-center rounded bg-danger-50 px-1.5 py-0.5 font-medium text-danger-700"
              >
                Khẩn cấp
              </span>
            </div>
          </template>

          <template #cell-services="{ row }">
            <span class="block max-w-[240px] truncate font-medium text-ink-900" :title="row.serviceNames.join(', ')">
              {{ row.serviceNames.length ? row.serviceNames.join(', ') : '—' }}
            </span>
          </template>

          <template #cell-appointment="{ row }">
            <span class="block font-num text-xs text-ink-800">{{ formatAppointmentWindow(row) }}</span>
            <span v-if="row.slot" class="block text-xs text-ink-500">
              Khung {{ labelFrom(SLOT_LABELS, row.slot, row.slot) }}
            </span>
            <span class="block text-xs text-ink-500">{{ formatArea(row) }}</span>
            <span
              v-if="row.isOverdueWindow === true"
              class="mt-1 inline-flex items-center rounded bg-danger-50 px-1.5 py-0.5 text-xs font-medium text-danger-700"
            >
              Quá hạn cửa sổ hẹn
            </span>
          </template>

          <template #cell-customer="{ row }">
            <template v-if="row.customer">
              <span class="block font-medium text-ink-900">{{ row.customer.fullName }}</span>
              <span class="block font-num text-xs text-ink-500">
                {{ row.customer.code ?? '—' }} · {{ row.customer.maskedPhone ?? '—' }}
              </span>
            </template>
            <span v-else class="text-ink-400">—</span>
          </template>

          <template #cell-matchingState="{ row }">
            <span
              class="inline-flex items-center rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-medium"
              :class="MATCHING_STATE_META[row.matchingState]?.toneClass ?? 'bg-ink-100 text-ink-700'"
            >
              {{ MATCHING_STATE_META[row.matchingState]?.label ?? 'Trạng thái chưa xác định' }}
            </span>
            <span class="mt-1 block text-xs text-ink-500">
              {{ bookingStatusLabel(row.bookingStatus) }}
              <template v-if="row.unitType === 'visit_group' && row.effectiveStatus">
                · Nhóm: {{ labelFrom(EFFECTIVE_STATUS_LABELS, row.effectiveStatus, 'Trạng thái chưa xác định') }}
              </template>
            </span>
          </template>

          <template #cell-invites="{ row }">
            <template v-if="row.invitationSummary">
              <span class="block font-num text-xs text-ink-700">
                Chờ: {{ formatNullableCount(row.invitationSummary.pendingCount) }}
                · Từ chối: {{ formatNullableCount(row.invitationSummary.declinedCount) }}
                · Hết hạn: {{ formatNullableCount(row.invitationSummary.expiredCount) }}
              </span>
              <span class="block font-num text-xs text-ink-500">
                Tổng gửi: {{ formatNullableCount(row.invitationSummary.totalInvites) }}
              </span>
              <span
                v-if="row.invitationSummary.hasExpiredPending === true"
                class="mt-0.5 inline-flex items-center rounded bg-warning-50 px-1.5 py-0.5 text-xs font-medium text-warning-800"
              >
                Có lời mời quá hạn
              </span>
            </template>
            <span v-else class="text-ink-400">—</span>
          </template>

          <template #cell-order="{ row }">
            <router-link
              v-if="canReadOrders && row.linkedOrder"
              :to="`/console/orders/${encodeURIComponent(row.linkedOrder.id)}`"
              class="font-num text-xs font-semibold text-brand-700 hover:underline"
            >
              {{ row.linkedOrder.code ?? 'Xem đơn' }}
            </router-link>
            <span v-else class="text-ink-400">—</span>
          </template>
        </ConsoleTable>
        <ConsolePagination
          v-model:page="page"
          :total-pages="totalPages"
          :total="total"
          :page-size="pageSize"
          :disabled="loading"
        />
      </template>
    </div>

    <Teleport to="body">
      <Transition name="fh-drawer">
        <div
          v-if="drawerOpen && selected"
          class="fixed inset-0 z-50 flex justify-end bg-ink-950/45 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sm-matching-unit-title"
          data-testid="matching-drawer"
          @click.self="closeDrawer"
          @keydown.esc="closeDrawer"
        >
          <section class="fh-drawer-panel flex h-full w-full max-w-2xl flex-col overflow-y-auto overscroll-contain border-l border-ink-200 bg-white shadow-(--shadow-e3)">
            <header class="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ink-200/80 bg-ink-25/95 px-6 py-4 backdrop-blur">
              <div class="min-w-0">
                <h2 id="sm-matching-unit-title" class="truncate font-num text-lg font-semibold text-ink-900">
                  {{ selected.unitCode }}
                </h2>
                <p class="mt-0.5 text-xs text-ink-500">
                  <template v-if="selected.unitType === 'visit_group'">
                    Nhóm nhiều thiết bị ({{ selected.deviceCount !== null ? `${selected.deviceCount} thiết bị` : 'chưa rõ số thiết bị' }})
                  </template>
                  <template v-else>Đơn đặt lịch lẻ</template>
                  · {{ MATCHING_STATE_META[selected.matchingState]?.label ?? 'Trạng thái chưa xác định' }}
                </p>
              </div>
              <button
                type="button"
                class="cursor-pointer rounded-lg p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-900"
                aria-label="Đóng"
                @click="closeDrawer"
              >
                <X :size="18" aria-hidden="true" />
              </button>
            </header>

            <div class="space-y-6 px-6 py-5 text-sm">
              <p
                class="rounded-[var(--radius-sm)] border border-ink-200/80 bg-ink-50/70 px-3.5 py-2 text-xs text-ink-600"
                data-testid="matching-readonly-notice"
              >
                Chế độ chỉ đọc: thông tin liên hệ đã được che, không hiển thị ghi chú tự do hay tọa độ, và không có thao tác gán kỹ thuật viên thủ công.
              </p>

              <p v-if="detailLoading" class="text-sm text-ink-500" role="status">Đang tải chi tiết đơn vị điều phối…</p>
              <p
                v-else-if="detailError"
                role="alert"
                class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-4 py-3 text-danger-800"
              >
                {{ detailError }}
              </p>

              <template v-else-if="detail">
                <section aria-label="Thông tin đơn vị điều phối">
                  <dl class="grid grid-cols-1 gap-x-5 gap-y-2 rounded-[var(--radius-sm)] border border-ink-200/80 bg-ink-50/70 px-4 py-3 text-xs sm:grid-cols-2">
                    <div>
                      <dt class="text-ink-500">Mã đơn vị</dt>
                      <dd class="font-num font-semibold text-ink-900">{{ detail.unitCode }}</dd>
                    </div>
                    <div>
                      <dt class="text-ink-500">Loại đơn vị</dt>
                      <dd class="text-ink-900">
                        {{ detail.unitType === 'visit_group' ? 'Nhóm nhiều thiết bị' : 'Đơn lẻ' }}
                        <template v-if="detail.deviceCount !== null"> ({{ detail.deviceCount }} thiết bị)</template>
                      </dd>
                    </div>
                    <div>
                      <dt class="text-ink-500">Trạng thái điều phối</dt>
                      <dd class="text-ink-900">{{ MATCHING_STATE_META[detail.matchingState]?.label ?? 'Trạng thái chưa xác định' }}</dd>
                    </div>
                    <div>
                      <dt class="text-ink-500">Trạng thái đặt lịch</dt>
                      <dd class="text-ink-900">
                        {{ bookingStatusLabel(detail.bookingStatus) }}
                        <template v-if="detail.unitType === 'visit_group' && detail.effectiveStatus">
                          · Nhóm: {{ labelFrom(EFFECTIVE_STATUS_LABELS, detail.effectiveStatus, 'Trạng thái chưa xác định') }}
                        </template>
                      </dd>
                    </div>
                    <div>
                      <dt class="text-ink-500">Khách hàng</dt>
                      <dd class="text-ink-900">
                        <template v-if="detail.customer">
                          {{ detail.customer.fullName }}
                          <span class="block font-num text-ink-500">{{ detail.customer.code ?? '—' }} · {{ detail.customer.maskedPhone ?? '—' }}</span>
                        </template>
                        <template v-else>—</template>
                      </dd>
                    </div>
                    <div>
                      <dt class="text-ink-500">Khu vực phục vụ</dt>
                      <dd class="text-ink-900">{{ formatArea(detail) }}</dd>
                    </div>
                    <div>
                      <dt class="text-ink-500">Lịch hẹn mong muốn</dt>
                      <dd class="font-num text-ink-900">
                        {{ formatAppointmentWindow(detail) }}
                        <span v-if="detail.isOverdueWindow === true" class="block font-sans text-danger-700">Đã quá cửa sổ hẹn</span>
                      </dd>
                    </div>
                    <div>
                      <dt class="text-ink-500">Tạo lúc</dt>
                      <dd class="font-num text-ink-900">{{ vnDateTimeString(detail.createdAt) }}</dd>
                    </div>
                  </dl>
                </section>

                <section aria-label="Phân loại kết thúc điều phối" data-testid="matching-exhaustion-evidence">
                  <h3 class="font-semibold text-ink-900">Phân loại kết thúc &amp; bằng chứng</h3>
                  <div v-if="detail.exhaustionEvidence" class="mt-2 space-y-2 rounded-[var(--radius-sm)] border border-ink-200/80 bg-white px-4 py-3 text-xs">
                    <div class="flex flex-wrap items-center gap-2">
                      <span
                        class="inline-flex items-center rounded px-2 py-0.5 font-medium"
                        :class="
                          detail.exhaustionEvidence.isVerifiedExhausted === true
                            ? 'bg-danger-50 text-danger-700'
                            : detail.exhaustionEvidence.isVerifiedExhausted === false
                              ? 'bg-ink-100 text-ink-700'
                              : 'bg-warning-50 text-warning-800'
                        "
                      >
                        <template v-if="detail.exhaustionEvidence.isVerifiedExhausted === true">
                          Đã xác nhận hết danh sách gợi ý
                        </template>
                        <template v-else-if="detail.exhaustionEvidence.isVerifiedExhausted === false">
                          Chưa đủ căn cứ xác nhận hết danh sách gợi ý
                        </template>
                        <template v-else>
                          Chưa xác định trạng thái hết danh sách
                        </template>
                      </span>
                    </div>
                    <p class="text-ink-800">
                      {{
                        detail.exhaustionEvidence.reasonCode
                          ? labelFrom(EXHAUSTION_REASON_LABELS, detail.exhaustionEvidence.reasonCode, 'Chưa xác định lý do')
                          : 'Chưa xác định lý do phân loại.'
                      }}
                    </p>
                    <ul v-if="detail.exhaustionEvidence.evidenceFlags.length" class="list-disc space-y-1 pl-4 text-ink-600">
                      <li v-for="(flag, index) in detail.exhaustionEvidence.evidenceFlags" :key="index">
                        {{ labelFrom(EVIDENCE_FLAG_LABELS, flag, 'Bằng chứng bổ sung') }}
                      </li>
                    </ul>
                  </div>
                  <p v-else class="mt-1 text-xs text-ink-500">
                    Chưa có bằng chứng phân loại từ máy chủ.
                  </p>
                </section>

                <section aria-label="Thiết bị trong đơn vị" data-testid="matching-devices">
                  <h3 class="font-semibold text-ink-900">Thiết bị trong đơn vị</h3>
                  <ul v-if="detail.devices.length" class="mt-2 divide-y divide-ink-100 rounded-[var(--radius-sm)] border border-ink-200/80 text-xs">
                    <li
                      v-for="device in detail.devices"
                      :key="device.bookingId"
                      class="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    >
                      <div>
                        <span class="font-medium text-ink-900">
                          <template v-if="device.sequence !== null">#{{ device.sequence }} · </template>{{ device.serviceName }}
                        </span>
                        <span class="block text-ink-500">{{ bookingStatusLabel(device.bookingStatus) }}</span>
                      </div>
                      <router-link
                        v-if="canReadOrders && device.linkedOrder"
                        :to="`/console/orders/${encodeURIComponent(device.linkedOrder.id)}`"
                        class="font-num font-medium text-brand-700 hover:underline"
                      >
                        {{ device.linkedOrder.code ?? 'Đơn sửa chữa' }}
                      </router-link>
                    </li>
                  </ul>
                  <p v-else class="mt-1 text-xs text-ink-500">Không có dữ liệu thiết bị.</p>
                </section>

                <section aria-label="Lịch sử lời mời kỹ thuật viên" data-testid="matching-invitations">
                  <h3 class="font-semibold text-ink-900">Lịch sử lời mời</h3>
                  <div v-if="detail.invitationSummary" class="mt-1.5 flex flex-wrap gap-3 font-num text-xs text-ink-600">
                    <span>Tổng: {{ formatNullableCount(detail.invitationSummary.totalInvites) }}</span>
                    <span>Đang chờ: {{ formatNullableCount(detail.invitationSummary.pendingCount) }}</span>
                    <span>Dự bị: {{ formatNullableCount(detail.invitationSummary.standbyCount) }}</span>
                    <span>Từ chối: {{ formatNullableCount(detail.invitationSummary.declinedCount) }}</span>
                    <span>Hết hạn: {{ formatNullableCount(detail.invitationSummary.expiredCount) }}</span>
                    <span>Đã hủy: {{ formatNullableCount(detail.invitationSummary.cancelledCount) }}</span>
                  </div>
                  <ul v-if="detail.invitations.length" class="mt-2 divide-y divide-ink-100 rounded-[var(--radius-sm)] border border-ink-200/80 text-xs">
                    <li v-for="inv in detail.invitations" :key="inv.id" class="space-y-1 px-3 py-2">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="font-medium text-ink-900">
                          <template v-if="inv.priorityOrder !== null">Ưu tiên #{{ inv.priorityOrder }} · </template>
                          <template v-if="inv.technician">
                            {{ inv.technician.fullName }}
                            <span v-if="inv.technician.code" class="font-num text-ink-500">({{ inv.technician.code }})</span>
                          </template>
                          <template v-else>Kỹ thuật viên</template>
                        </span>
                        <span class="font-medium text-ink-700">
                          {{ labelFrom(INVITATION_STATUS_LABELS, inv.status, 'Trạng thái chưa xác định') }}
                          <span v-if="inv.isExpiredAtRead === true" class="ml-1 text-warning-700">(Quá hạn khi đọc)</span>
                        </span>
                      </div>
                      <p class="font-num text-ink-500">
                        <template v-if="inv.invitedAt">Gửi: {{ vnDateTimeString(inv.invitedAt) }}</template>
                        <template v-if="inv.expiresAt"> · Hạn: {{ vnDateTimeString(inv.expiresAt) }}</template>
                        <template v-if="inv.respondedAt"> · Phản hồi: {{ vnDateTimeString(inv.respondedAt) }}</template>
                      </p>
                    </li>
                  </ul>
                  <p v-else class="mt-1 text-xs text-ink-500">Chưa có lời mời nào được gửi.</p>
                </section>

                <section
                  v-if="(canReadOrders && detail.linkedOrders) || (canReadSupport && detail.linkedSupportCases)"
                  aria-label="Liên kết nghiệp vụ"
                  data-testid="matching-linked-sections"
                  class="space-y-3"
                >
                  <div v-if="canReadOrders && detail.linkedOrders">
                    <h3 class="font-semibold text-ink-900">Đơn sửa chữa liên quan</h3>
                    <ul v-if="detail.linkedOrders.length" class="mt-1 divide-y divide-ink-100 text-xs">
                      <li
                        v-for="order in detail.linkedOrders"
                        :key="order.id"
                        class="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <router-link
                          :to="`/console/orders/${encodeURIComponent(order.id)}`"
                          class="font-num font-medium text-brand-700 hover:underline"
                        >
                          {{ order.code ?? 'Xem đơn sửa chữa' }}
                        </router-link>
                        <span class="text-ink-600">{{ orderStatusLabel(order.status) }}</span>
                      </li>
                    </ul>
                    <p v-else class="mt-1 text-xs text-ink-500">Chưa có đơn sửa chữa liên quan.</p>
                  </div>

                  <div v-if="canReadSupport && detail.linkedSupportCases">
                    <h3 class="font-semibold text-ink-900">Yêu cầu hỗ trợ liên quan</h3>
                    <ul v-if="detail.linkedSupportCases.length" class="mt-1 divide-y divide-ink-100 text-xs">
                      <li
                        v-for="supportCase in detail.linkedSupportCases"
                        :key="supportCase.id"
                        class="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <router-link
                          :to="`/console/support/${encodeURIComponent(supportCase.id)}`"
                          class="font-num font-medium text-brand-700 hover:underline"
                        >
                          {{ supportCase.code ?? 'Xem yêu cầu hỗ trợ' }}
                        </router-link>
                        <span class="text-ink-600">
                          {{ supportTypeLabel(supportCase.caseType) }} · {{ supportStatusLabel(supportCase.status) }}
                        </span>
                      </li>
                    </ul>
                    <p v-else class="mt-1 text-xs text-ink-500">Chưa có yêu cầu hỗ trợ liên quan.</p>
                  </div>
                </section>
              </template>

              <section aria-label="Chẩn đoán ứng viên kỹ thuật viên" data-testid="matching-diagnostics">
                <h3 class="font-semibold text-ink-900">Chẩn đoán ứng viên kỹ thuật viên</h3>
                <p v-if="diagnosticsLoading" class="mt-1 text-xs text-ink-500" role="status">
                  Đang tải chẩn đoán ứng viên…
                </p>
                <p
                  v-else-if="diagnosticsError"
                  role="alert"
                  class="mt-1 rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-3 py-2 text-xs text-danger-800"
                >
                  {{ diagnosticsError }}
                </p>
                <div v-else-if="diagnostics" class="mt-2 space-y-3 text-xs">
                  <dl class="grid grid-cols-1 gap-3 rounded-[var(--radius-sm)] border border-ink-200/80 bg-ink-50/70 px-3.5 py-2.5 sm:grid-cols-3">
                    <div>
                      <dt class="text-ink-500">Phù hợp kỹ năng</dt>
                      <dd class="font-num font-semibold text-ink-900">
                        {{ formatNullableCount(diagnostics.skilledCount, 'Không khả dụng') }}
                      </dd>
                    </div>
                    <div>
                      <dt class="text-ink-500">Phù hợp khu vực</dt>
                      <dd class="font-num font-semibold text-ink-900">
                        {{ formatNullableCount(diagnostics.locationEligibleCount, 'Không khả dụng') }}
                      </dd>
                    </div>
                    <div>
                      <dt class="text-ink-500">Đủ điều kiện</dt>
                      <dd class="font-num font-semibold text-ink-900">
                        {{ formatNullableCount(diagnostics.eligibleCount, 'Không khả dụng') }}
                      </dd>
                    </div>
                  </dl>

                  <p
                    v-if="diagnostics.emptyReason"
                    class="rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 px-3 py-2 text-warning-800"
                    data-testid="diagnostics-empty-reason"
                  >
                    {{ labelFrom(EMPTY_REASON_LABELS, diagnostics.emptyReason, 'Chưa có kỹ thuật viên phù hợp.') }}
                  </p>

                  <div v-if="diagnostics.topRejectionSummary !== null">
                    <h4 class="font-medium text-ink-800">Lý do loại chính</h4>
                    <ul v-if="diagnostics.topRejectionSummary.length" class="mt-1 space-y-1 text-ink-600">
                      <li
                        v-for="item in diagnostics.topRejectionSummary"
                        :key="item.code"
                        class="flex items-center justify-between gap-2"
                      >
                        <span>{{ labelFrom(REJECTION_CODE_LABELS, item.code, 'Lý do khác') }}</span>
                        <span class="font-num font-medium">{{ formatNullableCount(item.count) }}</span>
                      </li>
                    </ul>
                    <p v-else class="mt-1 text-ink-500">Không có lý do loại nổi bật.</p>
                  </div>
                  <p v-else class="text-ink-500" data-testid="diagnostics-rejections-unavailable">
                    Thống kê lý do loại: Không khả dụng từ tập ứng viên rút gọn.
                  </p>

                  <div>
                    <h4 class="font-medium text-ink-800">Ứng viên đủ điều kiện (chỉ đọc)</h4>
                    <ul
                      v-if="diagnostics.candidates.length"
                      class="mt-1 divide-y divide-ink-100 rounded-[var(--radius-sm)] border border-ink-200/80"
                    >
                      <li
                        v-for="candidate in diagnostics.candidates"
                        :key="candidate.userId"
                        class="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                      >
                        <div>
                          <span class="font-medium text-ink-900">
                            {{ candidate.fullName }}
                            <span v-if="candidate.code" class="font-num text-ink-500">({{ candidate.code }})</span>
                          </span>
                          <span class="block text-ink-500">
                            Khoảng cách: {{ formatDistanceBand(candidate.distanceBand) }}
                            <template v-if="candidate.ratingSummary">
                              · Đánh giá:
                              <span class="font-num">
                                {{
                                  candidate.ratingSummary.averageRating !== null
                                    ? candidate.ratingSummary.averageRating.toFixed(1)
                                    : '—'
                                }}
                                ({{ formatNullableCount(candidate.ratingSummary.ratingCount) }})
                              </span>
                            </template>
                            <template v-if="candidate.reliabilityScore !== null">
                              · Độ tin cậy: <span class="font-num">{{ candidate.reliabilityScore }}</span>
                            </template>
                          </span>
                        </div>
                        <span
                          class="rounded px-2 py-0.5 font-medium"
                          :class="
                            candidate.isAvailable === true
                              ? 'bg-success-50 text-success-700'
                              : candidate.isAvailable === false
                                ? 'bg-ink-100 text-ink-600'
                                : 'bg-ink-100 text-ink-500'
                          "
                        >
                          {{
                            candidate.isAvailable === true
                              ? 'Đang sẵn sàng'
                              : candidate.isAvailable === false
                                ? 'Tạm không sẵn sàng'
                                : 'Chưa xác định'
                          }}
                        </span>
                      </li>
                    </ul>
                    <p v-else class="mt-1 text-ink-500">Không có ứng viên đủ điều kiện trong danh sách.</p>
                  </div>
                </div>
              </section>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
