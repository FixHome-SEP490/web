<script setup lang="ts">
// Service Manager: read-only matching queue, unit detail and candidate
// diagnostics (R4-41). Every request pins the captured staff token + signal,
// drops stale state on principal/focus/tab-hide, withholds unpermitted order or
// support links, and never displays raw PII, free-form notes or manual assign.
// SM UAT L01: booking events, a resync, an offline poll and invitation deadlines
// re-read the queue and the open unit quietly over REST (see "Live refresh").
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { CalendarX2, Clock, Layers, Send, TriangleAlert, UserX, X } from 'lucide-vue-next';
import FhSkeleton from '../../components/FhSkeleton.vue';
import GuaranteeIndicator from '../../components/technician/GuaranteeIndicator.vue';
import CandidateProfilePanel from '../../components/console/CandidateProfilePanel.vue';
import ConsoleCountCards from '../../components/console/ConsoleCountCards.vue';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsolePagination from '../../components/console/ConsolePagination.vue';
import ConsoleSearch from '../../components/console/ConsoleSearch.vue';
import ConsoleTable, { type ConsoleColumn } from '../../components/console/ConsoleTable.vue';
import MatchingInviteDialog from '../../components/console/MatchingInviteDialog.vue';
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
  type MatchingDiagnosticCandidate,
  type MatchingDistanceBand,
  type MatchingInvitationStatus,
  type MatchingQueueBucket,
  type MatchingQueueCounts,
  type MatchingQueueRow,
  type MatchingQueueSort,
  type MatchingState,
  type MatchingUnitDetail,
  type MatchingUnitInvitation,
  type MatchingUnitType,
} from '../../api/sm-matching.api';
import type { CandidateEmptyReason } from '../../api/bookings.api';
import { getHttpStatus } from '../../api/client';
import { useLiveReload } from '../../composables/useLiveReload';
import { customerDirectoryLink, matchingRiskLineText } from '../../utils/customer-risk';
import { useQueryChoice, useQueryPage, useQueryState } from '../../composables/useQueryState';
import { chatSocketService, type BookingUpdatedEvent } from '../../services/chat-socket.service';
import { whileOffline } from '../../services/live-updates';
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
  high_risk: 'Khách rủi ro cao',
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

// R4.42 server reasons for a blocked manual invitation. Unknown/future codes fall
// back to the generic sentence instead of leaking a raw code into the UI.
const DISPATCH_REASON_LABELS: Record<string, string> = {
  INSUFFICIENT_PERMISSION: 'Bạn chưa có quyền gửi lời mời thủ công cho đơn vị này.',
  UNIT_GROUP_UNSUPPORTED: 'Đơn vị nhóm nhiều thiết bị hiện chưa hỗ trợ mời thủ công.',
  EXISTING_SERVICE_ORDER: 'Đơn vị đã có đơn sửa chữa nên không thể mời thêm kỹ thuật viên.',
  ACTIVE_STAFF_INVITATION: 'Đang có lời mời thủ công chờ kỹ thuật viên phản hồi.',
  INVALID_BOOKING_STATUS: 'Trạng thái đặt lịch hiện tại không cho phép gửi lời mời.',
  UNVERIFIED_CLOSED_EXHAUSTION: 'Đơn đã đóng nhưng chưa đủ căn cứ xác nhận hết danh sách gợi ý.',
  WINDOW_EXPIRED: 'Đã quá cửa sổ hẹn nên không thể gửi lời mời.',
  CUSTOMER_INELIGIBLE: 'Khách hàng hiện không đủ điều kiện để mời kỹ thuật viên.',
};

const GENERIC_DISPATCH_REASON = 'Hiện chưa thể gửi lời mời thủ công cho đơn vị này.';

const INVITE_REASON_MIN = 5;
const INVITE_REASON_MAX = 500;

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
// Part A: "Mở khách ›" goes to the customer look-up, which needs its own read permission.
const canOpenCustomer = computed(() => auth.hasPermission('user:read_all'));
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

// A confirmed rebooking may be outside the current queue page. Resolve its canonical unit
// through the scoped detail endpoint, never by selecting the first matching search result.
const linkedUnit = useQueryState<string>('unitId',
  value => value && /^[a-zA-Z0-9_-]{1,96}$/.test(value) ? value : '',
  value => value || undefined);
const rows = ref<MatchingQueueRow[]>([]);
const total = ref<number | null>(null);
const state = ref<LoadState>('idle');
const loadError = ref('');
const loading = computed(() => state.value === 'loading');
// FH-09: another page, sort or a re-read of the same filters keeps the rows on screen (dimmed) until the answer lands;
// other filters show the skeleton in a box that keeps its height, so the page never jumps under the finger.
const rowsFilterKey = ref('');
const filterKey = () => JSON.stringify([bucket.value, countsFilters()]);
const keepsRows = computed(() => loading.value && rows.value.length > 0 && rowsFilterKey.value === filterKey());
const listBox = ref<HTMLElement | null>(null);
const listMinHeight = ref(0);
/** A live re-read updates rows where they are: gone units leave, new ones go last. The server order returns on the next ordinary read. */
function inShownOrder(fresh: MatchingQueueRow[]): MatchingQueueRow[] {
  const byId = new Map(fresh.map((row) => [row.unitId, row]));
  const kept = rows.value.flatMap((row) => byId.get(row.unitId) ?? []);
  const keptIds = new Set(kept.map((row) => row.unitId));
  return [...kept, ...fresh.filter((row) => !keptIds.has(row.unitId))];
}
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
// Live refresh (L01): own counters so a quiet detail read never moves the openDetail guards.
let liveDetailRun = 0;
let liveDetailController: AbortController | null = null;
// Set when the page is clamped after the total shrank, so the page watcher reads quietly.
let quietPageLoad = false;

const drawerOpen = ref(false);
const selected = ref<MatchingQueueRow | null>(null);
const detail = ref<MatchingUnitDetail | null>(null);
const detailLoading = ref(false);
const detailError = ref('');
const diagnostics = ref<MatchingCandidateDiagnostics | null>(null);
const diagnosticsLoading = ref(false);
const diagnosticsError = ref('');

// ---- FH-09: the drawer keeps its height and scroll while the same unit is read again, and on return to the tab.
const drawerPanel = ref<HTMLElement | null>(null);
const drawerBody = ref<HTMLElement | null>(null);
const candidatesBox = ref<HTMLElement | null>(null);
const drawerMinHeight = ref(0);
let drawerPlace: { unitId: string; height: number; scroll: number } | null = null;
/** The unit open when the tab was hidden (the drawer is cleared then); it opens again on return. */
let hiddenUnitId: string | null = null;
function rememberDrawerPlace() {
  if (!drawerOpen.value || !selected.value || !drawerPanel.value || !drawerBody.value) return;
  drawerPlace = { unitId: selected.value.unitId, height: drawerBody.value.offsetHeight, scroll: drawerPanel.value.scrollTop };
}
/** The parts above the candidates may grow on a live read (a new invitation line): the candidates stay where they were. */
function keepCandidatesInPlace(update: () => void) {
  const panel = drawerPanel.value;
  const box = candidatesBox.value;
  const before = box?.getBoundingClientRect().top;
  const inView = !!panel && before !== undefined && panel.scrollTop > 0 && before < panel.getBoundingClientRect().bottom;
  update();
  if (!inView || !box) return;
  void nextTick(() => {
    if (!box.isConnected) return;
    const moved = box.getBoundingClientRect().top - before;
    if (moved) panel.scrollTop += moved;
  });
}

