<script setup lang="ts">
// V3 C05 (design 7.6, decisions 21/12/2026): "Nghỉ & quay lại" in the technician directory. Technicians who stopped
// cooperating, their exits, old obligations and reserve are read only; a Service Manager with
// technician_cooperation:decide answers an open return request. A 409 reads again and never sends twice.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { FileQuestion, LogOut, RotateCcw, Undo2, Users, X } from 'lucide-vue-next';
import { FhButton, FhConfirmDialog } from '..';
import ConsoleCountCards from './ConsoleCountCards.vue';
import ConsoleLoadError from './ConsoleLoadError.vue';
import ConsolePagination from './ConsolePagination.vue';
import ConsoleSearch from './ConsoleSearch.vue';
import ConsoleTable, { type ConsoleColumn } from './ConsoleTable.vue';
import { CONSOLE_LOAD_ERROR, consoleField, consoleLabel, consoleTextarea } from './console-ui';
import {
  CooperationContractError,
  cooperationErrorCode,
  technicianCooperationApi,
  type CooperationDetail,
  type CooperationListRow,
  type CooperationReturnRequest,
  type CooperationState,
  type ExitReserve,
  type Obligations,
  type ReturnDecision,
  type ReturnStatus,
  type SecurityHold,
} from '../../api/technician-cooperation.api';
import { getHttpStatus } from '../../api/client';
import { pageCount } from '../../api/paging';
import { SEARCH_MAX_LENGTH, useQueryChoice, useQueryPage, useQueryState } from '../../composables/useQueryState';
import { useFilterCounts } from '../../composables/useFilterCounts';
import { queryKeys } from '../../lib/query-keys';
import { useAuthStore } from '../../stores/auth';
import { UserRole } from '../../types';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateString, vnDateTimeString } from '../../utils/vn-time';

type LoadState = 'idle' | 'loading' | 'ready' | 'denied' | 'unavailable' | 'error';

const columns: ConsoleColumn[] = [
  { key: 'technician', label: 'Kỹ thuật viên' },
  { key: 'exitedAt', label: 'Ngày dừng' },
  { key: 'request', label: 'Yêu cầu' },
  { key: 'obligations', label: 'Nghĩa vụ còn', hideBelow: 'lg' },
  { key: 'reserve', label: 'Bảo đảm', hideBelow: 'xl' },
];

const RETURN_LABELS: Record<string, string> = {
  NONE: 'Chưa xin quay lại',
  REQUESTED: 'Xin quay lại',
  NEEDS_INFO: 'Cần bổ sung',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Từ chối',
};
const REASON_LABELS: Record<string, string> = {
  TEMPORARY_BREAK: 'Nghỉ tạm thời',
  CHANGE_JOB: 'Đổi công việc',
  OTHER: 'Lý do khác',
};
const RESERVE_LABELS: Record<string, string> = {
  HELD: 'Đang giữ',
  RELEASED: 'Đã trả lại',
  OWNER_REVIEW: 'FixHome đang xem xét',
};
/** An unknown value reads neutrally, never as a decision. */
const returnLabel = (status: string | null) => RETURN_LABELS[status ?? 'NONE'] ?? 'Đang đồng bộ';
const reasonLabel = (code: string) => REASON_LABELS[code] ?? 'Chưa rõ lý do';

