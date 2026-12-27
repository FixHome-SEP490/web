<script setup lang="ts">
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from 'vue';
import { getActivePinia } from 'pinia';
import { useAuthStore } from '../../stores/auth';
import { RouterLink } from 'vue-router';
import SupportCaseCode from '../support/SupportCaseCode.vue';
import CustomerRebookProposalCard from './CustomerRebookProposalCard.vue';
import { Camera, X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhCard from '../FhCard.vue';
import FhStatusPill from '../FhStatusPill.vue';
import FhSkeleton from '../FhSkeleton.vue';
import {
  supportCasesApi,
  type MySupportCase,
  type SupportCaseType,
} from '../../api/support-cases.api';
import { supportCaseStatusLabels, getSupportErrorMessage, supportCaseRef } from '../../pages/console/support-cases.utils';
import { getHttpStatus } from '../../api/client';
import { useSupportCaseRefresh } from '../../composables/useSupportCaseRefresh';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { useEvidencePhotos } from '../../composables/useEvidencePhotos';
import { formatDateTimeVN } from '../../utils/formatters';
import {
  ACTIVE_ORDER_STATUSES,
  allowedComplaintTypes,
  caseRowTypeLabel,
  complaintTypeLabel,
  type ComplaintRole,
} from '../../utils/order-complaint';

const props = withDefaults(
  defineProps<{
    orderId?: string;
    /** Booking-only page: the reader's cases of this booking (V3 bookingId filter), never treat a booking as an order. */
    bookingId?: string;
    orderStatus: string;
    completedAt?: string | null;
    role?: ComplaintRole;
    /**
     * Inline: shown only once a report exists, without the empty text and footer button;
     * the page opens the form itself through the exposed `openForm` (technician job page).
     */
    inline?: boolean;
    /** A04: the case a link or receipt points to (`?supportCaseId=`). Read on its own, never picked from the list. */
    focusCaseId?: string | null;
    /** A06: the order is in the technician's history: past cases stay readable; follow-up is controlled separately by the server capability. */
    readOnly?: boolean;
    /** V3: the card stays hidden until a case exists (booking page found by bookingId); errors still show. */
    hideEmpty?: boolean;
  }>(),
  { role: 'customer', completedAt: null, inline: false, focusCaseId: null, readOnly: false, hideEmpty: false },
);

const emit = defineEmits<{
  /** B01: the customer agreed to book again, so the order stopped: the page reads the order again. */
  'order-changed': [];
  /** V4b W3: the card itself shows the page's rebook action (on the case waiting for the new booking). */
  'case-rebook': [shown: boolean];
}>();

defineSlots<{
  /** Customer page: the existing rebook action, shown on a case that waits for the customer's new booking. */
  rebook?: () => unknown;
  /** Extra content under one case (the case chat). */
  'case-extra'?: (scope: { item: MySupportCase }) => unknown;
}>();

const isTechnician = computed(() => props.role === 'technician');
const copy = computed(() =>
  isTechnician.value
    ? {
        title: 'Hỗ trợ đơn này',
        empty: 'Bạn chưa báo cáo vấn đề nào cho đơn này.',
        hint: 'Có vấn đề với khách hàng hoặc đơn này? Báo cho quản lý dịch vụ.',
        closed: 'Đơn này không còn nhận báo cáo vấn đề.',
        open: 'Báo cáo vấn đề',
        formTitle: 'Báo cáo vấn đề',
        sent: 'Đã gửi báo cáo. Quản lý dịch vụ sẽ phản hồi cho bạn sớm nhất.',
        loadError: 'Không thể tải danh sách báo cáo. Vui lòng thử lại.',
      }
    : {
        title: 'Hỗ trợ đơn này',
        empty: 'Bạn chưa gửi khiếu nại nào cho đơn này.',
        hint: 'Có vấn đề với kỹ thuật viên hoặc đơn này? Gửi khiếu nại để FixHome xử lý.',
        closed: 'Đơn này không còn nhận khiếu nại. Nếu còn hạn bảo hành, hãy gửi yêu cầu bảo hành.',
        open: 'Gửi khiếu nại',
        formTitle: 'Gửi khiếu nại',
        sent: 'Đã gửi khiếu nại. Quản lý dịch vụ sẽ phản hồi cho bạn sớm nhất.',
        loadError: 'Không thể tải danh sách khiếu nại. Vui lòng thử lại.',
      },
);

const evidence = useEvidencePhotos();

// The app always has Pinia; a page mounted alone in a test may not, and then only the order keys the view.
const auth = getActivePinia() ? useAuthStore() : null;
const cases = ref<MySupportCase[]>([]);
const loading = ref(true);
const loadError = ref('');
const notice = ref<{ type: 'success' | 'error'; text: string } | null>(null);
/** A04: the case id the server gave back after sending. Kept on the card, also when its read fails. */
const receiptCaseId = ref<string | null>(null);
/** The receipt or linked case could not be read yet: offer "Thử tải lại" and do not let a new request go out. */
const pinnedReadFailed = ref(false);
/** The linked case is not readable for this account (403/404): a neutral note, no details. */
const focusUnavailable = ref(false);
/** V4b W3: the list's own total (server meta), the last page read, and "Xem thêm" state. Only one case is open at a time. */
const PAGE_SIZE = 20;
const total = ref(0);
const listPage = ref(1);
const loadingMore = ref(false);
const moreError = ref('');
const showAll = ref(false);
/** The case the reader picked from "Xem tất cả"; its thread is the only one on the card. */
const selectedCaseId = ref<string | null>(null);

const showForm = ref(false);
const submitting = ref(false);
const formError = ref('');
const caseType = ref<SupportCaseType | ''>('');
const reason = ref('');
const isUrgent = ref(false);
const typeSelect = ref<HTMLSelectElement | null>(null);

// A05: each read belongs to one account + order + linked case + side. A reply for another one is dropped,
// and its `finally` does not turn off the spinner of the current read.
const viewKey = computed(() => [auth?.user?.id ?? '', auth?.token ?? '', auth?.userRole ?? '', [...(auth?.permissions ?? [])].sort().join(','), props.role, props.orderId, props.bookingId, props.focusCaseId ?? ''].join('|'));
let generation = 0;
let readGeneration = 0;
onScopeDispose(() => { ++generation; ++readGeneration; });
/** The case to keep on the card: the receipt first, else the linked case. */
const pinnedCaseId = computed(() => receiptCaseId.value ?? props.focusCaseId ?? null);

const typeOptions = computed(() =>
  allowedComplaintTypes(props.orderStatus, props.completedAt, new Date(), props.role).map((value) => ({
    value,
    label: complaintTypeLabel(value, props.role),
  })),
);
const canComplain = computed(() => !!props.orderId && !props.readOnly && typeOptions.value.length > 0);
// Follow-up has no completion-window limit; authorization is the parent case's server capability.
const followUpOptions = computed(() => (props.bookingId && !props.orderId
  ? (props.role === 'customer' ? ['matching_exhausted', 'other'] as SupportCaseType[] : [] as SupportCaseType[])
  : allowedComplaintTypes(props.orderStatus, null, new Date(), props.role))
  .map(value => ({ value, label: complaintTypeLabel(value, props.role) })));
/** A sent request whose receipt could not be read again blocks a second send until it is read. */
const intakeBlocked = computed(() => !!receiptCaseId.value && pinnedReadFailed.value);
const canMarkUrgent = computed(() => ACTIVE_ORDER_STATUSES.includes(props.orderStatus.toUpperCase()));
const isOpenCase = (item: MySupportCase) => item.status === 'open' || item.status === 'in_review';
/**
 * L03: a technician's appeal of the cancellation is listed with the order's other cases (also on a cancelled order) and
 * always reads "Khiếu nại sau hủy" (E7: never the title the service manager sees).
 */
const isAppeal = (item: MySupportCase) => item.scope === 'HISTORICAL_APPEAL';
const caseTitle = (item: MySupportCase) => (isAppeal(item) ? 'Khiếu nại sau hủy' : caseRowTypeLabel(item, props.role));
/** B2: who the case waits for, in the party's words. The manager behind it is always "FixHome". */
function progressLabel(item: MySupportCase): string {
  if (item.nextStep === 'CONFIRM_PROPOSAL') return 'Cần bạn xác nhận phương án đặt lại';
  if (item.nextStep === 'CONFIRM_REBOOK') return 'Đang chờ bạn chọn lịch hẹn mới';
  if (item.nextStep === 'WAIT_FOR_TECHNICIAN') return 'Đã gửi lời mời · Chờ kỹ thuật viên nhận';
  if (item.nextStep === 'VIEW_NEW_ORDER') return 'Đã có đơn sửa chữa mới';
  if (item.nextStep === 'WAIT_FOR_REVIEW') return 'Đang chờ FixHome tiếp nhận';
  if (item.nextStep === 'BEING_HANDLED') return 'FixHome đang xử lý';
  return item.status === 'rejected' ? 'Đã đóng, không chấp nhận yêu cầu' : 'Đã có kết quả';
}

/**
 * V3: a booking without an order finds the reader's own cases by bookingId (Backend 67641ac). An older server
 * rejects the unknown param (400): the page then keeps the old behaviour (only the case from a link), no error.
 */
async function listBookingCases(bookingId: string, page = 1): Promise<{ data: MySupportCase[]; meta?: { total: number } }> {
  try {
    return await supportCasesApi.listMine({ bookingId, limit: PAGE_SIZE, ...(page > 1 ? { page } : {}) });
  } catch (reason) {
    if (getHttpStatus(reason) === 400) return { data: [] };
    throw reason;
  }
}

async function loadCases() {
  const gen = ++readGeneration;
  const epoch = generation;
  const pinned = pinnedCaseId.value;
  loading.value = true;
  loadError.value = '';
  try {
    const result: { data: MySupportCase[]; meta?: { total: number } } = await listPageOf(1);
    if (gen !== readGeneration || epoch !== generation) return;
    listPage.value = 1;
    moreError.value = '';
    total.value = typeof result.meta?.total === 'number' ? result.meta.total : result.data.length;
    // The filter only narrows on the server: each row is checked against this order/booking before it is shown.
    let list = result.data.filter(belongsHere);
    if (pinned) {
      // The pinned case may sit past the first 20 rows: read it by id instead of taking the first one.
      let exact = list.find(item => item.id === pinned) ?? null;
      if (!exact) {
        try {
          exact = await supportCasesApi.getMine(pinned);
          if (gen !== readGeneration || epoch !== generation) return;
          if (exact.id !== pinned || (props.orderId ? exact.serviceOrderId !== props.orderId : exact.bookingId !== props.bookingId)) exact = null;
          if (!exact) focusUnavailable.value = pinned !== receiptCaseId.value;
          pinnedReadFailed.value = !exact && pinned === receiptCaseId.value;
        } catch (reason) {
          if (gen !== readGeneration || epoch !== generation) return;
          const status = getHttpStatus(reason);
          if (pinned === receiptCaseId.value || !(status === 403 || status === 404)) pinnedReadFailed.value = true;
          else focusUnavailable.value = true;
          exact = null;
        }
      } else {
        pinnedReadFailed.value = false;
      }
      if (exact) {
        pinnedReadFailed.value = false;
        focusUnavailable.value = false;
        list = [exact, ...list.filter(item => item.id !== exact!.id)];
      }
    }
    cases.value = list;
  } catch (reason) {
    if (gen !== readGeneration || epoch !== generation) return;
    if ([401, 403, 404].includes(getHttpStatus(reason) ?? 0)) cases.value = [];
    loadError.value = getSupportErrorMessage(reason, copy.value.loadError);
    if (pinned && pinned === receiptCaseId.value) pinnedReadFailed.value = true;
  } finally {
    if (gen === readGeneration && epoch === generation) loading.value = false;
  }
}

function listPageOf(page: number): Promise<{ data: MySupportCase[]; meta?: { total: number } }> {
  if (props.orderId) return supportCasesApi.listMine({ serviceOrderId: props.orderId, limit: PAGE_SIZE, ...(page > 1 ? { page } : {}) });
  if (props.bookingId) return listBookingCases(props.bookingId, page);
  return Promise.resolve({ data: [] });
}

/** "Xem thêm": the next server page, merged by id so a case already on the card (pinned, live) is not doubled. */
async function loadMore() {
  if (loadingMore.value || loading.value || !hasMore.value) return;
  const read = readGeneration;
  const epoch = generation;
  const next = listPage.value + 1;
  loadingMore.value = true;
  moreError.value = '';
  try {
    const result = await listPageOf(next);
    if (read !== readGeneration || epoch !== generation) return;
    const known = new Set(cases.value.map(item => item.id));
    cases.value = [...cases.value, ...result.data.filter(item => belongsHere(item) && !known.has(item.id))];
    listPage.value = next;
    if (typeof result.meta?.total === 'number') total.value = result.meta.total;
  } catch (reason) {
    if (read !== readGeneration || epoch !== generation) return;
    moreError.value = getSupportErrorMessage(reason, 'Chưa tải thêm được yêu cầu. Vui lòng thử lại.');
  } finally {
    if (read === readGeneration && epoch === generation) loadingMore.value = false;
  }
}

/**
 * V4b W3: one case is shown in full (with its thread); the others sit behind "Xem tất cả yêu cầu (n)".
 * Order: the case the reader picked, the case a link/receipt points to, a case waiting for this reader, an open case, the newest.
 */
const featuredCase = computed<MySupportCase | null>(() => {
  const list = cases.value;
  if (!list.length) return null;
  const byId = (id: string | null) => (id ? list.find(item => item.id === id) ?? null : null);
  return byId(selectedCaseId.value)
    ?? byId(pinnedCaseId.value)
    ?? list.find(item => item.waitingOn === props.role)
    ?? list.find(isOpenCase)
    ?? list[0];
});
const featuredList = computed(() => (featuredCase.value ? [featuredCase.value] : []));
const otherCases = computed(() => cases.value.filter(item => item.id !== featuredCase.value?.id));
/** n in "Xem tất cả yêu cầu (n)": the server's total, never fewer than the cases already on the card. */
const allCount = computed(() => Math.max(total.value, cases.value.length));
/** True while the featured case shows the `rebook` slot; the page then drops its own copy of the same button. */
const showsCaseRebook = computed(() => !loading.value && !loadError.value && featuredCase.value?.nextStep === 'CONFIRM_REBOOK');
const hasMore = computed(() => listPage.value * PAGE_SIZE < total.value);

function selectCase(id: string) {
  selectedCaseId.value = id;
  nextTick(() => {
    const target = typeof document !== 'undefined' ? document.querySelector<HTMLElement>(`[data-featured-case="${CSS.escape(id)}"]`) : null;
    target?.focus?.({ preventScroll: false });
  });
}

// C06 (Backend cca89af): a party of a closed case asks again about it. The button follows canFollowUp only.
const followUp = useSupportCommand();
const followUpFor = ref<string | null>(null);
const followUpType = ref<SupportCaseType | ''>('');
const followUpReason = ref('');
const followUpError = ref('');

function openFollowUp(item: MySupportCase) {
  if (!item.canFollowUp || isOpenCase(item)) return;
  followUp.reset();
  followUpFor.value = item.id;
  followUpType.value = followUpOptions.value[0]?.value ?? '';
  followUpReason.value = '';
  followUpError.value = '';
}

function closeFollowUp() {
  if (followUp.busy.value) return;
  followUpFor.value = null;
  followUpError.value = '';
}

async function submitFollowUp() {
  const parentId = followUpFor.value;
  const type = followUpType.value;
  const text = followUpReason.value.trim();
  if (!parentId || followUp.busy.value || loadError.value) return;
  const parent = cases.value.find(item => item.id === parentId);
  if (!parent?.canFollowUp || isOpenCase(parent)) {
    followUpError.value = 'Hồ sơ chưa cho phép gửi yêu cầu tiếp nối. Vui lòng tải lại.';
    return;
  }
  if (!type || !followUpOptions.value.some(option => option.value === type)) {
    followUpError.value = 'Vui lòng chọn loại vấn đề.';
    return;
  }
  if (text.length < 10 || text.length > 2000) {
    followUpError.value = 'Mô tả cần từ 10 đến 2.000 ký tự.';
    return;
  }
  followUpError.value = '';
  const gen = generation;
  let failureReason: unknown = null;
  const result = await followUp.run(`${parentId}:${type}:${text}`, async (commandId) => {
    try {
      return await supportCasesApi.followUp(parentId, { commandId, caseType: type, reason: text });
    } catch (error) {
      failureReason = error;
      throw error;
    }
  });
  if (gen !== generation) return;
  if (result.ok) {
    const row = result.value.case;
    followUpFor.value = null;
    receiptCaseId.value = row.id;
    pinnedReadFailed.value = false;
    // Reused: the person already had one open; replayed: the same request answered again. Neither is a new case.
    notice.value = { type: 'success', text: result.value.reused
      ? `Đã có yêu cầu ${supportCaseRef(row.id)} đang mở cho vấn đề này.`
      : `Đã gửi yêu cầu tiếp nối ${supportCaseRef(row.id)}.` };
    await loadCases();
    return;
  }
  switch (result.failure) {
    case 'unavailable':
    case 'version_changed':
      followUpError.value = 'Yêu cầu này hiện không gửi tiếp nối được.';
      void loadCases();
      break;
    case 'invalid':
      // The server's own reason, e.g. a technician replacement without a valid check-in.
      followUpError.value = getSupportErrorMessage(failureReason, 'Loại vấn đề này không gửi được cho đơn hiện tại.');
      break;
    case 'command_reused':
    case 'blocked':
      followUpError.value = 'Nội dung này đã được gửi trước đó. Sửa nội dung rồi gửi lại.';
      break;
    case 'busy':
      break;
    case 'retryable':
      followUpError.value = 'Chưa gửi được. Bấm gửi lại, hệ thống không tạo hai yêu cầu.';
      break;
    default:
      followUpError.value = 'Không gửi được yêu cầu tiếp nối. Vui lòng tải lại trang.';
  }
}

/** Everything shown for the previous order, case or account goes before the next read starts. */
function resetView() {
  ++generation;
  ++readGeneration;
  submitting.value = false;
  cases.value = [];
  loadError.value = '';
  notice.value = null;
  receiptCaseId.value = null;
  pinnedReadFailed.value = false;
  focusUnavailable.value = false;
  total.value = 0;
  listPage.value = 1;
  loadingMore.value = false;
  moreError.value = '';
  showAll.value = false;
  selectedCaseId.value = null;
  showForm.value = false;
  formError.value = '';
  followUp.reset();
  followUpFor.value = null;
  followUpError.value = '';
  caseType.value = '';
  reason.value = '';
  isUrgent.value = false;
  evidence.reset();
}

/** Called by the page after a report sent elsewhere (technician dialog): keep its receipt on the card. */
function showReceipt(caseId: string) {
  if (!caseId) return;
  receiptCaseId.value = caseId;
  pinnedReadFailed.value = false;
  notice.value = { type: 'success', text: copy.value.sent };
  void loadCases();
}

function openForm() {
  if (!canComplain.value || intakeBlocked.value) return;
  notice.value = null;
  formError.value = '';
  caseType.value = typeOptions.value[0]?.value ?? '';
  reason.value = '';
  isUrgent.value = false;
  evidence.reset();
  showForm.value = true;
  nextTick(() => typeSelect.value?.focus());
}

function closeForm() {
  if (submitting.value || evidence.uploading.value) return;
  showForm.value = false;
}

async function submit() {
  if (!canComplain.value || intakeBlocked.value || loadError.value) return;
  if (submitting.value || evidence.uploading.value) return;
  const trimmed = reason.value.trim();
  if (!caseType.value) {
    formError.value = 'Vui lòng chọn loại vấn đề.';
    return;
  }
  if (!trimmed) {
    formError.value = 'Vui lòng mô tả vấn đề.';
    return;
  }
  submitting.value = true;
  formError.value = '';
  const gen = generation;
  try {
    const created = await supportCasesApi.createCase({
      caseType: caseType.value,
      reason: trimmed,
      serviceOrderId: props.orderId,
      ...(evidence.photos.value.length ? { evidenceRefs: evidence.urls() } : {}),
      ...(isUrgent.value && canMarkUrgent.value ? { isUrgent: true } : {}),
    });
    if (gen !== generation) return;
    showForm.value = false;
    receiptCaseId.value = created.id;
    pinnedReadFailed.value = false;
    notice.value = { type: 'success', text: copy.value.sent };
    await loadCases();
  } catch (reason) {
    if (gen !== generation) return;
    formError.value = getSupportErrorMessage(reason, 'Chưa xác nhận được kết quả. Vui lòng kiểm tra danh sách khiếu nại trước khi gửi lại.');
    // No answer or a server error: the request may have been saved. Read the list again before another send.
    const status = getHttpStatus(reason);
    if (!status || status >= 500) void loadCases();
  } finally {
    if (gen === generation) submitting.value = false;
  }
}

/** B01: the server answered with the case as it is now; show it, then read the list again for the rest. */
function onProposalAnswered(row: MySupportCase, kind: 'accepted' | 'declined') {
  cases.value = cases.value.map(item => item.id === row.id ? row : item);
  notice.value = { type: 'success', text: kind === 'accepted'
    ? 'Bạn đã đồng ý. Đơn hiện tại đã dừng; hãy chọn lịch hẹn và kỹ thuật viên mới.'
    : 'Đã gửi câu trả lời. Đơn hiện tại giữ nguyên, FixHome sẽ liên hệ lại với bạn.' };
  if (kind === 'accepted') emit('order-changed');
  void loadCases();
}

/** The case is on this order, or on this booking when the page has no order yet. */
function belongsHere(item: MySupportCase): boolean {
  return props.orderId ? item.serviceOrderId === props.orderId : !!props.bookingId && item.bookingId === props.bookingId;
}

useSupportCaseRefresh({
  scope: viewKey,
  enabled: computed(() => !loading.value && !submitting.value && !followUp.busy.value),
  // V3 A03 (S08): an event for a case not on the card yet may be a case just opened on this order. The event carries
  // only an ID, so the case is read with the party's own permission and kept only when it belongs to this order/booking.
  accepts: () => true,
  refresh: async ids => {
    if (!ids) { await loadCases(); return; }
    const epoch = generation;
    const read = readGeneration;
    for (const id of ids) {
      const pinned = id === pinnedCaseId.value;
      const known = pinned || cases.value.some(item => item.id === id);
      try {
        const item = await supportCasesApi.getMine(id);
        // Another account, order or a newer full read since: this answer is dropped.
        if (epoch !== generation || read !== readGeneration) return;
        if (item.id !== id || !belongsHere(item)) continue;
        // Upsert: the pinned case may not be on the card yet (its first read failed), so a good read adds it.
        const present = cases.value.some(old => old.id === id);
        cases.value = present ? cases.value.map(old => old.id === id ? item : old) : [item, ...cases.value];
        if (pinned) { pinnedReadFailed.value = false; focusUnavailable.value = false; }
      } catch (failure) {
        if (epoch !== generation || read !== readGeneration) return;
        // Not this party's case (or not readable): an unknown ID is ignored, never shown as an error.
        if (!known) continue;
        // The pinned case is not on the card: its own retry line says so; the list itself is fine.
        if (pinned && !cases.value.some(item => item.id === id)) {
          if (id === receiptCaseId.value) pinnedReadFailed.value = true;
          continue;
        }
        if ([401, 403, 404].includes(getHttpStatus(failure) ?? 0)) cases.value = cases.value.filter(item => item.id !== id);
        else cases.value = cases.value.map(item => item.id === id ? { ...item, canFollowUp: false } : item);
        loadError.value = 'Chưa cập nhật được tiến độ hỗ trợ. Vui lòng tải lại.';
      }
    }
  },
});
defineExpose({ openForm, reload: loadCases, showReceipt });

onMounted(loadCases);
watch(showsCaseRebook, (shown) => emit('case-rebook', shown), { immediate: true });
watch(viewKey, () => {
  resetView();
  void loadCases();
});
</script>

<template>
  <FhCard v-if="(!inline && !hideEmpty) || cases.length > 0 || notice || loadError || receiptCaseId || focusUnavailable || (hideEmpty && loading && !!pinnedCaseId)"
    :title="inline ? 'Báo cáo đã gửi' : bookingId && !orderId ? 'Hỗ trợ lịch hẹn này' : copy.title">
    <div class="space-y-3 text-sm">
      <p
        v-if="notice"
        role="status"
        class="p-3 rounded-[var(--radius-sm)] text-xs border"
        :class="notice.type === 'success' ? 'bg-success-50 border-success-200 text-success-700' : 'bg-danger-50 border-danger-200 text-danger-700'"
      >
        {{ notice.text }}
      </p>
      <div v-if="receiptCaseId" class="flex flex-wrap items-center gap-x-2 text-sm" data-testid="support-receipt" role="status">
        <span class="font-medium text-ink-900">Đã gửi yêu cầu</span>
        <SupportCaseCode :case-id="receiptCaseId" />
      </div>
      <div v-if="pinnedReadFailed && pinnedCaseId" role="alert" class="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 p-3 text-xs text-warning-800" data-testid="support-receipt-retry">
        <span>Chưa tải được yêu cầu {{ supportCaseRef(pinnedCaseId) }}. Yêu cầu đã được ghi nhận, bạn không cần gửi lại.</span>
        <FhButton variant="secondary" size="sm" :loading="loading" @click="loadCases">Thử tải yêu cầu {{ supportCaseRef(pinnedCaseId) }} lại</FhButton>
      </div>
      <p v-if="focusUnavailable" role="status" class="text-xs text-ink-600" data-testid="support-focus-unavailable">
        Không mở được yêu cầu từ liên kết này. Các yêu cầu bạn xem được của đơn vẫn ở bên dưới.
      </p>

      <div v-if="loading && !inline" aria-busy="true" aria-label="Đang tải"><FhSkeleton height="18px" :count="2" /></div>
      <div v-else-if="loadError" role="alert" class="flex flex-wrap items-center justify-between gap-2 text-sm text-danger-700" data-testid="support-list-error">
        <span>{{ loadError }}</span>
        <FhButton variant="secondary" size="sm" :loading="loading" data-testid="support-list-reload" @click="loadCases">Tải lại</FhButton>
      </div>
      <p v-if="!loading && !loadError && cases.length === 0 && !inline" class="text-sm text-ink-600">
        {{ copy.empty }}
      </p>

      <!-- V4b W3: a list error keeps the cases already read on screen (actions stay locked until a fresh read). -->
      <ul v-if="!loading && cases.length > 0" class="space-y-2">
        <li
          v-for="item in featuredList"
          :key="item.id"
          tabindex="-1"
          :data-featured-case="item.id"
          class="p-3 rounded-[var(--radius-sm)] border bg-white space-y-1.5 focus:outline-none"
          :class="item.id === pinnedCaseId ? 'border-brand-300 ring-1 ring-brand-200' : 'border-ink-200'"
          :data-pinned="item.id === pinnedCaseId ? 'true' : undefined"
          data-testid="support-case-item"
        >
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-semibold text-ink-900" :data-testid="isAppeal(item) ? 'support-case-appeal' : undefined">{{ caseTitle(item) }}</span>
            <FhStatusPill :status="item.status" :label="supportCaseStatusLabels[item.status]" />
            <span v-if="item.isUrgent && isOpenCase(item)" class="text-xs font-semibold text-danger-700">
              Cần hỗ trợ ngay
            </span>
          </div>
          <p class="text-xs font-medium" :class="item.waitingOn === 'customer' ? 'text-warning-800' : 'text-ink-700'" data-testid="support-case-progress">
            {{ progressLabel(item) }}
          </p>
          <p class="text-xs text-ink-700 whitespace-pre-line">{{ item.reason }}</p>
          <p v-if="isOpenCase(item) && item.respondBy" class="text-xs text-ink-500">
            Quản lý dịch vụ dự kiến phản hồi trước {{ formatDateTimeVN(item.respondBy) }}
          </p>
          <CustomerRebookProposalCard
            v-if="role === 'customer' && !readOnly && !loadError && item.nextStep === 'CONFIRM_PROPOSAL'"
            :item="item"
            @updated="onProposalAnswered"
            @conflict="loadCases"
          />
          <RouterLink
            v-if="role === 'customer' && item.nextStep === 'VIEW_NEW_ORDER' && item.rebookServiceOrderId"
            :to="`/app/orders/${encodeURIComponent(item.rebookServiceOrderId)}`"
            class="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline"
            data-testid="support-case-new-order"
          >
            Xem đơn sửa chữa mới
          </RouterLink>
          <div v-if="!loadError && item.nextStep === 'CONFIRM_REBOOK' && $slots.rebook" class="pt-1" data-testid="support-case-rebook">
            <slot name="rebook" />
          </div>
          <p v-if="!isOpenCase(item) && item.resolutionReason" class="text-xs text-ink-800 bg-ink-50 p-2 rounded-[var(--radius-sm)]">
            <span class="font-semibold">Kết quả xử lý:</span> {{ item.resolutionReason }}
          </p>
          <p v-if="item.parentCaseId" class="text-xs text-ink-600" data-testid="support-case-parent">Tiếp nối yêu cầu {{ supportCaseRef(item.parentCaseId) }}</p>
          <FhButton
            v-if="!loadError && item.canFollowUp && !isOpenCase(item) && followUpOptions.length && followUpFor !== item.id"
            variant="secondary" size="sm" data-testid="support-follow-up-open" @click="openFollowUp(item)"
          >
            Gửi yêu cầu tiếp nối
          </FhButton>
          <form v-if="followUpFor === item.id" class="space-y-2 rounded-[var(--radius-sm)] border border-ink-200 bg-ink-50 p-3"
            data-testid="support-follow-up-form" @submit.prevent="submitFollowUp">
            <p class="text-xs text-ink-700">Yêu cầu mới sẽ gắn với yêu cầu {{ supportCaseRef(item.id) }}; yêu cầu cũ giữ nguyên kết quả.</p>
            <label class="block space-y-1 text-xs font-medium text-ink-700">Loại vấn đề
              <select v-model="followUpType" :disabled="followUp.busy.value" data-testid="support-follow-up-type"
                class="w-full h-[44px] px-3 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm">
                <option v-for="option in followUpOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </label>
            <label class="block space-y-1 text-xs font-medium text-ink-700">Mô tả vấn đề (10–2.000 ký tự)
              <textarea v-model="followUpReason" rows="3" maxlength="2000" :disabled="followUp.busy.value" data-testid="support-follow-up-reason"
                class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm" />
            </label>
            <p v-if="followUpError" role="alert" class="text-xs text-danger-700" data-testid="support-follow-up-error">{{ followUpError }}</p>
            <div class="flex flex-wrap gap-2">
              <FhButton type="submit" size="sm" :loading="followUp.busy.value" data-testid="support-follow-up-send">Gửi</FhButton>
              <FhButton type="button" size="sm" variant="ghost" :disabled="followUp.busy.value" @click="closeFollowUp">Hủy</FhButton>
            </div>
          </form>
          <p class="flex flex-wrap items-center gap-x-2 text-xs text-ink-500"><SupportCaseCode :case-id="item.id" label="Mã" /><span class="font-num">Gửi lúc {{ formatDateTimeVN(item.createdAt) }}</span></p>
          <slot name="case-extra" :item="item" />
        </li>
      </ul>

      <div v-if="!loading && otherCases.length > 0" class="space-y-2" data-testid="support-case-others">
        <button type="button" class="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline"
          :aria-expanded="showAll" aria-controls="support-case-other-list" data-testid="support-case-show-all" @click="showAll = !showAll">
          {{ showAll ? 'Thu gọn danh sách yêu cầu' : `Xem tất cả yêu cầu (${allCount})` }}
        </button>
        <ul v-if="showAll" id="support-case-other-list" class="divide-y divide-ink-100 rounded-[var(--radius-sm)] border border-ink-200 bg-white">
          <li v-for="item in otherCases" :key="item.id" class="flex flex-wrap items-center justify-between gap-2 p-3" data-testid="support-case-item" data-compact="true">
            <div class="min-w-0 space-y-0.5">
              <p class="flex flex-wrap items-center gap-2">
                <span class="font-medium text-ink-900" :data-testid="isAppeal(item) ? 'support-case-appeal' : undefined">{{ caseTitle(item) }}</span>
                <FhStatusPill :status="item.status" :label="supportCaseStatusLabels[item.status]" />
              </p>
              <p class="text-xs text-ink-700" data-testid="support-case-progress">{{ progressLabel(item) }}</p>
              <p class="flex flex-wrap items-center gap-x-2 text-xs text-ink-500"><SupportCaseCode :case-id="item.id" label="Mã" /><span class="font-num">{{ formatDateTimeVN(item.createdAt) }}</span></p>
            </div>
            <FhButton variant="ghost" size="sm" data-testid="support-case-select" @click="selectCase(item.id)">Xem yêu cầu này</FhButton>
          </li>
        </ul>
        <div v-if="showAll && (hasMore || moreError)" class="flex flex-wrap items-center gap-2">
          <p v-if="moreError" role="alert" class="text-xs text-danger-700">{{ moreError }}</p>
          <FhButton v-if="hasMore" variant="secondary" size="sm" :loading="loadingMore" data-testid="support-case-more" @click="loadMore">
            {{ moreError ? 'Thử lại' : 'Xem thêm' }}
          </FhButton>
        </div>
      </div>

      <div v-if="!inline" class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-ink-100">
        <span class="text-sm text-ink-600 text-pretty">
          <template v-if="canComplain">{{ copy.hint }}</template>
          <template v-else>{{ copy.closed }}</template>
        </span>
        <FhButton variant="secondary" size="sm" :disabled="!canComplain || intakeBlocked" @click="openForm">
          {{ copy.open }}
        </FhButton>
      </div>
    </div>
  </FhCard>

  <div
    v-if="showForm"
    class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/50 backdrop-blur-xs p-4"
    @keydown.esc="closeForm"
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="complaint-form-title"
      class="bg-white rounded-[var(--radius-lg)] max-w-md w-full p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto"
    >
      <h3 id="complaint-form-title" class="text-base font-bold text-ink-900">{{ copy.formTitle }}</h3>

      <div class="space-y-1">
        <label for="complaint-type" class="text-xs font-medium text-ink-700">Loại vấn đề</label>
        <select
          id="complaint-type"
          ref="typeSelect"
          v-model="caseType"
          class="w-full h-[44px] px-3 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
        >
          <option v-for="option in typeOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </div>

      <div class="space-y-1">
        <label for="complaint-reason" class="text-xs font-medium text-ink-700">Mô tả vấn đề</label>
        <textarea
          id="complaint-reason"
          v-model="reason"
          rows="4"
          maxlength="2000"
          placeholder="Mô tả rõ điều đã xảy ra để quản lý dịch vụ xử lý nhanh hơn"
          class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
        ></textarea>
      </div>

      <div class="space-y-2">
        <span class="text-xs font-medium text-ink-700">Ảnh đính kèm (không bắt buộc, tối đa {{ evidence.maxPhotos }} ảnh)</span>
        <div v-if="evidence.photos.value.length" class="flex flex-wrap gap-2">
          <div v-for="(photo, index) in evidence.photos.value" :key="photo.url" class="relative">
            <img :src="photo.url" :alt="photo.name" class="w-16 h-16 object-cover rounded-[var(--radius-sm)] border border-ink-200" />
            <button
              type="button"
              class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-white border border-ink-300 flex items-center justify-center"
              :aria-label="`Bỏ ảnh ${photo.name}`"
              @click="evidence.remove(index)"
            >
              <X :size="12" />
            </button>
          </div>
        </div>
        <label
          class="inline-flex items-center gap-1.5 h-[36px] px-3 text-sm rounded-[var(--radius-sm)] border border-ink-300 cursor-pointer hover:bg-ink-50"
          :class="{ 'opacity-60 pointer-events-none': evidence.uploading.value || evidence.photos.value.length >= evidence.maxPhotos }"
        >
          <Camera :size="14" />
          {{ evidence.uploading.value ? 'Đang tải ảnh…' : 'Thêm ảnh' }}
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple class="sr-only" @change="evidence.pick" />
        </label>
      </div>

      <label v-if="canMarkUrgent" class="flex items-start gap-2 text-xs text-ink-800">
        <input v-model="isUrgent" type="checkbox" class="mt-0.5" />
        <span>Cần quản lý dịch vụ hỗ trợ ngay (đơn đang được thực hiện)</span>
      </label>

      <p v-if="formError || evidence.error.value" role="alert" class="text-xs text-danger-700">{{ formError || evidence.error.value }}</p>

      <div class="flex gap-2 pt-2">
        <FhButton variant="ghost" size="sm" class="flex-1" :disabled="submitting || evidence.uploading.value" @click="closeForm">
          Đóng
        </FhButton>
        <FhButton
          variant="primary"
          size="sm"
          class="flex-1"
          :loading="submitting"
          :disabled="submitting || evidence.uploading.value"
          @click="submit"
        >
          {{ submitting ? 'Đang gửi yêu cầu…' : copy.open }}
        </FhButton>
      </div>
    </div>
  </div>
</template>