// ---- FH-09: a candidate's profile over the drawer, with the directory's own permission.
const canViewProfile = computed(() => auth.hasPermission('user:read_all'));
const profileCandidate = ref<MatchingDiagnosticCandidate | null>(null);
const canInviteFromProfile = computed(() => {
  const id = profileCandidate.value?.userId;
  return !!id && canSendInvite.value && !inviteSubmitting.value
    && diagnostics.value?.candidates.some((candidate) => candidate.userId === id && isInvitableCandidate(candidate)) === true;
});
function inviteFromProfile() {
  const candidate = profileCandidate.value;
  if (!candidate || !canInviteFromProfile.value) return;
  profileCandidate.value = null;
  openInvite(candidate);
}

// --- R4.42 manual invitation state -------------------------------------------------
const canSendInvitePermission = computed(
  // Admin's global permission shortcut only opens the queue for reading.
  () => auth.userRole === 'SERVICE_MANAGER' && auth.hasPermission('booking:read_all') && auth.hasPermission('assignment:override'),
);
const canInviteByCapability = computed(() => detail.value?.dispatchCapability?.allowed === true);
const canSendInvite = computed(() => canSendInvitePermission.value && canInviteByCapability.value && !detailLoading.value);
const dispatchDisabledReason = computed(() => {
  const capability = detail.value?.dispatchCapability;
  if (!capability || capability.allowed === true) return '';
  return (capability.reasonCode && DISPATCH_REASON_LABELS[capability.reasonCode]) || GENERIC_DISPATCH_REASON;
});
const hasCompetingInvites = computed(() => {
  const summary = detail.value?.invitationSummary;
  if (summary && ((summary.pendingCount ?? 0) > 0 || (summary.standbyCount ?? 0) > 0)) return true;
  return (detail.value?.invitations ?? []).some(
    (invitation) =>
      invitation.source === 'customer_auto' &&
      (invitation.status === 'pending' || invitation.status === 'standby'),
  );
});

interface InviteTarget {
  unitId: string;
  technicianId: string;
  technicianName: string;
  technicianCode: string | null;
}

const inviteOpen = ref(false);
const inviteTarget = ref<InviteTarget | null>(null);
const inviteReason = ref('');
const inviteError = ref('');
const inviteSubmitting = ref(false);
const inviteNotice = ref('');

let inviteGeneration = 0;
let inviteController: AbortController | null = null;
let inviteRequestId = '';
let inviteIntentKey = '';

function resetInviteRequestId() {
  inviteRequestId = '';
  inviteIntentKey = '';
}

/**
 * F08: an invitation whose result never came back (network, timeout, 5xx, or the SM moved to another unit while it
 * was on the way) is remembered per unit (one booking or visit group) with its requestId, even when the unit leaves the
 * filter. Opening that unit again says "đang kiểm tra" and never makes a new requestId; the history read settles it,
 * or "Kiểm tra lại" sends the same requestId, which the server answers with the original invitation.
 */
interface UnconfirmedInvite {
  unitId: string;
  principal: string;
  technicianId: string;
  technicianName: string;
  reason: string;
  requestId: string;
}
const unconfirmedInvites = new Map<string, UnconfirmedInvite>();
const unconfirmed = ref<UnconfirmedInvite | null>(null);
const checkingInvite = ref(false);
let checkRun = 0;
let checkController: AbortController | null = null;

function rememberUnconfirmed(target: InviteTarget, reason: string, requestId: string) {
  if (!requestId || !reason) return;
  unconfirmedInvites.set(target.unitId, {
    unitId: target.unitId, principal: principal.value, technicianId: target.technicianId,
    technicianName: target.technicianName, reason, requestId,
  });
}

function settleUnconfirmed(unitId: string) {
  unconfirmedInvites.delete(unitId);
  if (unconfirmed.value?.unitId === unitId) unconfirmed.value = null;
}

/** After a fresh detail: the history may already show the invitation; otherwise the unit shows "đang kiểm tra". */
function syncUnconfirmed(fresh: { unitId: string; invitations: MatchingUnitInvitation[] }) {
  const entry = unconfirmedInvites.get(fresh.unitId);
  if (!entry || entry.principal !== principal.value) {
    if (entry) unconfirmedInvites.delete(fresh.unitId);
    unconfirmed.value = null;
    return;
  }
  const recorded = fresh.invitations.some((invitation) => invitation.source === 'staff_manual'
    && invitation.technician?.id === entry.technicianId);
  if (recorded) {
    settleUnconfirmed(fresh.unitId);
    inviteNotice.value = `Lời mời tới ${entry.technicianName} đã được ghi nhận trên máy chủ. Không gửi lại.`;
    return;
  }
  unconfirmed.value = entry;
}

async function recheckInvite() {
  const entry = unconfirmed.value;
  const accessToken = auth.token ?? '';
  if (!entry || checkingInvite.value || !accessToken || entry.principal !== principal.value) return;
  const run = ++checkRun;
  checkController?.abort();
  const controller = new AbortController();
  checkController = controller;
  checkingInvite.value = true;
  inviteError.value = '';
  try {
    const sent = await smMatchingApi.sendInvitation(
      entry.unitId,
      { technicianId: entry.technicianId, reason: entry.reason, requestId: entry.requestId },
      { accessToken, signal: controller.signal },
    );
    if (run !== checkRun || entry.principal !== principal.value) return;
    settleUnconfirmed(entry.unitId);
    inviteNotice.value = `Lời mời tới ${entry.technicianName}: ${INVITATION_STATUS_LABELS[sent.status]}.`;
    if (selected.value?.unitId === entry.unitId) await refreshAfterInvite();
  } catch (failure) {
    if (run !== checkRun || controller.signal.aborted) return;
    const status = getHttpStatus(failure);
    if (status === 401 || status === 403) {
      clearAll();
      state.value = 'denied';
      return;
    }
    // Still unknown: keep the same requestId; a definite refusal ends the check with the server's reason.
    if (status !== undefined && status !== 408 && status < 500) {
      settleUnconfirmed(entry.unitId);
      inviteNotice.value = userFacingError(failure, `Lời mời tới ${entry.technicianName} không được ghi nhận.`);
    } else {
      inviteError.value = 'Vẫn chưa xác nhận được lời mời. Thử kiểm tra lại sau; hệ thống không gửi trùng.';
    }
  } finally {
    if (run === checkRun) checkingInvite.value = false;
  }
}

/** `crypto.randomUUID` with a UUIDv4 fallback for older embedded webviews. */
function newInviteRequestId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Reuse the same requestId while the SM retries exactly the same intent
 * (unit + technician + trimmed reason). Any change is a genuinely new action.
 */
function stableInviteRequestId(unitId: string, technicianId: string, reason: string): string {
  const key = `${unitId}|${technicianId}|${reason}`;
  if (!inviteRequestId || key !== inviteIntentKey) {
    inviteIntentKey = key;
    inviteRequestId = newInviteRequestId();
  }
  return inviteRequestId;
}