function obligationsText(value: Obligations | null, clearedAt: string | null): string {
  if (clearedAt) return 'Đã xong';
  if (!value) return 'Chưa xác minh';
  return `${value.activeOrders} đơn · ${value.activeWarranties} bảo hành · ${value.openClaims} claim`;
}
/** A reserve row that exists. */
function reserveText(state: string | null, amount: number | null, quoteStatus?: string): string {
  if (state && RESERVE_LABELS[state]) return RESERVE_LABELS[state];
  // A state this build does not know (e.g. a future DEDUCTED), or a missing state or amount, is unknown:
  // never "Chưa áp dụng" or 0đ.
  if (state !== 'NONE' || amount === null) return 'Chưa có dữ liệu';
  if (quoteStatus === 'UNKNOWN') return 'Chưa xác minh';
  // NONE: display only with the current flags.
  return amount ? `Chưa áp dụng · ${amount.toLocaleString('vi-VN')}đ` : 'Chưa áp dụng';
}
// L06: the security holds block. Read only, from the cooperation detail; the Admin ledger is never called here.
const NO_DATA = 'Chưa có dữ liệu';
const HOLD_STATE_LABELS: Record<string, string> = { HELD: 'Đang giữ', RELEASED: 'Đã trả lại' };
const PENDING_LABELS: Record<string, string> = {
  ACTIVE_ORDERS: 'Còn đơn đang làm',
  ACTIVE_WARRANTIES: 'Còn bảo hành đang hiệu lực',
  OPEN_CLAIMS: 'Còn yêu cầu bảo hành đang mở',
  READ_FAILED: 'Chưa đọc được việc còn lại',
};
// FH-13: a live hold is real money the technician cannot withdraw; the test ledger always says it is fake money.
const holdLedgerLabel = (hold: SecurityHold) => (hold.ledger === 'SANDBOX' ? 'Sổ thử nghiệm · tiền giả, ví không bị trừ' : 'Tiền thật trong ví kỹ thuật viên');
function holdPendingText(hold: SecurityHold): string {
  if (hold.state === 'RELEASED') return hold.releasedAt ? `Đã trả lại ${vnDateTimeString(hold.releasedAt)}` : 'Đã trả lại';
  if (hold.pendingReason) return PENDING_LABELS[hold.pendingReason] ?? NO_DATA;
  // A new hold has no reason until the first check of the technician's open work.
  return hold.lastCheckedAt ? NO_DATA : 'Chờ kiểm tra đơn và bảo hành còn lại';
}
function holdReviewText(hold: SecurityHold): string {
  if (!hold.reviewRequired) return 'Không';
  return hold.reviewReason === 'AMOUNT_BELOW_POLICY' ? 'Cần xem xét · số tiền thấp hơn mức quy định' : 'Cần xem xét';
}
/** The exits sharing a hold, by receipt number; an exit not in this detail is counted, never named. */
function holdEpisodesText(hold: SecurityHold, detailValue: CooperationDetail): string {
  if (!hold.episodeIds.length) return NO_DATA;
  const known = hold.episodeIds.flatMap((id) => {
    const receiptNo = detailValue.episodes.find((episode) => episode.episodeId === id)?.receiptNo;
    return receiptNo ? [receiptNo] : [];
  });
  const unknown = hold.episodeIds.length - known.length;
  return [...known, ...(unknown > 0 ? [`${unknown} lần dừng khác`] : [])].join(', ');
}
function episodeReserveText(reserve: ExitReserve | null, detailValue: CooperationDetail): string {
  if (!reserve) return 'Chưa áp dụng';
  const base = reserveText(reserve.state, reserve.amountVnd, reserve.quoteStatus);
  if (reserve.state !== 'HELD' && reserve.state !== 'RELEASED') return base;
  const ledger = detailValue.securityHolds?.find((hold) => hold.id === reserve.holdId)?.ledger;
  const amount = reserve.amountVnd === null ? '' : ` · ${reserve.amountVnd.toLocaleString('vi-VN')}đ`;
  return `${base}${amount}${ledger === 'SANDBOX' ? ' (tiền giả)' : ''}`;
}
// The list LEFT JOINs the reserve: null state and null amount mean no reserve row, so nothing was applied.
const rowReserveText = (row: CooperationListRow) =>
  row.reserveState === null && row.reserveAmountVnd === null ? 'Chưa áp dụng' : reserveText(row.reserveState, row.reserveAmountVnd);

const auth = useAuthStore();
const canRead = computed(() => auth.hasPermission('technician_cooperation:read'));
// The server lets only a Service Manager decide; the web's hasPermission is always true for ADMIN.
const canDecide = computed(() => auth.userRole === UserRole.SERVICE_MANAGER && auth.hasPermission('technician_cooperation:decide'));
const principal = computed(() => [auth.token ?? '', auth.user?.id ?? '', String(auth.userRole ?? ''), [...(auth.permissions ?? [])].sort().join(',')].join('|'));

// Prefixed keys: the directory list keeps its own q/page in the same address.
const search = useQueryState<string>('cq', raw => (raw ?? '').slice(0, SEARCH_MAX_LENGTH), value => value.trim() ? value : undefined);
const stateFilter = useQueryChoice<CooperationState | ''>('cstate', ['', 'EXITED', 'RETURNED'], '');
const returnFilter = useQueryChoice<ReturnStatus | ''>('creturn', ['', 'NONE', 'REQUESTED', 'NEEDS_INFO', 'APPROVED', 'REJECTED'], '');
const page = useQueryPage('cpage');
// V5: "Việc cần làm" opens one technician's request (?ctech=&cepisode=&creq=). Ids only, never names or phones.
const LINK_ID = /^[A-Za-z0-9_-]{1,64}$/;
const linkId = (raw: string | null | undefined) => (raw && LINK_ID.test(raw) ? raw : '');
const linkedTechnician = useQueryState<string>('ctech', linkId, value => value || undefined);
const linkedEpisode = useQueryState<string>('cepisode', linkId, value => value || undefined);
const linkedRequest = useQueryState<string>('creq', linkId, value => value || undefined);
const pageSize = 20;

