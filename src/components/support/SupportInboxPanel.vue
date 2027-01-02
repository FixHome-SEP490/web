<script setup lang="ts">
// V4 "Hội thoại": the Service Manager's support inbox (GET /support/cases/inbox). One row per (case, channel)
// that has messages, plus every new case nobody has written on (FH-02); the thread opens next to the list and "Chi tiết" opens one panel. Reading the list never
// marks anything read and never claims; the thread uses the existing support chat (send, retry, read marks).
// Narrow screens go list → thread → details, one at a time; the address keeps filters, page and the open row.
// V4b: one next step from the case's own workbench, reads and the claim command keep separate tokens, a 409 is
// read again before anything can be pressed, and the open case is read again on events, focus and reconnect.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ChevronLeft, FileText, Info, RotateCcw, Search, SlidersHorizontal, User, X } from 'lucide-vue-next';
import { FhButton } from '..';
import ConsolePagination from '../console/ConsolePagination.vue';
import ConsoleLoadError from '../console/ConsoleLoadError.vue';
import ConsoleStatCard from '../console/ConsoleStatCard.vue';
import { consoleSearchField } from '../console/console-ui';
import SupportCaseContactPanel from './SupportCaseContactPanel.vue';
import SupportCaseCode from './SupportCaseCode.vue';
import SupportCaseBrief from './SupportCaseBrief.vue';
import DraftAssistAction from '../console/DraftAssistAction.vue';
import AssistedDraftDrawer from '../console/AssistedDraftDrawer.vue';
import { draftAssistAccess } from '../../utils/assisted-draft-access';
import CustomerProfileDrawer from '../console/CustomerProfileDrawer.vue';
import TechnicianProfileDrawer from '../console/TechnicianProfileDrawer.vue';
import {
  smConsoleApi,
  SmConsoleContractError,
  SUPPORT_INBOX_ASSIGNEES,
  SUPPORT_INBOX_SEARCH_MAX,
  type SupportInboxAssignee,
  type SupportInboxChannel,
  type SupportInboxRow,
} from '../../api/sm-console.api';
import {
  supportCasesApi,
  SupportCaseContractError,
  type SupportCaseDetail,
  type SupportCaseType,
  type SupportWorkbench,
} from '../../api/support-cases.api';
import { getHttpStatus } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import { useQueryChoice, useQueryPage, useQueryState } from '../../composables/useQueryState';
import { useSupportCaseRefresh } from '../../composables/useSupportCaseRefresh';
import { useWorkSummary } from '../../composables/useWorkSummary';
import { orderStatusLabel } from '../console/console-labels';
import {
  encodeSupportQueueQuery,
  formatSupportDate,
  isCashCase,
  supportCaseTitle,
  supportCaseStatusLabels,
  supportCaseTypeLabels,
  supportExecutionLabel,
  supportOwnerLabel,
  supportWaitingLabel,
} from '../../pages/console/support-cases.utils';
import { formatDateTimeVN } from '../../utils/formatters';
import { GENERAL_CATEGORY_LABELS } from '../../utils/my-support-case';

const PAGE_SIZE = 20;
const POLL_MS = 30_000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const ROLE_LABELS: Record<SupportInboxChannel, string> = { customer: 'Khách hàng', technician: 'Kỹ thuật viên' };
/** FH-11: the two inboxes a manager answers, named by who is writing to FixHome. */
const SIDE_LABELS: Record<SupportInboxChannel, string> = { customer: 'Khách → FixHome', technician: 'Thợ → FixHome' };
const SIDE_SPOKEN: Record<SupportInboxChannel, string> = { customer: 'Khách nhắn FixHome', technician: 'Thợ nhắn FixHome' };
const ASSIGNEE_LABELS: Record<SupportInboxAssignee, string> = { ALL: 'Mọi người phụ trách', MINE: 'Tôi phụ trách', UNASSIGNED: 'Chưa có người nhận' };
const CONFLICT_TEXT = 'Hồ sơ vừa thay đổi. Kiểm tra trạng thái mới trước khi thao tác lại.';
const CONFLICT_RELOADING = 'Hồ sơ vừa thay đổi. Đang tải lại…';
const LOST_TEXT = 'Không mở được hồ sơ này.';
/** List ~300 px + thread ≥360 px + details 352 px + two gaps: below this the details panel becomes a sheet. */
const DOCK_MIN_WIDTH = 1040;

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
const side = useQueryChoice<SupportInboxChannel | ''>('iside', ['', 'customer', 'technician'], '');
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
const viewKey = () => [principal.value, committedSearch.value, unreadOnly.value, assignee.value, side.value, page.value].join('|');
const hasFilters = computed(() => !!committedSearch.value || unreadOnly.value || assignee.value !== 'ALL' || !!side.value);
/** F07: rows on screen belong to another filter or page while the new read runs: they stay visible but cannot be opened. */
const viewNow = computed(viewKey);
const rowsOutdated = ref(false);
watch(viewNow, (key) => { rowsOutdated.value = rows.value.length > 0 && key !== rowsKey; });
const filtersOpen = ref(assignee.value !== 'ALL');

async function loadList(options: { background?: boolean; counts?: boolean } = {}) {
  if (!canRead.value) return;
  // A card that could not be read is tried again with the next list read (a retry or another filter).
  if (options.background || options.counts || mineCount.value === 'failed' || unassignedCount.value === 'failed') void loadCounts();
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
      channel: side.value || undefined,
      q: committedSearch.value || undefined,
    }, { signal: controller.signal });
    if (run !== listRun) return;
    rows.value = result.data;
    total.value = result.meta.total;
    totalPages.value = result.meta.totalPages;
    rowsKey = key;
    rowsOutdated.value = key !== viewKey();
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
    rowsOutdated.value = false;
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
let countsQueued = true;
function requestReload() {
  if (reloadQueued) return;
  reloadQueued = true;
  void nextTick(() => {
    reloadQueued = false;
    // The cards are read with the first list and after an account switch; a filter change does not re-read them.
    const counts = countsQueued;
    countsQueued = false;
    void loadList({ counts });
  });
}
watch(() => [committedSearch.value, unreadOnly.value, assignee.value, side.value, page.value].join('|'), requestReload);

function applySearch() {
  committedSearch.value = searchInput.value.trim().slice(0, SUPPORT_INBOX_SEARCH_MAX);
  page.value = 1;
  requestReload();
}
function setUnread(value: boolean) {
  unreadOnly.value = value;
  page.value = 1;
}
/** Pressing the pressed side again shows both sides. */
function setSide(value: SupportInboxChannel) {
  side.value = side.value === value ? '' : value;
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
  side.value = '';
  page.value = 1;
  requestReload();
}