const inviteReasonTrimmed = computed(() => inviteReason.value.trim());
const inviteReasonProblem = computed(() => {
  const text = inviteReasonTrimmed.value;
  if (!text) return 'Vui lòng nhập lý do mời kỹ thuật viên.';
  if (text.length < INVITE_REASON_MIN) return `Lý do cần ít nhất ${INVITE_REASON_MIN} ký tự.`;
  if (text.length > INVITE_REASON_MAX) return `Lý do không được vượt quá ${INVITE_REASON_MAX} ký tự.`;
  return '';
});

function invitationSourceLabel(invitation: MatchingUnitInvitation): string {
  if (invitation.source === 'staff_manual') return 'SM mời thủ công';
  if (invitation.source === 'customer_auto') return 'Tự động';
  return 'Chưa xác định nguồn';
}

// Accepting an invitation is only an answer; the order exists once the server names it.
const hasLinkedOrder = computed(() => canReadOrders.value && (detail.value?.linkedOrders?.length ?? 0) > 0);

function invitationOutcomeLabel(invitation: MatchingUnitInvitation): string {
  if (invitation.status === 'accepted') {
    if (!canReadOrders.value) return 'Kỹ thuật viên đã nhận việc.';
    return hasLinkedOrder.value
      ? 'Kỹ thuật viên đã nhận việc. Xem đơn sửa chữa liên quan bên dưới.'
      : 'Kỹ thuật viên đã nhận việc · đang cập nhật đơn sửa chữa.';
  }
  if (invitation.isExpiredAtRead === true && (invitation.status === 'pending' || invitation.status === 'standby')) {
    return 'Lời mời này đã hết hạn.';
  }
  if (invitation.status === 'pending' || invitation.status === 'standby') {
    return 'Đang chờ kỹ thuật viên phản hồi lời mời này.';
  }
  return 'Lời mời này không còn chờ phản hồi.';
}

function isInvitableCandidate(candidate: MatchingDiagnosticCandidate): boolean {
  // The diagnostics list already means eligible; a technician explicitly marked
  // unavailable stays non-invitable, and the server revalidates on POST.
  return candidate.userId.trim() !== '' && candidate.isAvailable !== false;
}

const canSubmitInviteTarget = computed(() => {
  const target = inviteTarget.value;
  return !!target && canSendInvite.value && !diagnosticsLoading.value
    && detail.value?.unitId === target.unitId && selected.value?.unitId === target.unitId
    && diagnostics.value?.candidates.some((candidate) =>
      candidate.userId === target.technicianId && isInvitableCandidate(candidate)) === true;
});

function clearInviteState() {
  // Leaving while an invitation is on the way: its result is unknown, so it is remembered for that unit.
  if (inviteSubmitting.value && inviteTarget.value) rememberUnconfirmed(inviteTarget.value, inviteReasonTrimmed.value, inviteRequestId);
  checkRun += 1;
  checkController?.abort();
  checkController = null;
  checkingInvite.value = false;
  unconfirmed.value = null;
  inviteGeneration += 1;
  inviteController?.abort();
  inviteController = null;
  inviteOpen.value = false;
  inviteTarget.value = null;
  inviteReason.value = '';
  inviteError.value = '';
  inviteSubmitting.value = false;
  inviteNotice.value = '';
  resetInviteRequestId();
}

// Tab hide / focus clears every visible row (privacy) but must not cost the SM the invitation they
// were composing. Only ids, the trimmed-intent key and the reason are kept, bound to one unit and one
// principal. Nothing is re-sent: after the fresh detail is read the dialog is reopened and the SM
// decides. The original requestId is kept so a manual retry stays an idempotent replay.
interface InviteStash {
  unitId: string;
  principal: string;
  target: InviteTarget;
  reason: string;
  requestId: string;
  intentKey: string;
  unknownResult: boolean;
}
let inviteStash: InviteStash | null = null;

function stashInvite() {
  const target = inviteTarget.value;
  // Never overwrite a saved draft with an already-cleared (empty) one.
  if (!inviteOpen.value || !target) return;
  inviteStash = {
    unitId: target.unitId,
    principal: principal.value,
    target: { ...target },
    reason: inviteReason.value,
    requestId: inviteRequestId,
    intentKey: inviteIntentKey,
    unknownResult: inviteSubmitting.value,
  };
}

function restoreInviteDraft() {
  const stash = inviteStash;
  inviteStash = null;
  const fresh = detail.value;
  if (!stash || !fresh || stash.principal !== principal.value || fresh.unitId !== stash.unitId) return;
  const name = stash.target.technicianName;
  if (!canSendInvite.value) {
    inviteNotice.value = 'Máy chủ không còn cho phép mời kỹ thuật viên cho lịch này. Bản nháp lời mời đã được bỏ.';
    return;
  }
  const stillListed = diagnostics.value?.candidates.some(
    (candidate) => candidate.userId === stash.target.technicianId && isInvitableCandidate(candidate),
  );
  if (diagnostics.value && !stillListed) {
    inviteNotice.value = `${name} không còn trong danh sách có thể mời. Bản nháp lời mời đã được bỏ.`;
    return;
  }
  if (stash.unknownResult && fresh.invitations.some((invitation) => invitation.source === 'staff_manual'
    && invitation.technician?.id === stash.target.technicianId
    && ['pending', 'standby', 'accepted'].includes(invitation.status))) {
    inviteNotice.value = `Lời mời tới ${name} đã được ghi nhận trên máy chủ. Không gửi lại.`;
    return;
  }
  inviteTarget.value = stash.target;
  inviteReason.value = stash.reason;
  inviteRequestId = stash.requestId;
  inviteIntentKey = stash.intentKey;
  inviteError.value = stash.unknownResult
    ? 'Chưa xác nhận được lời mời gửi trước đó. Đã tải lại trạng thái mới nhất; hãy kiểm tra lịch sử lời mời rồi gửi lại nếu cần, hệ thống sẽ không gửi trùng.'
    : '';
  inviteOpen.value = true;
}

function openInvite(candidate: MatchingDiagnosticCandidate) {
  if (!canSendInvite.value || !isInvitableCandidate(candidate) || inviteSubmitting.value) return;
  const unitId = detail.value?.unitId ?? selected.value?.unitId ?? '';
  if (!unitId) return;
  const pending = unconfirmedInvites.get(unitId);
  if (pending && pending.principal === principal.value && pending.technicianId === candidate.userId) {
    inviteNotice.value = `Lời mời trước đó tới ${pending.technicianName} đang chờ xác nhận. Bấm "Kiểm tra lại" thay vì gửi lời mời mới.`;
    return;
  }
  inviteTarget.value = {
    unitId,
    technicianId: candidate.userId,
    technicianName: candidate.fullName,
    technicianCode: candidate.code,
  };
  inviteReason.value = '';
  inviteError.value = '';
  inviteNotice.value = '';
  inviteOpen.value = true;
}

function closeInvite() {
  if (inviteSubmitting.value) return;
  inviteOpen.value = false;
  inviteTarget.value = null;
  inviteReason.value = '';
  inviteError.value = '';
}

function onInviteReasonInput(value: string) {
  inviteReason.value = value;
  inviteError.value = '';
}