const rows = ref<CooperationListRow[]>([]);
const total = ref(0);
const state = ref<LoadState>('idle');
const loadError = ref('');
const loading = computed(() => state.value === 'loading');
const totalPages = computed(() => pageCount(total.value, pageSize));
// FH-10: count cards, one filter each (exit state or request state), counted by the server for the same search.
type CooperationCard = 'all' | 'exited' | 'requested' | 'needs_info' | 'returned';
const CARD_FILTERS: Record<CooperationCard, { state: CooperationState | ''; returnStatus: ReturnStatus | '' }> = {
  all: { state: '', returnStatus: '' },
  exited: { state: 'EXITED', returnStatus: '' },
  requested: { state: '', returnStatus: 'REQUESTED' },
  needs_info: { state: '', returnStatus: 'NEEDS_INFO' },
  returned: { state: 'RETURNED', returnStatus: '' },
};
const CARD_KEYS = Object.keys(CARD_FILTERS) as CooperationCard[];
const { counts: cardCounts, supported: cardsSupported, loading: cardsLoading, reload: reloadCards } = useFilterCounts<CooperationCard>({
  key: () => queryKeys.directoryCounts('cooperation', `${auth.user?.id ?? ''}|${auth.userRole ?? ''}`, { search: search.value.trim() }),
  cards: CARD_KEYS,
  // Only once the list has answered: a server without this feature is asked one time, not twice.
  enabled: () => canRead.value && state.value === 'ready',
  // Asked with the search only: each card sets both filters itself, so its number is the list it opens.
  read: async () => {
    const { state: byState, returnStatus: byRequest } = await technicianCooperationApi.counts(search.value);
    return { all: byState.all, exited: byState.EXITED, returned: byState.RETURNED, requested: byRequest.REQUESTED, needs_info: byRequest.NEEDS_INFO };
  },
});
const cards = computed(() => [
  { key: 'all' as const, label: 'Tất cả', count: cardCounts.value?.all ?? null, icon: Users },
  { key: 'exited' as const, label: 'Đang dừng', count: cardCounts.value?.exited ?? null, icon: LogOut },
  { key: 'requested' as const, label: 'Xin quay lại', count: cardCounts.value?.requested ?? null, icon: Undo2 },
  { key: 'needs_info' as const, label: 'Cần bổ sung', count: cardCounts.value?.needs_info ?? null, icon: FileQuestion },
  { key: 'returned' as const, label: 'Đã quay lại', count: cardCounts.value?.returned ?? null, icon: RotateCcw },
]);
const activeCard = computed<CooperationCard | null>({
  get: () => CARD_KEYS.find((card) => CARD_FILTERS[card].state === stateFilter.value && CARD_FILTERS[card].returnStatus === returnFilter.value) ?? null,
  set: (card) => {
    const filters = CARD_FILTERS[card ?? 'all'];
    stateFilter.value = filters.state;
    returnFilter.value = filters.returnStatus;
  },
});
let listGeneration = 0;
let listController: AbortController | null = null;

async function loadList() {
  if (!canRead.value) { state.value = 'denied'; return; }
  const run = ++listGeneration;
  listController?.abort();
  const controller = new AbortController();
  listController = controller;
  state.value = 'loading';
  loadError.value = '';
  try {
    const result = await technicianCooperationApi.list({
      state: stateFilter.value, returnStatus: returnFilter.value, search: search.value, page: page.value, limit: pageSize,
    }, { signal: controller.signal });
    if (run !== listGeneration) return;
    rows.value = result.items;
    total.value = result.total;
    state.value = 'ready';
  } catch (reason) {
    if (run !== listGeneration) return;
    rows.value = [];
    total.value = 0;
    const status = getHttpStatus(reason);
    // V3 C is not on this server yet: the tab says so, the directory stays usable.
    if (status === 404) state.value = 'unavailable';
    else if (status === 401 || status === 403) state.value = 'denied';
    else {
      state.value = 'error';
      loadError.value = reason instanceof CooperationContractError ? 'Dữ liệu trả về chưa đúng định dạng. Thử lại sau.' : userFacingError(reason, CONSOLE_LOAD_ERROR);
    }
  } finally {
    if (listController === controller) listController = null;
  }
}

// ── Drawer ────────────────────────────────────────────────────────────────
const selected = ref<CooperationListRow | null>(null);
const detail = ref<CooperationDetail | null>(null);
const detailLoading = ref(false);
const detailError = ref('');
const notice = ref<{ kind: 'success' | 'warning'; text: string } | null>(null);
let detailGeneration = 0;
let detailController: AbortController | null = null;

async function loadDetail(technicianId: string) {
  const run = ++detailGeneration;
  detailController?.abort();
  const controller = new AbortController();
  detailController = controller;
  detailLoading.value = true;
  detailError.value = '';
  try {
    const value = await technicianCooperationApi.detail(technicianId, { signal: controller.signal });
    if (run !== detailGeneration || value.technicianId !== technicianId) return;
    detail.value = value;
    checkLinkedRequest(value);
  } catch (reason) {
    if (run !== detailGeneration) return;
    detail.value = null;
    detailError.value = getHttpStatus(reason) === 404 ? 'Không tìm thấy hồ sơ hợp tác của kỹ thuật viên này.' : userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (run === detailGeneration) detailLoading.value = false;
    if (detailController === controller) detailController = null;
  }
}