// ---- L09: three cards above the list. "Chưa đọc" is the console's work summary (no extra read); "Của tôi" and
// "Chưa nhận" are the inbox total for that assignee (limit 1). null = not read yet; 'failed' = could not be read
// (never shown as 0). They do not follow the search or the filters, and are read with the list's refreshes.
type QuickKey = 'unread' | 'mine' | 'unassigned';
type QuickCount = number | 'failed' | null;
const work = useWorkSummary();
const mineCount = ref<QuickCount>(null);
const unassignedCount = ref<QuickCount>(null);
let countsRun = 0;

async function loadCounts() {
  if (!canRead.value) return;
  const run = ++countsRun;
  const read = (who: SupportInboxAssignee, previous: QuickCount): Promise<QuickCount> =>
    smConsoleApi.inbox({ page: 1, limit: 1, assignee: who }).then(
      (result) => result.meta.total,
      (failure: unknown) => {
        const status = getHttpStatus(failure);
        // A background failure keeps the last number read; lost access or no number yet says "Chưa tải được".
        return status !== 401 && status !== 403 && typeof previous === 'number' ? previous : 'failed';
      },
    );
  const [mine, unassigned] = await Promise.all([read('MINE', mineCount.value), read('UNASSIGNED', unassignedCount.value)]);
  if (run !== countsRun) return;
  mineCount.value = mine;
  unassignedCount.value = unassigned;
}

const unreadCount = computed<QuickCount | 'hidden'>(() => {
  const value = work.counter('unreadThreads');
  if (!value) return null;
  if (value.state === 'hidden') return 'hidden';
  return value.state === 'ok' ? value.count : 'failed';
});
const quickCards = computed(() => {
  const cards: { key: QuickKey; label: string; count: QuickCount }[] = [];
  if (unreadCount.value !== 'hidden') cards.push({ key: 'unread', label: 'Chưa đọc', count: unreadCount.value });
  cards.push({ key: 'mine', label: 'Của tôi', count: mineCount.value }, { key: 'unassigned', label: 'Chưa nhận', count: unassignedCount.value });
  return cards;
});
const QUICK_FILTERS: Record<QuickKey, { unread: boolean; assignee: SupportInboxAssignee }> = {
  unread: { unread: true, assignee: 'ALL' },
  mine: { unread: false, assignee: 'MINE' },
  unassigned: { unread: false, assignee: 'UNASSIGNED' },
};
/** A card is pressed when the list shows exactly its filter (no search, no other filter). */
function quickActive(key: QuickKey): boolean {
  const filter = QUICK_FILTERS[key];
  return !committedSearch.value && !side.value && unreadOnly.value === filter.unread && assignee.value === filter.assignee;
}
/** Opens the card's filter from page 1; pressing the pressed card again goes back to every conversation. */
function applyQuick(key: QuickKey) {
  if (quickActive(key)) {
    resetFilters();
    return;
  }
  const filter = QUICK_FILTERS[key];
  searchInput.value = '';
  committedSearch.value = '';
  unreadOnly.value = filter.unread;
  assignee.value = filter.assignee;
  side.value = '';
  page.value = 1;
  if (filter.assignee !== 'ALL') filtersOpen.value = true;
}

// ---- selection, case and its workbench
const rememberedRow = ref<SupportInboxRow | null>(null);
const selectedRow = computed<SupportInboxRow | null>(() => {
  if (!selectedKey.value) return null;
  const inPage = rows.value.find((row) => row.caseId === selectedCaseId.value && row.channel === selectedChannel.value);
  if (inPage) return inPage;
  const kept = rememberedRow.value;
  return kept && kept.caseId === selectedCaseId.value && kept.channel === selectedChannel.value ? kept : null;
});
const detail = ref<SupportCaseDetail | null>(null);
const hasConclusion = (value: SupportCaseDetail) =>
  !!value.resolutionCode || (!!value.resolutionExecutionKind && value.resolutionExecutionKind !== 'NOT_RECORDED');
const workbench = ref<SupportWorkbench | null>(null);
/** Why there is no next step: still reading, a failed read, or advice that did not match the case twice. */
const workbenchState = ref<'idle' | 'loading' | 'ready' | 'failed' | 'mismatch'>('idle');
const detailError = ref('');
const detailLoading = ref(false);
/** A background read failed on the network: the last read stays visible, marked, and nothing can be pressed. */
const detailStale = ref(false);
/** Reads of the open case still on the way; the claim waits for them. */
const readsInFlight = ref(0);
const detailOpen = ref(false);
/** FH-05: the profile open over the conversation, by the exact id of the case. */
const person = ref<{ kind: SupportInboxChannel; id: string } | null>(null);
const notice = ref('');
const conflict = ref('');
/** The claim command, separate from reads: sending → reconciling (authoritative GET) → idle, or reload_failed. */
const claimPhase = ref<'idle' | 'sending' | 'reconciling' | 'reload_failed'>('idle');
let detailRun = 0;
let claimToken = 0;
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

function dropCase(message: string) {
  detail.value = null;
  workbench.value = null;
  workbenchState.value = 'idle';
  detailStale.value = false;
  detailError.value = message;
}

const canReadWorkbench = computed(() => canRead.value);

/**
 * Reads the case's workbench for this exact detail. Advice that does not match the case (id, version, owner) is
 * read again once with a fresh case; a second mismatch waits for "Tải lại".
 */
async function loadWorkbench(row: SupportCaseDetail, run: number, reconcile: boolean): Promise<void> {
  if (!canReadWorkbench.value || row.workflowVersion == null) {
    workbench.value = null;
    workbenchState.value = row.workflowVersion == null ? 'mismatch' : 'failed';
    return;
  }
  if (!workbench.value || workbench.value.caseId !== row.id) workbenchState.value = 'loading';
  try {
    const next = await supportCasesApi.getWorkbench(row);
    if (run !== detailRun) return;
    workbench.value = next;
    workbenchState.value = 'ready';
  } catch (failure) {
    if (run !== detailRun) return;
    workbench.value = null;
    const status = getHttpStatus(failure);
    if (status === 403 || status === 404) {
      dropCase(LOST_TEXT);
      return;
    }
    if (failure instanceof SupportCaseContractError && reconcile) {
      const fresh = await supportCasesApi.getCase(row.id).catch((reason: unknown) => reason);
      if (run !== detailRun) return;
      if (fresh && typeof fresh === 'object' && 'id' in fresh && (fresh as SupportCaseDetail).id === row.id) {
        detail.value = fresh as SupportCaseDetail;
        await loadWorkbench(fresh as SupportCaseDetail, run, false);
        return;
      }
      const freshStatus = getHttpStatus(fresh);
      if (freshStatus === 403 || freshStatus === 404) {
        dropCase(LOST_TEXT);
        return;
      }
    }
    workbenchState.value = failure instanceof SupportCaseContractError ? 'mismatch' : 'failed';
  }
}

/**
 * Reads the open case (and its workbench). `quiet` keeps what is shown while the same case is read again.
 * Returns 'ok', 'stale' (a newer read or another case took over) or 'failed'.
 */