async function refreshAfterInvite() {
  const unitId = selected.value?.unitId;
  if (!unitId) return;
  const signature = principal.value;
  const inviteRun = inviteGeneration;
  const detailRun = detailGeneration;
  const listRun = await loadList();
  // A late list must not recreate a closed drawer or displace a newer selection.
  if (
    listRun !== listGeneration ||
    inviteRun !== inviteGeneration ||
    detailRun !== detailGeneration ||
    signature !== principal.value ||
    !canRead.value ||
    !drawerOpen.value ||
    selected.value?.unitId !== unitId
  ) return;
  // The invitation may move this still-selected unit out of the current bucket.
  await openDetail(rows.value.find((row) => row.unitId === unitId) ?? selected.value);
}

async function submitInvite() {
  if (inviteSubmitting.value) return;
  const target = inviteTarget.value;
  if (!target) return;
  const reasonProblem = inviteReasonProblem.value;
  if (reasonProblem) {
    inviteError.value = reasonProblem;
    return;
  }
  if (!canSendInvite.value) {
    inviteError.value = dispatchDisabledReason.value || GENERIC_DISPATCH_REASON;
    return;
  }
  const accessToken = auth.token ?? '';
  if (!accessToken) {
    clearAll();
    state.value = 'denied';
    return;
  }
  if (!canSubmitInviteTarget.value) {
    inviteError.value = 'Chưa xác nhận được lịch và kỹ thuật viên từ dữ liệu mới. Vui lòng mở lại chi tiết.';
    return;
  }

  const reason = inviteReasonTrimmed.value;
  const requestId = stableInviteRequestId(target.unitId, target.technicianId, reason);
  const run = ++inviteGeneration;
  inviteController?.abort();
  const controller = new AbortController();
  inviteController = controller;
  const signature = principal.value;
  inviteSubmitting.value = true;
  inviteError.value = '';
  try {
    const sent = await smMatchingApi.sendInvitation(
      target.unitId,
      { technicianId: target.technicianId, reason, requestId },
      { accessToken, signal: controller.signal },
    );
    if (run !== inviteGeneration || signature !== principal.value || controller.signal.aborted) return;
    if (selected.value?.unitId !== target.unitId) {
      closeInvite();
      return;
    }
    const technicianName = target.technicianName;
    settleUnconfirmed(target.unitId);
    resetInviteRequestId();
    inviteOpen.value = false;
    inviteTarget.value = null;
    inviteReason.value = '';
    if (sent.status === 'accepted') {
      inviteNotice.value = `Kỹ thuật viên ${technicianName} đã nhận việc. Đang cập nhật đơn sửa chữa.`;
    } else if (sent.status === 'pending') {
      // An idempotent replay may return the original `pending` invitation even
      // though its deadline has already elapsed. Never claim a fresh live invite
      // was sent in that case; surface the truthful expired status instead.
      const expMs = sent.expiresAt ? Date.parse(sent.expiresAt) : NaN;
      const pendingDeadlineElapsed = Number.isFinite(expMs) && expMs <= Date.now();
      inviteNotice.value = pendingDeadlineElapsed
        ? `Lời mời tới ${technicianName}: ${INVITATION_STATUS_LABELS.expired}.`
        : `Đã gửi lời mời tới ${technicianName}. Đơn dịch vụ chỉ được tạo khi kỹ thuật viên bấm Nhận việc.`;
    } else {
      inviteNotice.value = `Lời mời tới ${technicianName}: ${INVITATION_STATUS_LABELS[sent.status]}.`;
    }
    await refreshAfterInvite();
  } catch (reasonError) {
    if (run !== inviteGeneration || signature !== principal.value || controller.signal.aborted) return;
    const status = getHttpStatus(reasonError);
    if (status === 401 || status === 403) {
      clearAll();
      state.value = 'denied';
      return;
    }
    if (status === undefined || status === 408 || (status ?? 0) >= 500) rememberUnconfirmed(target, reason, requestId);
    if (status === 409) {
      // A failed list refresh must not leave the previous detail or candidates usable.
      abortReads();
      detail.value = null;
      diagnostics.value = null;
    }
    inviteError.value =
      status === 409
        ? 'Trạng thái đơn vị vừa thay đổi. Kiểm tra dữ liệu mới trước khi gửi lại. Nếu chưa tải được, đóng và mở lại chi tiết.'
        : status === undefined || status === 408 || status >= 500
          ? 'Chưa xác nhận được lời mời đã gửi hay chưa. Kiểm tra danh sách lời mời trước khi thử lại.'
          : userFacingError(reasonError, 'Không gửi được lời mời, vui lòng thử lại.');
    await refreshAfterInvite();
  } finally {
    if (run === inviteGeneration) inviteSubmitting.value = false;
    if (inviteController === controller) inviteController = null;
  }
}

function abortLiveDetail() {
  liveDetailRun += 1;
  liveDetailController?.abort();
  liveDetailController = null;
}

// ---- L07(c): units per bucket for the same filters as the list. null = not read yet; 'failed' = could not be read
// (a 503 included): the options then carry no number and a line says so, never 0.
const bucketCounts = ref<MatchingQueueCounts | null | 'failed'>(null);
let countsGeneration = 0;
let countsController: AbortController | null = null;
let countsKey = '';
function countsFilters() {
  return {
    status: bucket.value === 'all' && status.value ? status.value : undefined,
    bookingMode: bookingMode.value || undefined,
    unitType: unitType.value || undefined,
    overdue: overdue.value ? true : undefined,
    search: search.value.trim() || undefined,
  };
}
/** Read with each list read whose filters changed, on a live re-read, and while the last read failed. */
async function loadCounts(force: boolean) {
  const accessToken = auth.token ?? '';
  if (!canRead.value || !accessToken) return;
  const filters = countsFilters();
  const key = `${principal.value}|${JSON.stringify(filters)}`;
  if (!force && key === countsKey && bucketCounts.value !== 'failed') return;
  countsKey = key;
  const run = ++countsGeneration;
  countsController?.abort();
  const controller = new AbortController();
  countsController = controller;
  if (bucketCounts.value === 'failed') bucketCounts.value = null;
  try {
    const result = await smMatchingApi.queueCounts(filters, { accessToken, signal: controller.signal });
    if (run !== countsGeneration || controller.signal.aborted) return;
    bucketCounts.value = result;
  } catch {
    if (run !== countsGeneration || controller.signal.aborted) return;
    bucketCounts.value = 'failed';
    countsKey = '';
  } finally {
    if (countsController === controller) countsController = null;
  }
}
// FH-10: the buckets worked on every day, as cards; the select keeps all of them.
const CARD_BUCKETS = [
  { key: 'waiting', icon: Clock }, { key: 'active_matching', icon: Send }, { key: 'exhausted', icon: UserX },
  { key: 'overdue', icon: CalendarX2 }, { key: 'high_risk', icon: TriangleAlert }, { key: 'all', icon: Layers },
] as const satisfies readonly { key: MatchingQueueBucket; icon: unknown }[];
const bucketCards = computed(() => {
  const counts = bucketCounts.value;
  return CARD_BUCKETS.map(({ key, icon }) => ({
    key: key as MatchingQueueBucket, icon, label: BUCKET_LABELS[key], count: counts && counts !== 'failed' ? counts.counts[key] : null,
  }));
});
const bucketCard = computed<MatchingQueueBucket | null>({
  get: () => (CARD_BUCKETS.some((card) => card.key === bucket.value) ? bucket.value : null),
  set: (key) => { if (key) bucket.value = key; },
});
function bucketOptionLabel(key: MatchingQueueBucket): string {
  const counts = bucketCounts.value;
  const n = counts && counts !== 'failed' ? counts.counts[key] : null;
  return n === null ? BUCKET_LABELS[key] : `${BUCKET_LABELS[key]} (${n})`;
}