function openDetail(row: CooperationListRow) {
  selected.value = row;
  detail.value = null;
  notice.value = null;
  resetDecision();
  void loadDetail(row.technicianId);
}

/**
 * Opened from a link: the server's current episode and open request must be the ones the link named. If they moved
 * on (decided, a newer request, another exit), say so; the drawer shows the fresh state and decides only on it.
 */
function checkLinkedRequest(value: CooperationDetail) {
  if (!linkedTechnician.value || linkedTechnician.value !== value.technicianId) return;
  if (selected.value && !selected.value.fullName && value.fullName) selected.value = { ...selected.value, fullName: value.fullName };
  const episodeMoved = !!linkedEpisode.value && value.currentEpisodeId !== linkedEpisode.value;
  const requestMoved = !!linkedRequest.value && openRequest.value?.id !== linkedRequest.value;
  if (episodeMoved || requestMoved) {
    notice.value = { kind: 'warning', text: 'Yêu cầu trong liên kết đã thay đổi hoặc đã được xử lý. Đang hiển thị trạng thái mới nhất.' };
  }
}

function openLinked() {
  const technicianId = linkedTechnician.value;
  if (!technicianId || selected.value?.technicianId === technicianId) return;
  const row = rows.value.find(item => item.technicianId === technicianId);
  // The drawer needs only the id and a name; the name comes with the detail when the row is on another page.
  selected.value = row ?? ({ technicianId, fullName: '' } as CooperationListRow);
  detail.value = null;
  notice.value = null;
  resetDecision();
  void loadDetail(technicianId);
}

function closeDrawer() {
  linkedTechnician.value = '';
  linkedEpisode.value = '';
  linkedRequest.value = '';
  ++detailGeneration;
  detailController?.abort();
  selected.value = null;
  detail.value = null;
  detailError.value = '';
  notice.value = null;
  resetDecision();
}

/** The open request of the current exit: the only one a decision can target. */
const openRequest = computed<CooperationReturnRequest | null>(() => {
  const value = detail.value;
  if (!value || value.state !== 'EXITED' || !value.currentEpisodeId) return null;
  const episode = value.episodes.find(item => item.episodeId === value.currentEpisodeId);
  const latest = episode?.returnRequests.slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  return latest && (latest.status === 'REQUESTED' || latest.status === 'NEEDS_INFO') ? latest : null;
});

// ── Decision ──────────────────────────────────────────────────────────────
const DECISION_COPY: Record<ReturnDecision, { button: string; title: string; consequence: string; confirm: string }> = {
  NEEDS_INFO: { button: 'Cần bổ sung', title: 'Yêu cầu kỹ thuật viên bổ sung?', confirm: 'Gửi yêu cầu bổ sung',
    consequence: 'Kỹ thuật viên vẫn ở trạng thái dừng và nhận ghi chú công khai của bạn để trả lời.' },
  REJECT: { button: 'Từ chối', title: 'Từ chối yêu cầu quay lại?', confirm: 'Từ chối',
    consequence: 'Kỹ thuật viên vẫn ở trạng thái dừng. Họ đọc được ghi chú công khai và có thể gửi yêu cầu mới.' },
  APPROVE: { button: 'Duyệt quay lại', title: 'Duyệt cho kỹ thuật viên quay lại?', confirm: 'Duyệt quay lại',
    consequence: 'Kỹ thuật viên nhận việc mới trở lại. Xác minh danh tính, tạm khóa, trạng thái tài khoản và khoản bảo đảm giữ nguyên; lời mời cũ không mở lại.' },
};
const decision = ref<ReturnDecision | null>(null);
const publicNote = ref('');
const internalNote = ref('');
const decisionError = ref('');
const deciding = ref(false);
/** One command id per content; a retry of the same content reuses it so the server never records twice. */
let pending: { fingerprint: string; commandId: string } | null = null;

const needsPublicNote = computed(() => decision.value === 'REJECT' || decision.value === 'NEEDS_INFO');
const publicNoteValid = computed(() => {
  const length = publicNote.value.trim().length;
  return needsPublicNote.value ? length >= 5 && length <= 1000 : length === 0 || (length >= 5 && length <= 1000);
});
const internalNoteValid = computed(() => internalNote.value.trim().length <= 1000);

function resetDecision() {
  decision.value = null;
  publicNote.value = '';
  internalNote.value = '';
  decisionError.value = '';
  deciding.value = false;
  pending = null;
}

function startDecision(kind: ReturnDecision) {
  resetDecision();
  notice.value = null;
  decision.value = kind;
}