async function loadCase(caseId: string, quiet = false): Promise<'ok' | 'stale' | 'failed'> {
  const run = ++detailRun;
  readsInFlight.value += 1;
  if (!quiet || detail.value?.id !== caseId) {
    detail.value = null;
    workbench.value = null;
    workbenchState.value = 'idle';
    detailLoading.value = true;
  }
  detailError.value = '';
  try {
    const next = await supportCasesApi.getCase(caseId);
    if (run !== detailRun) return 'stale';
    if (next.id !== caseId) throw new SupportCaseContractError('Case id mismatch.');
    detail.value = next;
    detailStale.value = false;
    await loadWorkbench(next, run, true);
    if (run !== detailRun) return 'stale';
    return detail.value ? 'ok' : 'failed';
  } catch (failure) {
    if (run !== detailRun) return 'stale';
    const status = getHttpStatus(failure);
    if (status === 403 || status === 404 || status === 401) {
      // Lost access: nothing from this case stays on screen.
      dropCase(LOST_TEXT);
    } else if (quiet && detail.value?.id === caseId) {
      detailStale.value = true;
    } else {
      dropCase('Chưa tải được hồ sơ.');
    }
    return 'failed';
  } finally {
    readsInFlight.value -= 1;
    if (run === detailRun) detailLoading.value = false;
  }
}

function resetCaseState() {
  ++detailRun;
  ++claimToken;
  claimPhase.value = 'idle';
  notice.value = '';
  conflict.value = '';
  detailStale.value = false;
}

watch(selectedCaseId, (caseId, previous) => {
  if (caseId === previous) return;
  resetCaseState();
  if (refreshAfterOpen) clearTimeout(refreshAfterOpen);
  if (!caseId) {
    detail.value = null;
    workbench.value = null;
    workbenchState.value = 'idle';
    detailError.value = '';
    return;
  }
  void loadCase(caseId);
  // The thread marks what was read when it shows it; read the unread counts again a moment later.
  refreshAfterOpen = setTimeout(() => { refreshAfterOpen = null; void loadList({ background: true }); }, 2_500);
}, { immediate: true });

watch(principal, () => {
  // Another account must never see the rows, the open thread, the details or a late answer read for the previous one.
  ++listRun;
  ++countsRun;
  mineCount.value = null;
  unassignedCount.value = null;
  countsQueued = true;
  resetCaseState();
  rows.value = [];
  total.value = 0;
  rowsKey = '';
  detail.value = null;
  workbench.value = null;
  workbenchState.value = 'idle';
  detailOpen.value = false;
  person.value = null;
  selectedCaseId.value = '';
  selectedChannel.value = '';
  requestReload();
}, { flush: 'sync' });
requestReload();

// Focus, reconnect, support events and a light read every 30 s while visible: the list, and the open case with
// its workbench. Nothing is re-read while the claim is on its way; the chat is not remounted.
useSupportCaseRefresh({
  scope: principal,
  enabled: computed(() => canRead.value && loaded.value && !loading.value),
  accepts: () => true,
  refresh: (ids) => {
    const caseId = selectedCaseId.value;
    const readCase = !!caseId && (!ids || ids.has(caseId)) && claimPhase.value === 'idle' && !!detail.value && !detailLoading.value;
    return Promise.all([loadList({ background: true }), readCase ? loadCase(caseId, true) : null]);
  },
  pollMs: POLL_MS,
});

onBeforeUnmount(() => {
  ++listRun;
  ++countsRun;
  ++detailRun;
  ++claimToken;
  listController?.abort();
  if (refreshAfterOpen) clearTimeout(refreshAfterOpen);
});

const isClosed = computed(() => detail.value?.status === 'resolved' || detail.value?.status === 'rejected');
const myId = computed(() => auth.user?.id ?? null);
const ownedByOther = computed(() => !!detail.value?.assignedManagerId && detail.value.assignedManagerId !== myId.value);
const activeOwner = computed(() => detail.value?.status === 'in_review' && !!myId.value
  && detail.value.assignedManagerId === myId.value && auth.hasPermission('support:resolve'));
/** Nothing can be pressed until the case and its advice are fresh and no read or command is on its way. */
const writeReady = computed(() => workbenchState.value === 'ready' && !detailStale.value
  && claimPhase.value === 'idle' && readsInFlight.value === 0);
const canClaim = computed(() => {
  const current = detail.value;
  return !!current && current.status === 'open' && !current.assignedManagerId
    && workbench.value?.nextAction === 'CLAIM'
    && auth.hasPermission('support:resolve')
    && typeof current.workflowVersion === 'number' && Number.isSafeInteger(current.workflowVersion) && current.workflowVersion >= 0;
});
const caseVersion = computed(() => (detail.value
  ? `${detail.value.status}:${detail.value.assignedManagerId ?? ''}:${detail.value.updatedAt}`
  : 'pending'));

/** "Soạn đơn hộ khách" next to the customer's composer: the form opens over the conversation. */
const draftAccess = computed(() => draftAssistAccess(detail.value, {
  userId: myId.value, role: auth.userRole, can: (permission) => auth.hasPermission(permission),
}));
const contactPanel = ref<{ reloadThread?: () => void } | null>(null);
const draftOpen = ref(false);
/** The form stays mounted for the case it was opened on, so closing the drawer never loses what was typed. */
const draftCaseId = ref('');
function openDraft() {
  if (!draftAccess.value.ready || !detail.value) return;
  draftCaseId.value = detail.value.id;
  // One tick later: the drawer takes the focus when it goes from closed to open.
  void nextTick(() => { draftOpen.value = true; });
}
watch(() => detail.value?.id, (id) => {
  if (id === draftCaseId.value) return;
  draftOpen.value = false;
  draftCaseId.value = '';
});

type NextStep =
  | { kind: 'claim' }
  | { kind: 'contact'; channel: SupportInboxChannel; label: string }
  | { kind: 'link'; label: string; hash: string | null }
  | { kind: 'status'; text: string };