function abortReads() {
  countsGeneration += 1;
  countsController?.abort();
  countsController = null;
  countsKey = '';
  listGeneration += 1;
  listController?.abort();
  listController = null;
  abortLiveDetail();
  detailGeneration += 1;
  detailController?.abort();
  detailController = null;
  diagnosticsGeneration += 1;
  diagnosticsController?.abort();
  diagnosticsController = null;
}

function clearDrawerState() {
  abortLiveDetail();
  detailGeneration += 1;
  detailController?.abort();
  detailController = null;
  diagnosticsGeneration += 1;
  diagnosticsController?.abort();
  diagnosticsController = null;
  clearInviteState();
  profileCandidate.value = null;
  drawerMinHeight.value = 0;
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
  bucketCounts.value = null;
  rows.value = [];
  total.value = null;
  state.value = 'idle';
  loadError.value = '';
  clearDrawerState();
}

function clearAll() {
  inviteStash = null;
  drawerPlace = null;
  hiddenUnitId = null;
  unconfirmedInvites.clear();
  clearVisibleData();
  if (page.value !== 1) {
    suppressPageWatch = true;
    page.value = 1;
    suppressPageWatch = false;
  }
}

async function loadList(options: { quiet?: boolean } = {}) {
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
  // A live re-read keeps the rows on screen (no skeleton) and stays silent if it fails.
  // Only a list already shown can stay: otherwise it is an ordinary read.
  const quiet = options.quiet === true && state.value === 'ready';
  void loadCounts(options.quiet === true);
  const readKey = filterKey();
  if (!quiet) {
    listMinHeight.value = listBox.value?.offsetHeight ?? 0;
    state.value = 'loading';
    loadError.value = '';
  }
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
    // A quiet read past the new last page keeps the rows until the clamped page lands: no empty flash.
    const pastEnd =
      quiet &&
      result.items.length === 0 &&
      result.total !== null &&
      result.total > 0 &&
      page.value > Math.ceil(result.total / pageSize);
    if (!pastEnd) rows.value = quiet ? inShownOrder(result.items) : result.items;
    rowsFilterKey.value = readKey;
    total.value = result.total;
    state.value = 'ready';
    return run;
  } catch (reason) {
    if (run !== listGeneration || signature !== principal.value || controller.signal.aborted) return;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) {
      clearAll();
      state.value = 'denied';
      return;
    }
    // Quiet: the next change, focus or resync reads again.
    if (quiet) return;
    rows.value = [];
    total.value = null;
    state.value = 'error';
    loadError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (listController === controller) listController = null;
    if (run === listGeneration) listMinHeight.value = 0;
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

function selectRow(row: MatchingQueueRow) {
  linkedUnit.value = '';
  void openDetail(row);
}

async function openDetail(row: MatchingQueueRow | string) {
  const viaLink = typeof row === 'string';
  const unitId = viaLink ? row : row.unitId;
  const accessToken = auth.token ?? '';
  if (!canRead.value || !accessToken) return;
  if (selected.value && selected.value.unitId !== unitId) clearInviteState();
  if (inviteStash && inviteStash.unitId !== unitId) inviteStash = null;
  if (drawerOpen.value && selected.value?.unitId === unitId) rememberDrawerPlace();
  else profileCandidate.value = null;
  if (drawerPlace?.unitId !== unitId) drawerPlace = null;
  const place = drawerPlace;
  abortLiveDetail();
  const run = ++detailGeneration;
  detailController?.abort();
  diagnosticsGeneration += 1;
  diagnosticsController?.abort();
  diagnosticsController = null;

  const controller = new AbortController();
  detailController = controller;
  const signature = principal.value;

  drawerMinHeight.value = place?.height ?? 0;
  if (place) void nextTick(() => { if (drawerPanel.value) drawerPanel.value.scrollTop = place.scroll; });
  drawerOpen.value = !viaLink;
  selected.value = viaLink ? null : row;
  detail.value = null;
  detailError.value = '';
  detailLoading.value = true;
  diagnostics.value = null;
  diagnosticsError.value = '';
  diagnosticsLoading.value = true;

  let diagnosticsPromise = viaLink ? undefined : loadDiagnostics(unitId, signature, accessToken);
  try {
    const fresh = await smMatchingApi.getUnitDetail(unitId, {
      accessToken,
      signal: controller.signal,
    });
    if (
      run !== detailGeneration ||
      signature !== principal.value ||
      (viaLink ? linkedUnit.value !== unitId : selected.value?.unitId !== unitId) ||
      controller.signal.aborted
    ) {
      return;
    }
    if (viaLink && fresh.unitId !== unitId) throw new Error('Unexpected matching target');
    if (viaLink) {
      selected.value = fresh;
      drawerOpen.value = true;
      diagnosticsPromise = loadDiagnostics(unitId, signature, accessToken);
    }
    detail.value = fresh;
    syncUnconfirmed(fresh);
    if (viaLink) void nextTick(() => document.getElementById('sm-matching-unit-title')?.focus());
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
  if (run === detailGeneration) {
    drawerMinHeight.value = 0;
    drawerPlace = null;
  }
  if (run === detailGeneration && detail.value && selected.value?.unitId === unitId) restoreInviteDraft();
}

function closeDrawer() {
  linkedUnit.value = '';
  inviteStash = null;
  drawerPlace = null;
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
    stashInvite();
    // After a tab hide the drawer is already closed; an unfinished invitation still names its unit.
    const draftUnitId = inviteStash?.unitId ?? null;
    const openUnitId = linkedUnit.value || (drawerOpen.value ? selected.value?.unitId ?? null : null) || draftUnitId || hiddenUnitId;
    hiddenUnitId = null;
    const linkedAtStart = linkedUnit.value;
    clearVisibleData();
    if (!canRead.value || !(auth.token ?? '')) {
      clearAll();
      state.value = 'denied';
      return;
    }
    const listRun = await loadList();
    if (openUnitId && listRun === listGeneration && linkedAtStart === linkedUnit.value && !drawerOpen.value) {
      const freshRow = rows.value.find((row) => row.unitId === openUnitId);
      if (linkedAtStart) await openDetail(openUnitId);
      else if (freshRow) await openDetail(freshRow);
      else if (inviteStash?.unitId === openUnitId) inviteStash = null; // unit left the queue: drop the draft
    }
  } finally {
    revalidating = false;
    settleLiveRecheck();
  }
}

/** FH-09: focus on a page still showing its data re-reads it in place (a 401 or 403 still closes everything); it used to
 * clear the list and the drawer each time the window was clicked. Coming back to a hidden tab still starts clean. */
function onWindowFocus() {
  if (revalidating) return;
  if (state.value === 'ready' || state.value === 'loading') void quietRefresh();
  else void revalidate();
}

function onVisibilityChange() {
  if (typeof document === 'undefined') return;
  if (document.visibilityState === 'hidden') {
    stashInvite();
    rememberDrawerPlace();
    hiddenUnitId = drawerOpen.value ? selected.value?.unitId ?? null : hiddenUnitId;
    clearVisibleData();
    return;
  }
  void revalidate();
}