async function reloadAfterConflict(technicianId: string, text: string) {
  resetDecision();
  notice.value = { kind: 'warning', text };
  await Promise.all([loadDetail(technicianId), loadList()]);
  void reloadCards();
}

async function submitDecision() {
  const request = openRequest.value;
  const kind = decision.value;
  const technicianId = detail.value?.technicianId;
  if (!request || !kind || !technicianId || deciding.value || !canDecide.value) return;
  if (!publicNoteValid.value || !internalNoteValid.value) {
    decisionError.value = needsPublicNote.value ? 'Ghi chú gửi kỹ thuật viên cần từ 5 đến 1000 ký tự.' : 'Ghi chú cần từ 5 đến 1000 ký tự.';
    return;
  }
  const fingerprint = JSON.stringify([request.id, request.version, kind, publicNote.value.trim(), internalNote.value.trim()]);
  if (pending?.fingerprint !== fingerprint) pending = { fingerprint, commandId: crypto.randomUUID() };
  deciding.value = true;
  decisionError.value = '';
  try {
    await technicianCooperationApi.decide(request.id, {
      decision: kind, publicNote: publicNote.value, internalNote: internalNote.value,
      expectedVersion: request.version, commandId: pending.commandId,
    });
    resetDecision();
    notice.value = { kind: 'success', text: kind === 'APPROVE' ? 'Đã duyệt cho kỹ thuật viên quay lại.'
      : kind === 'REJECT' ? 'Đã từ chối yêu cầu quay lại.' : 'Đã gửi yêu cầu bổ sung cho kỹ thuật viên.' };
    await Promise.all([loadDetail(technicianId), loadList()]);
    void reloadCards();
  } catch (reason) {
    deciding.value = false;
    const status = getHttpStatus(reason);
    const code = cooperationErrorCode(reason);
    if (code === 'COOPERATION_COMMAND_REUSED') {
      pending = null;
      decisionError.value = 'Lệnh này đã được gửi với nội dung khác. Kiểm tra ghi chú rồi gửi lại.';
    } else if (status === 409 || status === 404) {
      // Another manager answered first, or the exit ended: read again, never send again by itself.
      await reloadAfterConflict(technicianId, 'Yêu cầu vừa được cập nhật hoặc đã được xử lý. Đã tải lại, xem lại trước khi quyết định.');
    } else if (status === 403) {
      decisionError.value = 'Tài khoản của bạn không có quyền xét yêu cầu quay lại.';
    } else if (status === 400) {
      decisionError.value = 'Ghi chú chưa hợp lệ (5–1000 ký tự).';
    } else {
      decisionError.value = 'Chưa gửi được. Bấm gửi lại, hệ thống không ghi hai lần.';
    }
  }
}

// ── Lifecycle ─────────────────────────────────────────────────────────────
onMounted(() => {
  void loadList();
  if (canRead.value) openLinked();
});
watch(linkedTechnician, () => { if (canRead.value) openLinked(); });
watch(principal, () => { closeDrawer(); page.value = 1; void loadList(); });
watch([search, stateFilter, returnFilter], () => {
  if (page.value !== 1) page.value = 1;
  else void loadList();
});
watch(page, (next, previous) => { if (next !== previous) void loadList(); });
onBeforeUnmount(() => {
  ++listGeneration;
  ++detailGeneration;
  listController?.abort();
  detailController?.abort();
});

function resetFilters() {
  search.value = '';
  stateFilter.value = '';
  returnFilter.value = '';
}
const hasFilters = computed(() => !!search.value.trim() || !!stateFilter.value || !!returnFilter.value);
</script>