/** One next step, from the server's advice for this case. No advice → no button. */
const nextStep = computed<NextStep | null>(() => {
  const current = detail.value;
  const advice = workbench.value;
  if (!current || !advice || workbenchState.value !== 'ready') return null;
  if (isClosed.value || advice.nextAction === 'CLOSED') return { kind: 'status', text: 'Đã đóng' };
  switch (advice.nextAction) {
    case 'ADMIN_REVIEW': return { kind: 'status', text: 'Đang chờ quản trị viên' };
    case 'WAIT_CUSTOMER_DECISION': return { kind: 'status', text: 'Đang chờ khách quyết định' };
    case 'TRACK_REBOOK': return { kind: 'status', text: 'Đang chờ khách chọn lịch hoặc kỹ thuật viên nhận' };
    case 'READ_ONLY': return { kind: 'status', text: 'Chỉ xem' };
    default: break;
  }
  if (advice.nextAction === 'CLAIM') return canClaim.value ? { kind: 'claim' } : { kind: 'status', text: 'Chờ người nhận' };
  if (ownedByOther.value) return { kind: 'status', text: 'Quản lý khác đang phụ trách' };
  if (!activeOwner.value) return { kind: 'status', text: 'Chỉ xem' };
  switch (advice.nextAction) {
    case 'REVIEW':
      // The resolve form stays locked until the quotation (or the guarantee) is concluded.
      if (current.quoteDispute?.allowedDecisions.length) return { kind: 'link', label: 'Kết luận báo giá', hash: 'case-quote-dispute' };
      if (current.guaranteeReview?.allowedDecisions.length) return { kind: 'link', label: 'Kết luận khoản đảm bảo', hash: 'case-quote-dispute' };
      return { kind: 'link', label: 'Ghi nhận kết quả', hash: 'case-resolve' };
    case 'CONTACT_CUSTOMER':
      return current.caseType === 'technician_delay' ? { kind: 'status', text: 'Đang xử lý' }
        : { kind: 'contact', channel: 'customer', label: 'Nhắn khách hàng' };
    // It moves focus to the chat: the label says "Nhắn", never "Gọi lại" (that word is kept for logged callbacks).
    case 'CONTACT_AFTER_DECLINE': return { kind: 'contact', channel: 'customer', label: 'Nhắn khách' };
    case 'CHECK_REPLACEMENT':
      return advice.canProposeRebook
        ? { kind: 'link', label: 'Đề xuất đặt lại cho khách', hash: 'case-rebook' }
        : { kind: 'link', label: 'Xem phương án dừng sửa / đổi thợ', hash: 'case-replacement' };
    case 'ESCALATE':
      return advice.canEscalate ? { kind: 'link', label: 'Chuyển quản trị viên', hash: 'case-escalate' } : { kind: 'status', text: 'Đang xử lý' };
    case 'FOLLOW_UP_REBOOK':
    case 'CONFIRM_AND_CLOSE':
      return advice.canCloseRebook ? { kind: 'link', label: 'Xác nhận và đóng hồ sơ', hash: 'case-rebook' }
        : { kind: 'status', text: 'Đang chờ khách chọn lịch hoặc kỹ thuật viên nhận' };
    case 'ADMIN_RESPONDED':
      // V5: "chốt" only when the server says this SM may close after the admin's answer.
      if (advice.canCloseAfterAdmin) return { kind: 'link', label: 'Chốt và báo kết quả', hash: 'case-resolve' };
      return advice.canCloseRebook ? { kind: 'link', label: 'Xác nhận và đóng hồ sơ', hash: 'case-rebook' }
        : { kind: 'link', label: 'Xem kết quả', hash: null };
    default: return { kind: 'status', text: 'Chỉ xem' };
  }
});

function inboxQueueCarry(): string | undefined {
  return encodeSupportQueueQuery({
    tab: 'inbox',
    iq: committedSearch.value,
    iunread: unreadOnly.value ? '1' : undefined,
    iassignee: assignee.value,
    iside: side.value,
    ipage: String(page.value),
    icase: selectedCaseId.value,
    ichannel: selectedChannel.value,
  });
}
/**
 * F07: a cash case has a read-only reconciliation page; a next step that opens a form (a hash) or the full case
 * goes to the case page, where the forms are.
 */
function caseTarget(hash: string | null = null, view: 'auto' | 'case' = 'auto') {
  const current = detail.value;
  if (!current) return null;
  const path = view === 'auto' && !hash && isCashCase(current.caseType)
    ? `/console/support/cash/${encodeURIComponent(current.id)}`
    : `/console/support/${encodeURIComponent(current.id)}`;
  const queue = inboxQueueCarry();
  return { path, ...(queue ? { query: { queue } } : {}), ...(hash ? { hash: `#${hash}` } : {}) };
}
const caseLink = computed(() => caseTarget());
const fullCaseLink = computed(() => caseTarget(null, 'case'));
const isCashOpen = computed(() => !!detail.value && isCashCase(detail.value.caseType));

async function claim() {
  const current = detail.value;
  // Locked synchronously before the first await: a double click sends one command.
  if (!canClaim.value || !writeReady.value || !current) return;
  const caseId = current.id;
  const scope = principal.value;
  const token = ++claimToken;
  const stillMine = () => token === claimToken && scope === principal.value && selectedCaseId.value === caseId;
  claimPhase.value = 'sending';
  notice.value = '';
  conflict.value = '';
  try {
    const next = await supportCasesApi.startReview(caseId, current.workflowVersion);
    if (!stillMine()) return;
    claimPhase.value = 'reconciling';
    if (next.id === caseId) detail.value = next;
    notice.value = 'Bạn đã nhận phụ trách hồ sơ này.';
    void loadList({ background: true });
    await reconcile(caseId, token, scope);
  } catch (failure) {
    if (!stillMine()) return;
    const status = getHttpStatus(failure);
    if (status === 403 || status === 404) {
      claimPhase.value = 'idle';
      dropCase(LOST_TEXT);
      return;
    }
    // 409: someone else took it or it changed. Anything else: the result is unknown. Either way read the case
    // again before anything can be pressed; never send the claim again by itself.
    conflict.value = status === 409 ? CONFLICT_RELOADING : 'Chưa rõ đã nhận được chưa. Đang kiểm tra lại…';
    claimPhase.value = 'reconciling';
    void loadList({ background: true });
    const result = await reconcile(caseId, token, scope);
    if (!stillMine() || result === 'failed') return;
    if (status === 409) conflict.value = CONFLICT_TEXT;
    else if (detail.value?.assignedManagerId === myId.value) {
      conflict.value = '';
      notice.value = 'Bạn đã nhận phụ trách hồ sơ này.';
    } else conflict.value = 'Chưa nhận được hồ sơ. Kiểm tra trạng thái rồi thử lại.';
  }
}

/** The authoritative read after a claim. A failed read keeps the command locked behind "Thử tải lại". */
async function reconcile(caseId: string, token: number, scope: string): Promise<'ok' | 'stale' | 'failed'> {
  const result = await loadCase(caseId, true);
  if (token !== claimToken || scope !== principal.value) return 'stale';
  if (result === 'failed' && detail.value) {
    claimPhase.value = 'reload_failed';
    conflict.value = 'Chưa tải lại được hồ sơ.';
    return 'failed';
  }
  claimPhase.value = 'idle';
  return result;
}

async function retryReload() {
  const caseId = selectedCaseId.value;
  if (!caseId) return;
  const token = ++claimToken;
  const scope = principal.value;
  claimPhase.value = 'reconciling';
  conflict.value = CONFLICT_RELOADING;
  const result = await reconcile(caseId, token, scope);
  if (result === 'ok' && token === claimToken) conflict.value = CONFLICT_TEXT;
}

function reloadCase() {
  const caseId = selectedCaseId.value;
  if (caseId && claimPhase.value === 'idle') void loadCase(caseId, true);
}