// --- Live refresh (SM UAT L01) -------------------------------------------------------
// Socket events are wake-up signals only: their status is never read. The queue and the open
// unit are read again over REST, quietly (no skeleton; rows, filters and page kept), and a closed
// drawer is never reopened. Never clearAll()/clearVisibleData() here: they are the privacy reset
// (401/403, principal change, tab hide) and would drop the F08 unconfirmed invitations.
//
// Not followed: order events. Since backend 0e3c637 staff get a booking event for every booking
// change, accept included (the order insert also announces its booking), while the staff room
// hears every order of the system and useLiveReload cannot filter orders by booking.
const LIVE_OFFLINE_POLL_MS = 30_000;
/** The server expires an invitation by a sweep that can lag; read a little after the deadline. */
const EXPIRY_GRACE_MS = 2_000;
/** A deadline further away than this is bad data; focus, resync and events cover the rest. */
const EXPIRY_HORIZON_MS = 24 * 60 * 60 * 1000;

let liveRun = 0;
let liveRecheck = false;
// One live read at a time: a new one would abort the read in flight, so a steady flow of
// events would restart it forever and nothing would ever land.
let liveInFlight = false;
let liveDisposed = false;
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
let stopOfflinePoll: (() => void) | null = null;

/** Booking ids on screen: each row's lead booking, and the open unit's devices. */
function shownBookingIds(): Set<string> {
  const ids = new Set(rows.value.map((row) => row.leadBookingId));
  if (drawerOpen.value) {
    if (selected.value) ids.add(selected.value.leadBookingId);
    for (const device of detail.value?.devices ?? []) ids.add(device.bookingId);
  }
  return ids;
}

/**
 * Staff hear every booking change in the system. A change to a shown booking is read again. A page
 * with room left also follows the others, since a unit entering this filter (a new booking, or an
 * invitation from another SM tab) would appear on it. A full page ignores them to bound the load;
 * a new unit there shows on focus, resync or the next change to a shown booking.
 */
function wantsBookingEvents(events: BookingUpdatedEvent[]): boolean {
  if (rows.value.length < pageSize) return true;
  const ids = shownBookingIds();
  return events.some((event) => ids.has(event.bookingId));
}

/** Work a live read must not cut across (an invitation or its F08 check, a focus reload, a detail opening). */
function liveBusy(): boolean {
  return revalidating || inviteSubmitting.value || checkingInvite.value || detailLoading.value;
}

/** A change heard while busy is read once the work settles. */
function settleLiveRecheck() {
  if (liveRecheck && !liveBusy()) void quietRefresh();
}

async function quietRefresh() {
  if (liveDisposed || !canRead.value || !(auth.token ?? '')) return;
  // A hidden tab has no rows on purpose; coming back reads everything again.
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  // Follow a list that is shown or being read; denied, error and idle stay as they are, and their
  // next ordinary read is fresh anyway, so a pending re-read is dropped.
  if (state.value !== 'ready' && state.value !== 'loading') {
    liveRecheck = false;
    return;
  }
  // Never cut across a read in flight (live, or an ordinary one: mount, filter, page): read once it lands.
  if (liveBusy() || liveInFlight || state.value === 'loading') {
    liveRecheck = true;
    return;
  }
  liveRecheck = false;
  liveInFlight = true;
  try {
    const run = ++liveRun;
    const signature = principal.value;
    const openUnitId = drawerOpen.value ? selected.value?.unitId ?? null : null;
    const detailRun = detailGeneration;
    const inviteRun = inviteGeneration;
    const listRun = await loadList({ quiet: true });
    if (liveDisposed || run !== liveRun || listRun === undefined || listRun !== listGeneration || signature !== principal.value) return;
    // Units left the filter and this page no longer exists: move to the last one, quietly. The page
    // watcher runs after this read is marked done, so its read is not deferred.
    if (totalPages.value !== null && page.value > totalPages.value) {
      quietPageLoad = true;
      page.value = totalPages.value;
      return;
    }
    // Same guards as refreshAfterInvite: a closed drawer or a newer selection wins.
    if (
      !openUnitId ||
      detailRun !== detailGeneration ||
      inviteRun !== inviteGeneration ||
      !canRead.value ||
      !drawerOpen.value ||
      selected.value?.unitId !== openUnitId
    ) return;
    if (liveBusy()) {
      liveRecheck = true;
      return;
    }
    await refreshOpenDetail(openUnitId, signature);
  } finally {
    liveInFlight = false;
    // After a page clamp the page watcher's read also covers a pending re-read.
    if (!quietPageLoad) settleLiveRecheck();
  }
}

/** Re-reads the open unit in place: no "đang tải", no reset of diagnostics or of the invite dialog. */
async function refreshOpenDetail(unitId: string, signature: string) {
  const accessToken = auth.token ?? '';
  if (!accessToken) return;
  const detailRun = detailGeneration;
  const inviteRun = inviteGeneration;
  const run = ++liveDetailRun;
  liveDetailController?.abort();
  const controller = new AbortController();
  liveDetailController = controller;
  const stale = () =>
    run !== liveDetailRun ||
    controller.signal.aborted ||
    detailRun !== detailGeneration ||
    inviteRun !== inviteGeneration ||
    signature !== principal.value ||
    !canRead.value ||
    !drawerOpen.value ||
    selected.value?.unitId !== unitId;
  try {
    const fresh = await smMatchingApi.getUnitDetail(unitId, { accessToken, signal: controller.signal });
    if (stale() || fresh.unitId !== unitId) return;
    const before = detail.value?.unitId === unitId ? detail.value : null;
    keepCandidatesInPlace(() => {
      detail.value = fresh;
      // The header shows the unit's state too.
      selected.value = fresh;
      detailError.value = '';
      syncUnconfirmed(fresh);
    });
    if (before && before.matchingState !== 'matched' && fresh.matchingState === 'matched') {
      // Accepting is only an answer; the order is named only once the server returns it.
      inviteNotice.value = !canReadOrders.value
        ? 'Kỹ thuật viên vừa nhận việc.'
        : hasLinkedOrder.value
          ? 'Kỹ thuật viên vừa nhận việc. Đơn sửa chữa liên quan ở bên dưới.'
          : 'Kỹ thuật viên vừa nhận việc · đang cập nhật đơn sửa chữa.';
    }
  } catch (failure) {
    if (stale()) return;
    if ([401, 403].includes(getHttpStatus(failure) ?? 0)) {
      clearAll();
      state.value = 'denied';
    }
    // Any other failure keeps the detail on screen; the next change, focus or resync reads again.
  } finally {
    if (liveDetailController === controller) liveDetailController = null;
  }
}

/** Earliest future deadline on screen: rows' current invitation, and the open unit's live manual invitation. */
function nextInvitationDeadline(): number | null {
  const deadlines: Array<string | null | undefined> = rows.value.map((row) => row.invitationSummary?.currentExpiresAt);
  if (drawerOpen.value && detail.value) {
    deadlines.push(detail.value.invitationSummary?.currentExpiresAt);
    for (const invitation of detail.value.invitations) {
      if (invitation.source === 'staff_manual' && invitation.status === 'pending' && invitation.isExpiredAtRead !== true) {
        deadlines.push(invitation.expiresAt);
      }
    }
  }
  const now = Date.now();
  let earliest: number | null = null;
  for (const value of deadlines) {
    const at = value ? Date.parse(value) : Number.NaN;
    if (!Number.isFinite(at) || at <= now || at > now + EXPIRY_HORIZON_MS) continue;
    if (earliest === null || at < earliest) earliest = at;
  }
  return earliest;
}