<template>
  <div class="space-y-5" data-testid="cooperation-tab">
    <p v-if="state === 'unavailable'" class="rounded-[var(--radius-md)] border border-ink-200 bg-ink-50 px-5 py-8 text-center text-sm text-ink-700" data-testid="cooperation-unavailable">
      Chưa khả dụng. Máy chủ hiện tại chưa hỗ trợ theo dõi kỹ thuật viên nghỉ và quay lại.
    </p>
    <p v-else-if="state === 'denied'" class="rounded-[var(--radius-md)] border border-warning-200 bg-warning-50 px-5 py-8 text-center text-sm text-warning-800" data-testid="cooperation-denied">
      Bạn không có quyền xem kỹ thuật viên nghỉ và quay lại.
    </p>
    <template v-else>
      <ConsoleCountCards v-if="cardsSupported" v-model="activeCard" :cards="cards" clear-to="all" group-label="Lọc theo tình trạng hợp tác" :loading="!cardCounts && (cardsLoading || state !== 'error')" @retry="reloadCards" />
      <div class="flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200/90 bg-white p-3 shadow-(--shadow-e1)">
        <ConsoleSearch v-model="search" :maxlength="100" :placeholder="auth.userRole === UserRole.ADMIN ? 'Tên, email hoặc số điện thoại' : 'Họ tên'" label="Tìm kỹ thuật viên" />
        <select v-model="stateFilter" :class="consoleField" aria-label="Trạng thái hợp tác" data-testid="cooperation-state-filter">
          <option value="">Tất cả lần dừng</option>
          <option value="EXITED">Đang dừng</option>
          <option value="RETURNED">Đã quay lại</option>
        </select>
        <select v-model="returnFilter" :class="consoleField" aria-label="Trạng thái yêu cầu" data-testid="cooperation-return-filter">
          <option value="">Tất cả yêu cầu</option>
          <option value="NONE">Chưa xin quay lại</option>
          <option value="REQUESTED">Xin quay lại</option>
          <option value="NEEDS_INFO">Cần bổ sung</option>
          <option value="APPROVED">Đã duyệt</option>
          <option value="REJECTED">Từ chối</option>
        </select>
        <button v-if="hasFilters" type="button" class="min-h-11 cursor-pointer text-sm font-medium text-brand-700 hover:underline" @click="resetFilters">Xoá lọc</button>
      </div>

      <ConsoleLoadError v-if="state === 'error'" :message="loadError" @retry="loadList" />
      <template v-else>
        <ConsoleTable
          :columns="columns"
          :rows="rows"
          :loading="loading"
          :row-test-id="(row: CooperationListRow) => `cooperation-row-${row.technicianId}`"
          empty-text="Chưa có kỹ thuật viên nào dừng hợp tác."
        >
          <template #cell-technician="{ row }">
            <button type="button"
              class="block max-w-full cursor-pointer truncate text-left font-semibold text-ink-900 hover:text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              @click="openDetail(row)">
              {{ row.fullName || 'Kỹ thuật viên' }}
            </button>
            <span class="block truncate font-num text-xs text-ink-500">{{ row.receiptNo }}</span>
          </template>
          <template #cell-exitedAt="{ row }">
            <span class="font-num text-ink-800">{{ vnDateString(row.confirmedAt) }}</span>
            <span v-if="row.endedAt" class="block text-xs text-ink-500">Quay lại {{ vnDateString(row.endedAt) }}</span>
          </template>
          <template #cell-request="{ row }">
            <span class="text-ink-800">{{ returnLabel(row.returnStatus) }}</span>
          </template>
          <template #cell-obligations="{ row }">
            <span class="text-ink-700">{{ obligationsText(row.obligationsAtConfirm, row.obligationsClearedAt) }}</span>
          </template>
          <template #cell-reserve="{ row }">
            <span class="text-ink-700">{{ rowReserveText(row) }}</span>
          </template>
        </ConsoleTable>
        <ConsolePagination v-model:page="page" :total-pages="totalPages" :total="total" :page-size="pageSize" :disabled="loading" />
      </template>
    </template>

    <Teleport to="body">
      <Transition name="fh-drawer">
        <div v-if="selected" class="fixed inset-0 z-50 flex justify-end bg-ink-950/45 backdrop-blur-[1px]" role="dialog" aria-modal="true"
          aria-labelledby="cooperation-title" data-testid="cooperation-drawer" @click.self="closeDrawer" @keydown.esc="closeDrawer">
          <section class="fh-drawer-panel flex h-full w-full max-w-2xl flex-col overflow-y-auto overscroll-contain border-l border-ink-200 bg-white shadow-(--shadow-e3)">
            <header class="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ink-200/80 bg-ink-25/95 px-6 py-4 backdrop-blur">
              <div class="min-w-0">
                <h2 id="cooperation-title" class="truncate text-lg font-semibold text-ink-900">{{ selected.fullName || 'Kỹ thuật viên' }}</h2>
                <p class="mt-0.5 text-xs text-ink-500">Nghỉ & quay lại · chỉ đọc{{ canDecide ? ', trừ quyết định yêu cầu quay lại' : '' }}</p>
              </div>
              <button type="button" class="cursor-pointer rounded-lg p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-900" aria-label="Đóng" @click="closeDrawer">
                <X :size="18" aria-hidden="true" />
              </button>
            </header>

            <div class="space-y-5 px-6 py-5 text-sm">
              <p v-if="notice" role="status" class="rounded-lg border px-3 py-2"
                :class="notice.kind === 'success' ? 'border-success-200 bg-success-50 text-success-800' : 'border-warning-200 bg-warning-50 text-warning-800'"
                data-testid="cooperation-notice">{{ notice.text }}</p>
              <p v-if="detailLoading && !detail" role="status" class="text-ink-600">Đang tải…</p>
              <div v-else-if="detailError" role="alert" class="space-y-2 text-danger-700">
                <p>{{ detailError }}</p>
                <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline" @click="loadDetail(selected.technicianId)">Thử lại</button>
              </div>

              <template v-else-if="detail">
                <section class="space-y-1">
                  <h3 class="font-semibold text-ink-900">Hiện tại</h3>
                  <p data-testid="cooperation-state">{{ detail.state === 'EXITED' ? 'Đang dừng hợp tác' : detail.state === 'ACTIVE' ? 'Đang hợp tác' : 'Đang đồng bộ' }}</p>
                  <p class="text-ink-700">Nghĩa vụ đang mở: {{ obligationsText(detail.currentObligations, null) }}</p>
                </section>

                <section class="space-y-2" data-testid="cooperation-holds">
                  <h3 class="font-semibold text-ink-900">Khoản bảo đảm</h3>
                  <p v-if="!detail.securityHolds?.length" class="text-ink-600" data-testid="cooperation-holds-empty">{{ NO_DATA }}</p>
                  <article v-for="hold in detail.securityHolds ?? []" :key="hold.id" class="space-y-1 rounded-xl border border-ink-200 p-4" data-testid="cooperation-hold">
                    <p class="flex flex-wrap items-center justify-between gap-2">
                      <span class="font-num font-semibold text-ink-900">{{ hold.amountVnd.toLocaleString('vi-VN') }}đ</span>
                      <span class="flex flex-wrap gap-1.5 text-xs font-medium">
                        <span class="rounded-full px-2 py-0.5" :class="hold.state === 'HELD' ? 'bg-warning-50 text-warning-800' : 'bg-success-50 text-success-800'">{{ HOLD_STATE_LABELS[hold.state] ?? NO_DATA }}</span>
                        <span v-if="hold.ledger === 'SANDBOX'" class="rounded-full bg-ink-100 px-2 py-0.5 text-ink-700" data-testid="cooperation-hold-fake">Tiền giả</span>
                      </span>
                    </p>
                    <p v-if="hold.ledger === 'LIVE' && hold.state === 'HELD'" class="text-xs text-ink-600" data-testid="cooperation-hold-live-note">Kỹ thuật viên chưa rút được khoản này. Tự trả lại khi xong hết đơn và bảo hành cũ.</p>
                    <dl class="grid gap-1 text-xs text-ink-700 sm:grid-cols-2">
                      <div><dt class="inline text-ink-500">Loại sổ: </dt><dd class="inline" data-testid="cooperation-hold-ledger">{{ holdLedgerLabel(hold) }}</dd></div>
                      <div><dt class="inline text-ink-500">{{ hold.state === 'RELEASED' ? 'Kết quả: ' : 'Còn giữ vì: ' }}</dt><dd class="inline" data-testid="cooperation-hold-pending">{{ holdPendingText(hold) }}</dd></div>
                      <div><dt class="inline text-ink-500">Giữ từ: </dt><dd class="inline" data-testid="cooperation-hold-since">{{ hold.heldAt ? vnDateTimeString(hold.heldAt) : NO_DATA }}</dd></div>
                      <div><dt class="inline text-ink-500">Kiểm tra gần nhất: </dt><dd class="inline" data-testid="cooperation-hold-checked">{{ hold.lastCheckedAt ? vnDateTimeString(hold.lastCheckedAt) : NO_DATA }}</dd></div>
                      <div><dt class="inline text-ink-500">Xem xét: </dt><dd class="inline" data-testid="cooperation-hold-review">{{ holdReviewText(hold) }}</dd></div>
                      <div class="sm:col-span-2"><dt class="inline text-ink-500">Các lần dừng dùng chung: </dt><dd class="inline" data-testid="cooperation-hold-episodes">{{ holdEpisodesText(hold, detail) }}</dd></div>
                    </dl>
                  </article>
                </section>

                <section v-if="openRequest" class="space-y-3 rounded-xl border border-brand-100 bg-brand-50/60 p-4" data-testid="cooperation-open-request">
                  <h3 class="font-semibold text-ink-900">Yêu cầu quay lại · {{ returnLabel(openRequest.status) }}</h3>
                  <p class="whitespace-pre-line text-ink-800"><span class="font-medium">Kỹ thuật viên viết:</span> {{ openRequest.reason || '—' }}</p>
                  <div v-if="canDecide" class="flex flex-wrap gap-2">
                    <FhButton v-if="openRequest.status !== 'NEEDS_INFO'" size="sm" variant="secondary" data-testid="cooperation-decide-NEEDS_INFO" @click="startDecision('NEEDS_INFO')">{{ DECISION_COPY.NEEDS_INFO.button }}</FhButton>
                    <FhButton size="sm" variant="secondary" data-testid="cooperation-decide-REJECT" @click="startDecision('REJECT')">{{ DECISION_COPY.REJECT.button }}</FhButton>
                    <FhButton size="sm" data-testid="cooperation-decide-APPROVE" @click="startDecision('APPROVE')">{{ DECISION_COPY.APPROVE.button }}</FhButton>
                  </div>
                  <p v-else class="text-xs text-ink-600" data-testid="cooperation-read-only">Chỉ xem. Quản lý dịch vụ có quyền xét sẽ quyết định yêu cầu này.</p>
                </section>

                <section class="space-y-3">
                  <h3 class="font-semibold text-ink-900">Các lần dừng</h3>
                  <article v-for="episode in detail.episodes" :key="episode.episodeId" class="space-y-2 rounded-xl border border-ink-200 p-4" data-testid="cooperation-episode">
                    <p class="flex flex-wrap items-center justify-between gap-2">
                      <span class="font-num font-semibold text-ink-900">{{ episode.receiptNo }}</span>
                      <span class="text-xs text-ink-500">Dừng {{ vnDateTimeString(episode.confirmedAt) }}<template v-if="episode.endedAt"> · quay lại {{ vnDateTimeString(episode.endedAt) }}</template></span>
                    </p>
                    <p class="text-ink-800"><span class="font-medium">Lý do kỹ thuật viên chọn:</span> {{ reasonLabel(episode.reasonCode) }}<template v-if="episode.reasonText"> · {{ episode.reasonText }}</template></p>
                    <dl class="grid gap-1 text-xs text-ink-700 sm:grid-cols-2">
                      <div><dt class="inline text-ink-500">Nghĩa vụ lúc dừng: </dt><dd class="inline">{{ obligationsText(episode.obligationsAtConfirm, null) }}</dd></div>
                      <div><dt class="inline text-ink-500">Nghĩa vụ cũ: </dt><dd class="inline">{{ episode.obligationsClearedAt ? `Đã xong ${vnDateString(episode.obligationsClearedAt)}` : 'Chưa xong' }}</dd></div>
                      <div><dt class="inline text-ink-500">Khoản bảo đảm: </dt><dd class="inline" data-testid="cooperation-reserve">{{ episodeReserveText(episode.reserve, detail) }}</dd></div>
                      <div><dt class="inline text-ink-500">Điều khoản: </dt><dd class="inline font-num">{{ episode.policyVersion || '—' }}</dd></div>
                    </dl>
                    <ul v-if="episode.returnRequests.length" class="space-y-2 border-t border-ink-100 pt-2">
                      <li v-for="request in episode.returnRequests" :key="request.id" class="space-y-1" data-testid="cooperation-return-request">
                        <p class="text-xs text-ink-500">{{ returnLabel(request.status) }} · gửi {{ vnDateTimeString(request.createdAt) }}<template v-if="request.decidedAt"> · xét {{ vnDateTimeString(request.decidedAt) }}</template></p>
                        <p class="whitespace-pre-line text-ink-800"><span class="font-medium">Kỹ thuật viên viết:</span> {{ request.reason || '—' }}</p>
                        <p v-if="request.publicNote" class="whitespace-pre-line text-ink-800" data-testid="cooperation-public-note"><span class="font-medium">Ghi chú công khai (kỹ thuật viên đọc được):</span> {{ request.publicNote }}</p>
                        <p v-if="request.internalNote" class="whitespace-pre-line rounded-lg bg-ink-50 px-2 py-1 text-ink-700" data-testid="cooperation-internal-note"><span class="font-medium">Ghi chú nội bộ:</span> {{ request.internalNote }}</p>
                      </li>
                    </ul>
                  </article>
                  <p v-if="!detail.episodes.length" class="text-ink-600">Chưa có lần dừng nào.</p>
                </section>
              </template>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>

    <FhConfirmDialog
      :open="!!decision"
      :title="decision ? DECISION_COPY[decision].title : ''"
      :consequence="decision ? DECISION_COPY[decision].consequence : ''"
      :confirm-text="decision ? DECISION_COPY[decision].confirm : ''"
      :danger="decision === 'REJECT'"
      :loading="deciding"
      :confirm-disabled="!publicNoteValid || !internalNoteValid"
      @confirm="submitDecision"
      @cancel="resetDecision"
    >
      <div class="space-y-3">
        <label :class="consoleLabel">Ghi chú công khai (kỹ thuật viên đọc được){{ needsPublicNote ? ' *' : ', không bắt buộc' }}
          <textarea v-model="publicNote" :class="consoleTextarea" rows="3" maxlength="1000" :disabled="deciding" data-testid="cooperation-public-note-input" />
        </label>
        <label :class="consoleLabel">Ghi chú nội bộ (chỉ nhân viên FixHome), không bắt buộc
          <textarea v-model="internalNote" :class="consoleTextarea" rows="2" maxlength="1000" :disabled="deciding" data-testid="cooperation-internal-note-input" />
        </label>
        <p v-if="decisionError" role="alert" class="text-xs text-danger-700" data-testid="cooperation-decision-error">{{ decisionError }}</p>
      </div>
    </FhConfirmDialog>
  </div>
</template>