// ---- contact next step: focus the composer of the right channel, switching row when needed
const composerFocus = ref(0);
let pendingComposerKey = '';
watch(selectedKey, (key) => {
  detailOpen.value = false;
  person.value = null;
  // A row opened by hand never takes focus into the composer; only the "Nhắn khách hàng" step does.
  composerFocus.value = key && key === pendingComposerKey ? composerFocus.value + 1 : 0;
  pendingComposerKey = '';
});
function goToComposer(channel: SupportInboxChannel) {
  if (selectedChannel.value === channel) {
    composerFocus.value += 1;
    return;
  }
  pendingComposerKey = `${selectedCaseId.value}:${channel}`;
  rememberedRow.value = rows.value.find((row) => row.caseId === selectedCaseId.value && row.channel === channel) ?? null;
  selectedChannel.value = channel;
}

/** Who handles the open case, by name when the server gave one. */
const ownerText = computed(() => {
  const current = detail.value;
  if (!current) return '';
  const name = ownedByOther.value
    ? (auth.hasPermission('user:read_all') ? workbench.value?.ownerName : null) ?? selectedRow.value?.assignment?.displayName ?? null
    : null;
  return name ? `${name} phụ trách` : supportOwnerLabel(current, auth.user?.id);
});
function rowOwner(row: SupportInboxRow): string {
  if (!row.assignment) return 'Chưa có người nhận';
  if (row.assignment.isMine) return 'Bạn phụ trách';
  return row.assignment.displayName ? `${row.assignment.displayName} phụ trách` : 'Quản lý khác phụ trách';
}
/** SM-04: who has to act on this case, in the words of the person reading. */
function rowNeeds(row: SupportInboxRow): string {
  if (row.needs === 'CLAIM') return 'Cần nhận';
  if (row.needs === 'ADMIN') return 'Chờ quản trị viên';
  if (row.needs === 'SM') return row.assignment?.isMine ? 'Cần bạn xử lý' : 'Chờ người phụ trách';
  return '';
}
/** FH-02: nobody has written on this thread: the content of the case takes the place of the messages. */
const briefInThread = computed(() => !!detail.value && !!selectedRow.value && !selectedRow.value.lastMessage);
const personLink = computed<{ kind: SupportInboxChannel; id: string } | null>(() => {
  const current = detail.value;
  if (!current || !selectedChannel.value) return null;
  const id = selectedChannel.value === 'customer' ? current.customerId : current.technicianId;
  return id ? { kind: selectedChannel.value, id } : null;
});
const personLinkText = computed(() => (selectedChannel.value === 'technician' ? 'Hồ sơ thợ' : 'Hồ sơ khách'));
function counterpartName(row: SupportInboxRow): string {
  return row.counterpart.displayName ?? ROLE_LABELS[row.channel];
}
function initial(row: SupportInboxRow): string {
  return counterpartName(row).trim().charAt(0).toLocaleUpperCase('vi') || '?';
}
function rowCode(row: SupportInboxRow): string {
  return row.context.orderCode ?? `#${row.caseId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}
/** N01/L03: a general case (no order) shows its topic, an appeal says so, an order case its type when the server sends it. */
function rowSubject(row: SupportInboxRow): string {
  if (row.subject?.category === 'account_login' || row.subject?.category === 'profile_kyc') return 'Hỗ trợ tài khoản';
  if (row.subject?.scope === 'GENERAL') return row.subject.category ? `Hỗ trợ chung · ${GENERAL_CATEGORY_LABELS[row.subject.category]}` : 'Hỗ trợ chung';
  if (row.subject?.scope === 'HISTORICAL_APPEAL') return 'Khiếu nại sau hủy';
  // SM-04: a cost added during the repair is not the first quotation, although both are quote disputes.
  if (row.subject?.target?.type === 'ADDITIONAL_COST') return 'Chi phí phát sinh';
  return supportCaseTypeLabels[row.subject?.caseType as SupportCaseType] ?? '';
}

// ---- details: a column only when the content area (not the window) has room; otherwise a sheet with focus kept in
const root = ref<HTMLElement | null>(null);
const contentWidth = ref(0);
const docked = computed(() => contentWidth.value >= DOCK_MIN_WIDTH);
let resizeObserver: ResizeObserver | null = null;
function measure() {
  contentWidth.value = root.value?.clientWidth ?? 0;
}
onMounted(() => {
  measure();
  if (typeof ResizeObserver !== 'undefined' && root.value) {
    resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(root.value);
  } else if (typeof window !== 'undefined') {
    window.addEventListener('resize', measure);
  }
});
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  if (typeof window !== 'undefined') window.removeEventListener('resize', measure);
});
const sheet = computed(() => detailOpen.value && !!selectedKey.value && !docked.value);

const detailButton = ref<InstanceType<typeof FhButton> | null>(null);
const detailHeading = ref<HTMLElement | null>(null);
const detailPanel = ref<HTMLElement | null>(null);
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
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** Sheet only: Tab and Shift+Tab stay inside the panel. */
function trapFocus(event: KeyboardEvent) {
  if (!sheet.value || event.key !== 'Tab' || !detailPanel.value) return;
  const items = [...detailPanel.value.querySelectorAll<HTMLElement>(FOCUSABLE)];
  if (items.length === 0) {
    event.preventDefault();
    return;
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === detailHeading.value)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}
</script>

<template>
  <div ref="root" class="space-y-3" data-testid="support-inbox">
    <p v-if="refreshError && !error" role="status" class="flex flex-wrap items-center gap-x-3 text-sm text-warning-800" data-testid="inbox-refresh-error">
      <span>{{ refreshError }}</span>
      <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline" @click="loadList()">Thử lại</button>
    </p>

    <!-- L09: hidden on narrow screens while a thread is open, so the thread keeps the whole height -->
    <div
      class="grid-cols-3 gap-2 sm:gap-3"
      :class="selectedKey ? 'hidden lg:grid' : 'grid'"
      role="group"
      aria-label="Lọc nhanh hội thoại"
      data-testid="inbox-quick"
      :inert="sheet || undefined"
    >
      <ConsoleStatCard
        v-for="card in quickCards"
        :key="card.key"
        interactive
        compact
        :active="quickActive(card.key)"
        :loading="card.count === null"
        :label="card.label"
        :value="typeof card.count === 'number' ? card.count : '—'"
        :sublabel="card.count === 'failed' ? 'Chưa tải được' : ''"
        :data-testid="`inbox-quick-${card.key}`"
        @click="applyQuick(card.key)"
      />
    </div>

    <div
      class="grid h-[calc(100dvh-10rem)] min-h-[26rem] grid-cols-1 gap-3 lg:h-[calc(100dvh-16.5rem)] lg:min-h-[32rem] lg:grid-cols-[19rem_minmax(0,1fr)]"
      :class="[detailOpen && docked ? 'lg:grid-cols-[19rem_minmax(0,1fr)_22rem] 2xl:grid-cols-[23rem_minmax(0,1fr)_22rem]' : 'xl:grid-cols-[23rem_minmax(0,1fr)]', selectedKey ? 'max-lg:h-[max(100dvh-10rem,47rem)]' : '']"
    >
      <!-- List with its own filters: hidden on narrow screens while a thread is open -->
      <section
        class="min-h-0 min-w-0 flex-col rounded-[var(--radius-md)] border border-ink-200 bg-white shadow-(--shadow-e1)"
        :class="selectedKey ? 'hidden lg:flex' : 'flex'"
        aria-label="Danh sách hội thoại"
        data-testid="inbox-list"
        :inert="sheet || undefined"
      >
        <form class="space-y-2 border-b border-ink-100 p-3" role="search" data-testid="inbox-filters" @submit.prevent="applySearch">
          <div class="relative">
            <Search :size="16" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" aria-hidden="true" />
            <input
              v-model="searchInput"
              type="search"
              :maxlength="SUPPORT_INBOX_SEARCH_MAX"
              placeholder="Tên, mã đơn hoặc mã hồ sơ"
              aria-label="Tìm hội thoại (Enter để tìm)"
              enterkeyhint="search"
              :class="consoleSearchField"
              data-testid="inbox-search"
            />
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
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
            <button
              type="button"
              class="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-500"
              :class="assignee !== 'ALL' ? 'border-brand-200 bg-brand-50 text-brand-800' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
              :aria-expanded="filtersOpen"
              aria-controls="inbox-filter-more"
              data-testid="inbox-filter-toggle"
              @click="filtersOpen = !filtersOpen"
            ><SlidersHorizontal :size="14" aria-hidden="true" />Bộ lọc<span v-if="assignee !== 'ALL'" class="sr-only"> (đang lọc)</span></button>
            <div class="grid w-full grid-cols-2 gap-1.5" role="group" aria-label="Ai nhắn FixHome" data-testid="inbox-sides">
              <button
                v-for="value in (['customer', 'technician'] as const)"
                :key="value"
                type="button"
                :aria-pressed="side === value"
                :aria-label="SIDE_SPOKEN[value]"
                :data-testid="`inbox-side-${value}`"
                :class="side === value ? 'border-brand-200 bg-brand-50 text-brand-800' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
                class="min-h-11 cursor-pointer rounded-full border px-2 text-xs font-medium sm:whitespace-nowrap focus-visible:ring-2 focus-visible:ring-brand-500"
                @click="setSide(value)"
              >{{ SIDE_LABELS[value] }}</button>
            </div>
            <button
              v-if="hasFilters"
              type="button"
              class="inline-flex min-h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] px-2 text-xs font-medium text-ink-600 hover:bg-ink-100 hover:text-ink-900"
              data-testid="inbox-reset"
              @click="resetFilters"
            ><RotateCcw :size="14" aria-hidden="true" />Xoá lọc</button>
          </div>
          <div v-show="filtersOpen" id="inbox-filter-more">
            <select
              v-model="assignee"
              class="min-h-11 w-full rounded-[var(--radius-sm)] border border-ink-200 bg-white px-3 text-sm text-ink-800 focus-visible:ring-2 focus-visible:ring-brand-500"
              aria-label="Người phụ trách"
              data-testid="inbox-filter-assignee"
              @change="onAssigneeChanged"
            >
              <option v-for="key in SUPPORT_INBOX_ASSIGNEES" :key="key" :value="key">{{ ASSIGNEE_LABELS[key] }}</option>
            </select>
          </div>
        </form>

        <ConsoleLoadError v-if="error" :message="error" class="m-3" @retry="loadList()" />
        <div v-else-if="loading && rows.length === 0" class="space-y-2 p-3" aria-busy="true" data-testid="inbox-loading">
          <span class="sr-only">Đang tải hội thoại…</span>
          <div v-for="n in 4" :key="n" class="h-14 animate-pulse rounded-lg bg-ink-100 motion-reduce:animate-none" />
        </div>
        <p v-else-if="loaded && rows.length === 0" class="p-4 text-sm text-ink-600" data-testid="inbox-empty">
          {{ hasFilters ? 'Không tìm thấy trong bộ lọc này.' : 'Chưa có hội thoại nào.' }}
        </p>
        <p v-if="rowsOutdated && rows.length && !error" class="border-b border-ink-100 px-3 py-2 text-xs text-ink-600" role="status" data-testid="inbox-rows-outdated">Đang tải theo bộ lọc mới… Danh sách bên dưới là kết quả cũ.</p>
        <ul v-if="!error && rows.length" class="min-h-0 flex-1 divide-y divide-ink-100 overflow-y-auto" :class="rowsOutdated ? 'opacity-60' : ''" :aria-busy="loading">
          <li v-for="row in rows" :key="`${row.caseId}:${row.channel}`">
            <button
              type="button"
              :disabled="rowsOutdated"
              class="flex w-full cursor-pointer gap-3 disabled:cursor-not-allowed border-l-2 px-3 py-2.5 text-left hover:bg-ink-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
              :class="selectedKey === `${row.caseId}:${row.channel}` ? 'border-brand-600 bg-brand-50' : 'border-transparent'"
              :aria-current="selectedKey === `${row.caseId}:${row.channel}` ? 'true' : undefined"
              :data-testid="`inbox-row-${row.caseId}-${row.channel}`"
              @click="selectRow(row)"
            >
              <span class="flex size-9 shrink-0 items-center justify-center rounded-full bg-ink-100 text-sm font-semibold text-ink-700" aria-hidden="true">{{ initial(row) }}</span>
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-2">
                  <span class="min-w-0 truncate font-medium text-ink-900">{{ counterpartName(row) }}</span>
                  <span v-if="row.isNew" class="ml-auto shrink-0 rounded-full bg-warning-50 px-2 text-[11px] font-semibold text-warning-800" data-testid="inbox-row-new">Yêu cầu mới</span>
                  <span
                    v-if="row.unreadCount > 0"
                    class="ml-auto inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 px-1.5 font-num text-[11px] font-semibold text-white"
                    data-testid="inbox-row-unread"
                  ><span aria-hidden="true">{{ row.unreadCount > 99 ? '99+' : row.unreadCount }}</span><span class="sr-only">{{ row.unreadCount }} tin chưa đọc</span></span>
                </span>
                <!-- SM-04: the problem, who must act and the reporter's words show with or without a message. -->
                <span v-if="rowSubject(row) || rowNeeds(row) || !row.lastMessage" class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <span
                    v-if="rowSubject(row) || !row.lastMessage"
                    class="max-w-full truncate rounded-full bg-ink-100 px-2 py-0.5 font-medium text-ink-800"
                    :data-testid="row.lastMessage ? 'inbox-row-subject' : 'inbox-row-about'"
                  >{{ rowSubject(row) || 'Yêu cầu hỗ trợ' }}</span>
                  <span v-if="rowNeeds(row)" class="font-medium" :class="row.needs === 'CLAIM' || (row.needs === 'SM' && row.assignment?.isMine) ? 'text-warning-800' : 'text-ink-600'" data-testid="inbox-row-needs">{{ rowNeeds(row) }}</span>
                </span>
                <span v-if="row.subject?.reasonSnippet" class="line-clamp-2 text-sm text-ink-800" data-testid="inbox-row-reason">Lý do: {{ row.subject.reasonSnippet }}</span>
                <span v-if="row.lastMessage?.preview" class="block truncate text-sm text-ink-700" data-testid="inbox-row-preview">{{ row.lastMessage.preview }}</span>
                <span class="block text-xs text-ink-600" data-testid="inbox-row-state">
                  <span class="font-medium text-ink-800">{{ SIDE_LABELS[row.channel] }}</span>
                  · {{ supportCaseStatusLabels[row.caseStatus] }} · {{ rowOwner(row) }}
                </span>
                <span class="block text-xs text-ink-500">
                  <span class="font-num whitespace-nowrap">{{ rowCode(row) }}</span>
                  <template v-if="row.context.area"> · <span data-testid="inbox-row-area">{{ row.context.area }}</span></template>
                  <template v-if="row.lastMessage"> · <time class="font-num whitespace-nowrap" :datetime="row.lastMessage.createdAt">{{ formatDateTimeVN(row.lastMessage.createdAt) }}</time></template>
                  <template v-else-if="row.openedAt"> · Gửi <time class="font-num whitespace-nowrap" :datetime="row.openedAt">{{ formatDateTimeVN(row.openedAt) }}</time></template>
                </span>
              </span>
            </button>
          </li>
        </ul>
        <div v-if="totalPages > 1" class="border-t border-ink-100 p-2">
          <ConsolePagination v-model:page="page" :total-pages="totalPages" :disabled="loading" />
        </div>
      </section>

      <!-- Thread: header (two lines at most) stays put, one scrolling timeline, the composer always in view -->
      <section
        class="min-h-0 min-w-0 flex-col rounded-[var(--radius-md)] border border-ink-200 bg-white shadow-(--shadow-e1)"
        :class="selectedKey ? 'flex' : 'hidden lg:flex'"
        aria-label="Hội thoại đang mở"
        data-testid="inbox-thread"
        :inert="sheet || undefined"
      >
        <p v-if="!selectedKey" class="m-auto max-w-xs p-6 text-center text-sm text-ink-600" data-testid="inbox-pick">Chọn một hội thoại để xem tin.</p>
        <template v-else>
          <header class="shrink-0 space-y-1.5 border-b border-ink-100 px-4 py-2.5">
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="-ml-1 inline-flex min-h-11 min-w-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg sm:pr-2 text-sm font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500 lg:hidden"
                data-testid="inbox-back"
                @click="backToList"
              ><ChevronLeft :size="16" aria-hidden="true" /><span class="max-sm:sr-only">Danh sách</span></button>
              <h2 class="flex min-w-0 flex-1 flex-col items-start gap-x-1.5 text-base sm:flex-row sm:items-center font-semibold text-ink-900" data-testid="inbox-thread-title">
                <!-- A long name takes two lines at most; the role chip always stays. -->
                <span class="line-clamp-2 min-w-0 leading-snug">{{ selectedRow ? counterpartName(selectedRow) : ROLE_LABELS[selectedChannel as SupportInboxChannel] }}</span>
                <span class="shrink-0 rounded-full bg-ink-100 px-2 py-0.5 text-xs font-medium text-ink-700">
                  <span class="sm:hidden">{{ selectedChannel === 'technician' ? 'Thợ' : 'Khách' }}</span>
                  <span class="hidden sm:inline">{{ SIDE_LABELS[selectedChannel as SupportInboxChannel] }}</span>
                </span>
              </h2>
              <FhButton
                ref="detailButton"
                variant="ghost"
                size="sm"
                class="shrink-0"
                :aria-expanded="detailOpen"
                aria-controls="inbox-details"
                data-testid="inbox-open-details"
                @click="detailOpen ? closeDetails() : openDetails()"
              ><Info :size="16" aria-hidden="true" class="sm:mr-1" /><span class="sr-only sm:not-sr-only">Chi tiết</span></FhButton>
            </div>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <p class="min-w-0 flex-1 basis-full text-xs text-ink-700 sm:basis-0" data-testid="inbox-thread-states">
                <span v-if="selectedRow?.context.orderCode" class="font-num font-medium">{{ selectedRow.context.orderCode }}</span>
                <template v-if="selectedRow?.context.orderStatus"> · {{ orderStatusLabel(selectedRow.context.orderStatus) }}</template>
                <template v-else-if="selectedRow?.context.bookingId && !selectedRow?.context.serviceOrderId"> · Chưa có đơn</template>
                <template v-if="detail">
                  · <span class="font-medium">{{ nextStep?.kind === 'status' ? nextStep.text : supportWaitingLabel(detail, auth.user?.id) }}</span>
                  · <span data-testid="inbox-owner">{{ ownerText }}</span>
                </template>
                <span v-if="detailStale" class="ml-1 font-medium text-warning-800" data-testid="inbox-stale">· Dữ liệu có thể đã cũ</span>
              </p>
              <div v-if="detail" class="flex shrink-0 items-center gap-2" data-testid="inbox-next">
                <FhButton
                  v-if="nextStep?.kind === 'claim'"
                  size="sm"
                  :loading="claimPhase === 'sending'"
                  :disabled="!writeReady"
                  data-testid="inbox-claim"
                  @click="claim"
                >Nhận phụ trách</FhButton>
                <FhButton
                  v-else-if="nextStep?.kind === 'contact'"
                  size="sm"
                  :disabled="!writeReady"
                  data-testid="inbox-next-contact"
                  @click="goToComposer(nextStep.channel)"
                >{{ nextStep.label }}</FhButton>
                <router-link
                  v-else-if="nextStep?.kind === 'link' && writeReady"
                  :to="caseTarget(nextStep.hash)!"
                  class="inline-flex min-h-11 items-center rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                  data-testid="inbox-next-step"
                >{{ nextStep.label }}</router-link>
                <router-link
                  v-if="isCashOpen && caseLink && (nextStep?.kind === 'status' || !nextStep)"
                  :to="caseLink"
                  class="inline-flex min-h-11 items-center px-1 text-sm font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
                  data-testid="inbox-open-case"
                >Xem đối soát</router-link>
              </div>
            </div>
            <!-- FH-05: the case and the person are two different files, each with its own button. -->
            <div v-if="detail" class="flex flex-wrap gap-x-4" data-testid="inbox-files">
              <router-link
                v-if="fullCaseLink"
                :to="fullCaseLink"
                class="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
                data-testid="inbox-case-file"
              ><FileText :size="16" aria-hidden="true" />Hồ sơ hỗ trợ</router-link>
              <button
                v-if="personLink"
                type="button"
                class="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
                data-testid="inbox-person-file"
                @click="person = personLink"
              ><User :size="16" aria-hidden="true" />{{ personLinkText }}</button>
            </div>
            <p v-if="notice" role="status" class="text-sm text-success-700" data-testid="inbox-notice">{{ notice }}</p>
            <p v-if="conflict" role="alert" class="flex flex-wrap items-center gap-x-3 text-sm text-warning-800" data-testid="inbox-conflict">
              <span>{{ conflict }}</span>
              <button v-if="claimPhase === 'reload_failed'" type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline" data-testid="inbox-conflict-retry" @click="retryReload">Thử tải lại</button>
            </p>
            <p v-if="detail && (workbenchState === 'failed' || workbenchState === 'mismatch' || detailStale) && !conflict" role="status" class="flex flex-wrap items-center gap-x-3 text-sm text-ink-700" data-testid="inbox-next-unavailable">
              <span>{{ workbenchState === 'mismatch' ? 'Chưa đối chiếu được việc tiếp theo của hồ sơ.' : 'Chưa tải được việc tiếp theo.' }}</span>
              <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline" data-testid="inbox-next-reload" @click="reloadCase">Tải lại</button>
            </p>
            <p v-if="detailError" role="alert" class="text-sm text-ink-700" data-testid="inbox-detail-error">{{ detailError }}</p>
          </header>
          <div class="flex min-h-0 flex-1 flex-col px-4 py-3 max-lg:overflow-y-auto">
            <div v-if="briefInThread && detail" class="mb-3 max-h-[35%] shrink-0 lg:max-h-[60%] overflow-y-auto rounded-[var(--radius-sm)] border border-ink-200 bg-ink-25 p-3" tabindex="0" role="region" aria-label="Nội dung yêu cầu" data-testid="inbox-brief">
              <SupportCaseBrief :support-case="detail" :title="selectedRow ? rowSubject(selectedRow) : ''" :owner="ownerText" :order-code="selectedRow?.context.orderCode ?? detail.serviceOrderCode" :can-open-order="auth.hasPermission('order:read_related')" />
            </div>
            <SupportCaseContactPanel
              v-if="!detailError"
              ref="contactPanel"
              :key="selectedKey"
              :case-id="selectedCaseId"
              :channel="selectedChannel as SupportInboxChannel"
              :case-version="caseVersion"
              :can-claim="false"
              :claiming="false"
              :case-closed="isClosed"
              :workspace="true"
              :focus-composer="composerFocus"
              :can-manage-draft="draftAccess.ready"
              @draft-manage="openDraft"
            >
              <template v-if="draftAccess.visible" #customer-tools>
                <DraftAssistAction :access="draftAccess" :can-claim="false" @open="openDraft" />
              </template>
            </SupportCaseContactPanel>
          </div>
        </template>
      </section>

      <!-- Details: a column when the content area has room, otherwise a sheet over the thread -->
      <div
        v-if="sheet"
        class="fixed inset-0 z-40 bg-ink-900/30"
        aria-hidden="true"
        data-testid="inbox-details-scrim"
        @click="closeDetails"
      />
      <aside
        v-if="detailOpen && selectedKey"
        id="inbox-details"
        ref="detailPanel"
        :role="sheet ? 'dialog' : undefined"
        :aria-modal="sheet ? 'true' : undefined"
        class="min-h-0 overflow-y-auto bg-white p-4"
        :class="sheet
          ? 'fixed inset-y-0 right-0 z-50 w-full max-w-sm border-l border-ink-200 shadow-xl'
          : 'rounded-[var(--radius-md)] border border-ink-200 shadow-(--shadow-e1)'"
        aria-labelledby="inbox-details-title"
        :data-mode="sheet ? 'sheet' : 'column'"
        data-testid="inbox-details"
        @keydown.esc.stop.prevent="closeDetails"
        @keydown="trapFocus"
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
          <section aria-labelledby="inbox-details-person" data-testid="inbox-details-person">
            <h3 id="inbox-details-person" class="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">{{ ROLE_LABELS[selectedChannel as SupportInboxChannel] }}</h3>
            <p class="text-ink-900">{{ selectedRow ? counterpartName(selectedRow) : ROLE_LABELS[selectedChannel as SupportInboxChannel] }}</p>
            <button
              v-if="personLink"
              type="button"
              class="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
              data-testid="inbox-details-person-file"
              @click="person = personLink"
            >{{ personLinkText }}</button>
          </section>
          <section aria-labelledby="inbox-details-case" data-testid="inbox-details-case">
            <h3 id="inbox-details-case" class="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">Hồ sơ</h3>
            <p class="font-medium text-ink-900" data-testid="inbox-details-problem">{{ (selectedRow && rowSubject(selectedRow)) || supportCaseTitle(detail) }}</p>
            <p class="text-xs"><SupportCaseCode :case-id="detail.id" label="Mã hồ sơ" /></p>
            <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-ink-700">
              <dt class="text-ink-500">Trạng thái</dt><dd>{{ supportCaseStatusLabels[detail.status] }}</dd>
              <dt class="text-ink-500">Đang chờ</dt><dd>{{ supportWaitingLabel(detail, auth.user?.id) }}</dd>
              <dt class="text-ink-500">Phụ trách</dt><dd>{{ ownerText }}</dd>
              <!-- N02-b: once a conclusion exists, say whether it was only recorded or actually carried out. -->
              <template v-if="hasConclusion(detail)"><dt class="text-ink-500">Kết quả</dt><dd data-testid="inbox-details-execution">{{ supportExecutionLabel(detail) }}</dd></template>
              <template v-if="detail.respondBy && !isClosed"><dt class="text-ink-500">Hạn phản hồi</dt><dd class="font-num">{{ formatSupportDate(detail.respondBy) }}</dd></template>
            </dl>
            <!-- While nobody has written, the same content already shows above the thread. -->
            <SupportCaseBrief v-if="!briefInThread" body-only class="mt-3" :support-case="detail" :owner="ownerText" />
            <router-link
              v-if="fullCaseLink"
              :to="fullCaseLink"
              class="mt-1 inline-flex min-h-11 items-center font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
              data-testid="inbox-details-case-link"
            >Mở hồ sơ đầy đủ</router-link>
          </section>
        </div>
      </aside>
    </div>

    <AssistedDraftDrawer
      v-if="detail && draftCaseId === detail.id"
      :key="detail.id"
      :open="draftOpen"
      :support-case="detail"
      :current-user-id="myId"
      :access="draftAccess"
      :customer-name="selectedRow?.channel === 'customer' ? selectedRow.counterpart.displayName : null"
      :disabled="claimPhase !== 'idle' || detailStale"
      @close="draftOpen = false"
      @changed="contactPanel?.reloadThread?.()"
    />
    <CustomerProfileDrawer :person-id="person?.kind === 'customer' ? person.id : null" @close="person = null" />
    <TechnicianProfileDrawer :person-id="person?.kind === 'technician' ? person.id : null" @close="person = null" />
  </div>
</template>