/**
 * One timer for the next invitation deadline: an expiry reaches staff only after the sweep, so the
 * row would keep "đang chờ" until then. A past deadline is ignored, so a read cannot loop.
 */
function scheduleExpiryRefresh() {
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = null;
  if (liveDisposed) return;
  const deadline = nextInvitationDeadline();
  if (deadline === null) return;
  expiryTimer = setTimeout(() => {
    expiryTimer = null;
    void quietRefresh();
  }, deadline - Date.now() + EXPIRY_GRACE_MS);
}

useLiveReload(quietRefresh, { bookings: wantsBookingEvents });
// `state`: an ordinary read that lands (or fails) settles a re-read deferred while it ran.
watch([inviteSubmitting, checkingInvite, detailLoading, state], settleLiveRecheck);
// Every list or detail read replaces these refs, so the deadline timer follows each read.
watch([rows, detail, drawerOpen], scheduleExpiryRefresh);

watch(linkedUnit, unit => {
  if (!unit) inviteStash = null;
  clearDrawerState();
  if (unit && canRead.value && state.value !== 'denied') void openDetail(unit);
}, { flush: 'sync' });

onMounted(() => {
  if (canRead.value) {
    void loadList();
    if (linkedUnit.value) void openDetail(linkedUnit.value);
  }
  else state.value = 'denied';
  if (typeof window !== 'undefined') window.addEventListener('focus', onWindowFocus);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
  // whileOffline also polls once on reconnect/resync, which useLiveReload's onResync already reads:
  // keep only the ticks while the socket is down, so a reconnect costs one read.
  stopOfflinePoll = whileOffline(() => {
    if (!chatSocketService.connected) void quietRefresh();
  }, LIVE_OFFLINE_POLL_MS);
});

watch(principal, () => {
  linkedUnit.value = '';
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
  const quiet = quietPageLoad;
  quietPageLoad = false;
  if (suppressPageWatch) return;
  if (nextPage !== previousPage) void (quiet ? quietRefresh() : loadList());
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('focus', onWindowFocus);
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
  liveDisposed = true;
  stopOfflinePoll?.();
  stopOfflinePoll = null;
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = null;
  abortReads();
  inviteStash = null;
  clearInviteState();
});
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader
      class="animate-slide-up"
      title="Hàng đợi điều phối"
      :count="state === 'ready' || keepsRows ? total : null"
      subtitle="Theo dõi đơn vị điều phối, nhóm nhiều thiết bị, chẩn đoán ứng viên và gửi lời mời kỹ thuật viên khi đủ điều kiện."
    />

    <p
      class="rounded-[var(--radius-md)] border border-ink-200/80 bg-ink-50/70 px-4 py-2.5 text-xs text-ink-600"
      data-testid="matching-unit-scope-note"
    >
      Mỗi hàng là một đơn vị điều phối: yêu cầu đơn lẻ hoặc 1 nhóm nhiều thiết bị gộp chung lượt. Số đếm trên Tổng quan tính theo từng yêu cầu đặt lịch riêng lẻ, nên tổng hai nơi có thể khác nhau. SM có thể gửi lời mời cho kỹ thuật viên đủ điều kiện khi máy chủ cho phép; đây không phải thao tác gán đơn và đơn dịch vụ chỉ được tạo khi kỹ thuật viên nhận việc.
    </p>

    <div v-if="linkedUnit && !drawerOpen && state !== 'denied'" class="rounded-[var(--radius-md)] border border-ink-200 bg-white p-4 text-sm">
      <div v-if="detailError" role="alert" data-testid="matching-target-error">
        Chưa mở được lịch hẹn liên kết. Kiểm tra lại lịch trước khi gửi lời mời.
        <button type="button" class="ml-2 min-h-11 cursor-pointer font-medium text-brand-700 hover:underline" @click="openDetail(linkedUnit)">Thử lại</button>
      </div>
      <p v-else-if="detailLoading" role="status">Đang mở lịch hẹn liên kết…</p>
      <button v-else type="button" class="min-h-11 cursor-pointer font-medium text-brand-700 hover:underline" @click="openDetail(linkedUnit)">Mở lại lịch hẹn liên kết</button>
    </div>
    <ConsoleCountCards v-if="state !== 'denied'" v-model="bucketCard" class="animate-slide-up-delay-1" :cards="bucketCards" clear-to="waiting" group-label="Lọc hàng đợi theo nhóm" :loading="bucketCounts === null" @retry="loadCounts(true)" />

    <div class="animate-slide-up-delay-1 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200/90 bg-white p-3 shadow-(--shadow-e1)">
      <ConsoleSearch
        v-model="search"
        :maxlength="100"
        placeholder="Mã đơn vị, dịch vụ hoặc tên khách hàng"
        label="Tìm đơn vị điều phối"
      />
      <select v-model="bucket" :class="consoleField" aria-label="Nhóm trạng thái" data-testid="matching-bucket">
        <option v-for="key in MATCHING_QUEUE_BUCKETS" :key="key" :value="key">{{ bucketOptionLabel(key) }}</option>
      </select>
      <span v-if="bucketCounts === 'failed'" class="text-xs text-ink-600" role="status" data-testid="matching-counts-failed">Chưa tải được số theo nhóm</span>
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

    <div ref="listBox" class="animate-slide-up-delay-2 space-y-5" :style="listMinHeight ? { minHeight: `${listMinHeight}px` } : undefined">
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
          :loading="loading && !keepsRows"
          class="transition-opacity"
          :class="{ 'opacity-60': keepsRows }"
          :aria-busy="keepsRows"
          :row-key="(row: MatchingQueueRow) => row.unitId"
          :row-test-id="(row: MatchingQueueRow) => `matching-row-${row.unitId}`"
          empty-text="Không có đơn vị điều phối phù hợp."
        >
          <template #cell-unit="{ row }">
            <button
              type="button"
              class="block max-w-full cursor-pointer truncate text-left font-num font-semibold text-brand-700 transition-colors hover:text-brand-800 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              @click="selectRow(row)"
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
            <GuaranteeIndicator :guarantee="row.guarantee" high-risk class="mt-1" />
            <div
              v-if="row.customerHighRisk"
              class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 px-2 py-1 text-xs text-warning-800"
              role="note"
              data-testid="matching-row-high-risk"
            >
              <span><span aria-hidden="true">⚠ </span>{{ matchingRiskLineText(row) }}</span>
              <router-link
                v-if="row.customer && canOpenCustomer"
                :to="customerDirectoryLink(row.customer)"
                class="inline-flex min-h-6 items-center font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                :aria-label="`Mở khách ${row.customer.fullName}`"
                data-testid="matching-row-open-customer"
              >Mở khách ›</router-link>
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
          <section ref="drawerPanel" class="fh-drawer-panel flex h-full w-full max-w-2xl flex-col overflow-y-auto overscroll-contain border-l border-ink-200 bg-white shadow-(--shadow-e3)">
            <header class="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ink-200/80 bg-ink-25/95 px-6 py-4 backdrop-blur">
              <div class="min-w-0">
                <h2 id="sm-matching-unit-title" tabindex="-1" class="truncate font-num text-lg font-semibold text-ink-900">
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

            <div ref="drawerBody" class="space-y-6 px-4 py-5 text-sm sm:px-6" :style="drawerMinHeight ? { minHeight: `${drawerMinHeight}px` } : undefined">
              <p
                class="rounded-[var(--radius-sm)] border border-ink-200/80 bg-ink-50/70 px-3.5 py-2 text-xs text-ink-600"
                data-testid="matching-readonly-notice"
              >
                Dữ liệu chỉ đọc: thông tin liên hệ đã được che, không hiển thị ghi chú tự do hay tọa độ. SM chỉ có thể gửi lời mời; không có thao tác gán kỹ thuật viên thủ công.
              </p>

              <p
                v-if="inviteNotice"
                role="status"
                class="rounded-[var(--radius-sm)] border border-ink-200 bg-ink-50 px-3.5 py-2 text-xs text-ink-800"
                data-testid="matching-invite-notice"
              >
                {{ inviteNotice }}
              </p>

              <div
                v-if="unconfirmed && detail && detail.unitId === unconfirmed.unitId"
                role="status"
                class="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 px-3.5 py-2 text-xs text-warning-900"
                data-testid="matching-invite-checking"
              >
                <span>Đang kiểm tra lời mời đã gửi tới {{ unconfirmed.technicianName }}: chưa có xác nhận từ máy chủ. Hệ thống không tự gửi lại.</span>
                <button
                  type="button"
                  class="min-h-11 cursor-pointer rounded-[var(--radius-sm)] border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-800 hover:bg-ink-50 disabled:cursor-wait disabled:opacity-60"
                  :disabled="checkingInvite"
                  :aria-busy="checkingInvite"
                  data-testid="matching-invite-recheck"
                  @click="recheckInvite"
                >{{ checkingInvite ? 'Đang kiểm tra…' : 'Kiểm tra lại' }}</button>
              </div>

              <div v-if="detailLoading" class="space-y-4" role="status">
                <span class="sr-only">Đang tải chi tiết đơn vị điều phối…</span>
                <FhSkeleton height="260px" rounded="md" />
                <FhSkeleton height="96px" rounded="md" />
                <FhSkeleton height="96px" rounded="md" />
              </div>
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
                          <GuaranteeIndicator :guarantee="detail.guarantee" high-risk class="mt-1" />
                          <span v-if="detail.customerHighRisk" class="mt-1 block text-warning-800" data-testid="matching-detail-high-risk">
                            <span aria-hidden="true">⚠ </span>{{ matchingRiskLineText(detail) }}
                            <router-link
                              v-if="canOpenCustomer"
                              :to="customerDirectoryLink(detail.customer)"
                              class="ml-1 font-medium text-brand-700 hover:underline"
                              data-testid="matching-detail-open-customer"
                            >Mở khách ›</router-link>
                          </span>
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
                        <span class="flex flex-wrap items-center gap-1.5">
                          <span
                            class="rounded px-1.5 py-0.5 font-medium"
                            :class="inv.source === 'staff_manual' ? 'bg-brand-50 text-brand-700' : 'bg-ink-100 text-ink-600'"
                          >
                            {{ invitationSourceLabel(inv) }}
                          </span>
                          <span class="font-medium text-ink-700">
                            {{ labelFrom(INVITATION_STATUS_LABELS, inv.status, 'Trạng thái chưa xác định') }}
                            <span v-if="inv.isExpiredAtRead === true" class="ml-1 text-warning-700">(Quá hạn khi đọc)</span>
                          </span>
                        </span>
                      </div>
                      <p v-if="inv.source === 'staff_manual'" class="text-ink-600">
                        {{ invitationOutcomeLabel(inv) }}
                      </p>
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

              <section ref="candidatesBox" aria-label="Chẩn đoán ứng viên kỹ thuật viên" data-testid="matching-diagnostics">
                <h3 class="font-semibold text-ink-900">Chẩn đoán ứng viên kỹ thuật viên</h3>
                <p
                  v-if="canSendInvitePermission && detail?.dispatchCapability && !canInviteByCapability"
                  class="mt-1 rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 px-3 py-2 text-xs text-warning-800"
                  data-testid="matching-dispatch-reason"
                >
                  {{ dispatchDisabledReason }}
                </p>
                <div v-if="diagnosticsLoading" class="mt-2 space-y-3" role="status">
                  <span class="sr-only">Đang tải chẩn đoán ứng viên…</span>
                  <FhSkeleton height="64px" rounded="md" />
                  <FhSkeleton v-for="line in 4" :key="line" height="76px" rounded="md" />
                </div>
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
                    <h4 class="font-medium text-ink-800">Ứng viên đủ điều kiện</h4>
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
                        <div class="flex min-h-11 w-full flex-wrap items-center gap-2 sm:w-auto">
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
                          <button
                            v-if="canViewProfile"
                            type="button"
                            class="inline-flex h-11 cursor-pointer items-center rounded-[var(--radius-sm)] border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-800 transition-colors hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 sm:h-8"
                            :aria-label="`Xem hồ sơ ${candidate.fullName}`"
                            :data-testid="`matching-profile-${candidate.userId}`"
                            @click="profileCandidate = candidate"
                          >
                            Xem hồ sơ
                          </button>
                          <!-- Holds the button's place while the unit is read again, so the rows keep their height. -->
                          <span v-if="canSendInvitePermission && detailLoading" class="inline-flex h-11 items-center rounded-[var(--radius-sm)] bg-ink-100 px-3 text-xs font-semibold text-ink-400 sm:h-8" aria-hidden="true">Mời kỹ thuật viên</span>
                          <button
                            v-else-if="canSendInvite && isInvitableCandidate(candidate)"
                            type="button"
                            class="inline-flex h-11 cursor-pointer items-center rounded-[var(--radius-sm)] bg-brand-600 px-3 text-xs font-semibold text-white sm:h-8 transition-colors hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-45"
                            :disabled="inviteSubmitting"
                            :data-testid="`matching-invite-${candidate.userId}`"
                            @click="openInvite(candidate)"
                          >
                            Mời kỹ thuật viên
                          </button>
                          <span
                            v-else-if="canSendInvite && !isInvitableCandidate(candidate)"
                            class="text-xs text-ink-500"
                          >
                            Không đủ điều kiện để mời
                          </span>
                        </div>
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

    <CandidateProfilePanel
      :candidate="profileCandidate"
      :service-names="detail?.serviceNames ?? selected?.serviceNames ?? []"
      :distance-text="formatDistanceBand(profileCandidate?.distanceBand ?? null)"
      :can-invite="canInviteFromProfile"
      @close="profileCandidate = null"
      @invite="inviteFromProfile"
    />

    <MatchingInviteDialog
      :open="inviteOpen"
      :unit-code="detail?.unitCode ?? selected?.unitCode ?? ''"
      :technician-name="inviteTarget?.technicianName ?? ''"
      :technician-code="inviteTarget?.technicianCode ?? null"
      :reason="inviteReason"
      :error="inviteError"
      :submitting="inviteSubmitting"
      :confirm-disabled="!canSubmitInviteTarget"
      :competing-warning="hasCompetingInvites"
      @update:reason="onInviteReasonInput"
      @confirm="submitInvite"
      @cancel="closeInvite"
    />
  </div>
</template>
