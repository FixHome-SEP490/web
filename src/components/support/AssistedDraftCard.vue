<script setup lang="ts">
// D2 (Backend cf443ad): the customer's side of a booking draft FixHome prepared on one of their support cases
// ("Đơn nháp từ FixHome"). The newest draft of the case is shown; while it waits, the customer confirms it with the
// current quote they see ("Xác nhận đặt dịch vụ"), or declines it with an optional note. Buttons follow only the
// capabilities the server returns. A confirmed draft opens the new booking.
// Mobile parity (24/12/2026): "Đặt dịch vụ" opens a review read fresh (full content, "Chưa tạo đơn…"), a changed
// price lists each line old → new, a draft notice for this case reads the card again, and a failed re-read keeps the
// last content with the actions locked.
// PO 27/12/2026: in the review the customer may press "Chỉnh sửa" (address, day, quantity, device, notes); the new
// price is read before they confirm. When the chat already shows the draft (`compact`), only the review, the decline
// dialog and their messages live here; the chat card opens them.
import { computed, onUnmounted, ref, useId, useTemplateRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { CalendarCheck } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import FhSkeleton from '../FhSkeleton.vue';
import FhStatusPill from '../FhStatusPill.vue';
import AssistedDraftEditForm from './AssistedDraftEditForm.vue';
import { getHttpStatus } from '../../api/client';
import {
  assistedBookingDraftsApi,
  assistedDraftFailure,
  sameAssistedRequest,
  type AssistedPreview,
  type AssistedQuote,
  type AssistedRequest,
  type MyAssistedDraft,
} from '../../api/assisted-booking-drafts.api';
import { deviceFactsText } from '../booking/booking-price';
import BookingGuaranteeChoice from '../booking/BookingGuaranteeChoice.vue';
import { useBookingGuarantee } from '../../composables/useBookingGuarantee';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { chatSocketService, type NotificationNewEvent } from '../../services/chat-socket.service';
import { formatDateTimeVN } from '../../utils/formatters';
import { userFacingError } from '../../utils/user-facing-error';
import {
  CUSTOMER_DRAFT_STATUS_LABELS,
  DRAFT_PILL_STATUS,
  availabilityProblems,
  changedQuoteLines,
  customerDraftBookingPath,
  customerLineName,
  customerLineValue,
  customerScheduleText,
  draftScheduleLabel,
  fullAddress,
  invalidatedReasonLabel,
  needsDescription,
  quoteLineText,
  shortAddress,
} from '../../utils/assisted-draft';

const props = defineProps<{
  caseId: string;
  /** The chat shows the draft's card: this one keeps only the dialogs and what they say. */
  compact?: boolean;
}>();
/** The draft was confirmed, declined or read in another state: the chat reads its messages again. */
const emit = defineEmits<{ (e: 'changed'): void }>();

const NOTE_MAX = 500;
const uid = useId();
const router = useRouter();
const command = useSupportCommand();
const draft = ref<MyAssistedDraft | null>(null);
const state = ref<'loading' | 'ok' | 'none' | 'error'>('loading');
const actionError = ref('');
const actionNotice = ref('');
const retryKey = ref<string | null>(null);
const declineOpen = ref(false);
const declineNote = ref('');
/** A newer quote the server answered an accept with (ASSISTED_DRAFT_QUOTE_CHANGED): confirm again on it. */
const freshQuote = ref<{ quote: AssistedQuote; version: number } | null>(null);
/** The last re-read failed: the content shown is the earlier one and nothing can be sent from it. */
const stale = ref(false);
const reviewOpen = ref(false);
const reviewLoading = ref(false);
/** The draft picked in the chat; null follows the newest one of the case. */
const wantedId = ref<string | null>(null);
/** The customer's own version, already priced: confirmed instead of FixHome's content, on the same draft version. */
type EditedDraft = { draftId: string; version: number; request: AssistedRequest; preview: AssistedPreview; address: { label: string | null; text: string | null } | null };
const edited = ref<EditedDraft | null>(null);
const editing = ref(false);
/** What the edit form holds now, null while something is missing. */
const editValue = ref<{ request: AssistedRequest; address: { label: string | null; text: string | null } | null } | null>(null);
const previewing = ref(false);
const editError = ref('');
const editNotice = ref('');
/** Lines whose price changed when an accept was refused for a new quote; null before any such refusal. */
const changedLines = ref<{ name: string; from: string; to: string }[] | null>(null);
/** Optional guarantee: only the customer chooses it, here in the review. */
const guarantee = useBookingGuarantee({ returnPath: () => `/app/messages?tab=support&caseId=${encodeURIComponent(props.caseId)}` });
let run = 0;

function resetEdit() {
  edited.value = null;
  editing.value = false;
  editValue.value = null;
  editError.value = '';
  editNotice.value = '';
}

async function load() {
  const current = ++run;
  if (state.value !== 'ok') state.value = 'loading';
  try {
    let id = wantedId.value;
    if (!id) {
      const [newest] = await assistedBookingDraftsApi.listMine(props.caseId, 1);
      if (current !== run) return;
      if (!newest || newest.caseId !== props.caseId) {
        draft.value = null;
        state.value = 'none';
        return;
      }
      id = newest.id;
    }
    const detail = await assistedBookingDraftsApi.getMine(id);
    if (current !== run) return;
    draft.value = detail;
    freshQuote.value = null;
    stale.value = false;
    state.value = 'ok';
    keepOrDropEdit(detail);
  } catch (failure) {
    if (current !== run) return;
    // Not this customer's (403/404): the card has nothing to show.
    const status = getHttpStatus(failure);
    if (status === 403 || status === 404) {
      draft.value = null;
      state.value = 'none';
      return;
    }
    // As on mobile: an earlier read stays on screen, marked as not updated, with the actions locked.
    if (draft.value && state.value === 'ok') {
      stale.value = true;
      return;
    }
    draft.value = null;
    state.value = 'error';
  }
}

/** An edit belongs to the exact version it was made on; a draft that ended closes the review. */
function keepOrDropEdit(detail: MyAssistedDraft) {
  const pendingNow = detail.status === 'PENDING';
  if (edited.value && (!pendingNow || edited.value.draftId !== detail.id || edited.value.version !== detail.version)) {
    if (pendingNow && edited.value.draftId === detail.id) editNotice.value = 'FixHome vừa cập nhật đơn nháp nên phần bạn đã sửa không còn dùng được. Xem lại nội dung mới.';
    edited.value = null;
  }
  if (editing.value && (!pendingNow || editingVersion !== `${detail.id}:${detail.version}`)) {
    editing.value = false;
    if (pendingNow) editNotice.value = 'FixHome vừa cập nhật đơn nháp. Xem lại nội dung mới rồi sửa tiếp nếu cần.';
  }
  if (!pendingNow) reviewOpen.value = false;
}
let editingVersion = '';

// A draft proposed, revised or withdrawn for this case arrives as a notification, and as a draft event of the chat.
const DRAFT_NOTICES = new Set(['ASSISTED_BOOKING_DRAFT_PROPOSED', 'ASSISTED_BOOKING_DRAFT_REVISED', 'ASSISTED_BOOKING_DRAFT_WITHDRAWN']);
const stopNotices = chatSocketService.subscribe({
  onNotificationNew(event: NotificationNewEvent | { notification?: NotificationNewEvent }) {
    const notice = ('notification' in event && event.notification ? event.notification : event) as Partial<NotificationNewEvent>;
    if (DRAFT_NOTICES.has(String(notice.type)) && notice.referenceId === props.caseId && !command.busy.value) {
      if (notice.type === 'ASSISTED_BOOKING_DRAFT_PROPOSED') wantedId.value = null;
      void load();
    }
  },
  onSupportChatDraft(event) {
    if (event.caseId === props.caseId && !command.busy.value) void load();
  },
});
onUnmounted(stopNotices);

watch(() => props.caseId, () => {
  command.reset();
  actionError.value = '';
  actionNotice.value = '';
  retryKey.value = null;
  declineOpen.value = false;
  reviewOpen.value = false;
  changedLines.value = null;
  wantedId.value = null;
  resetEdit();
  guarantee.reset();
  stale.value = false;
  state.value = 'loading';
  void load();
}, { immediate: true });

const busy = computed(() => command.busy.value);
const pending = computed(() => draft.value?.status === 'PENDING');
/** The quote to confirm: the newer one from a refused accept, else the one recomputed when read. */
const shownQuote = computed<AssistedQuote | null>(() => freshQuote.value?.quote ?? edited.value?.preview.quote ?? (pending.value ? draft.value?.currentQuote ?? null : draft.value?.quote ?? null));
const version = computed(() => freshQuote.value?.version ?? draft.value?.version ?? 0);
const problems = computed(() => {
  const availability = edited.value?.preview.availability ?? draft.value?.availability;
  return pending.value && availability ? availabilityProblems(availability, 'customer') : [];
});
/** Only a single-device draft can be changed here; a visit with several devices is confirmed or declined as it is. */
const editable = computed(() => pending.value && draft.value?.kind === 'booking' && !!draft.value.booking && !!draft.value.capabilities.canAccept);
/** What would be confirmed: the customer's version, else FixHome's. */
const shownBooking = computed(() => edited.value?.request.data ?? draft.value?.booking ?? null);
const shownAddress = computed(() => (edited.value ? edited.value.address : draft.value?.address ?? null));
const shownSchedule = computed(() => shownBooking.value ?? { date: draft.value?.date ?? null, slot: draft.value?.slot ?? null });
const shownDevice = computed(() => [shownBooking.value?.deviceAttributes?.brand, deviceFactsText(shownBooking.value?.deviceAttributes)].filter(Boolean).join(' · '));
const priceChanged = computed(() => pending.value && !edited.value && (!!freshQuote.value || !!draft.value?.quoteChanged));
const acceptBlock = computed(() => {
  if (!pending.value) return '';
  if (!shownQuote.value) return 'Chưa tính được giá hiện tại. Thử tải lại sau ít phút.';
  if (!edited.value && draft.value?.address?.areaPaused) return 'Khu vực của địa chỉ này đang tạm dừng nhận đơn mới.';
  if (problems.value.length) return problems.value[0];
  if (editable.value && needsDescription(shownQuote.value, shownBooking.value?.description)) return 'Dịch vụ này thợ báo giá tại nhà. Bấm Chỉnh sửa để mô tả tình trạng máy trước khi đặt.';
  return '';
});
const canAccept = computed(() => !!draft.value?.capabilities.canAccept && !acceptBlock.value && !busy.value && !stale.value);
/** The review opens even when the draft cannot be booked as it is, if a change can put it right. */
const canReview = computed(() => !!draft.value?.capabilities.canAccept && !busy.value && !stale.value && (!acceptBlock.value || editable.value));
const canDecline = computed(() => !!draft.value?.capabilities.canDecline && !busy.value && !stale.value);
const noteTooLong = computed(() => declineNote.value.trim().length > NOTE_MAX);

function failureText(failure: unknown): string {
  const result = assistedDraftFailure(failure);
  switch (result.kind) {
    case 'quote_changed': return 'Giá vừa thay đổi. Xem giá mới bên trên rồi bấm “Xác nhận với giá mới”.';
    case 'unavailable': return 'Đơn nháp đã hết hạn hoặc không còn hiệu lực. Bạn có thể nhắn FixHome trong yêu cầu hỗ trợ.';
    case 'command_reused': return 'Yêu cầu này đã được gửi với nội dung khác. Tải lại rồi thử lại.';
    case 'rate_limited': return 'Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.';
    case 'area_paused': return 'Khu vực của địa chỉ này đang tạm dừng nhận đơn mới. Bấm Chỉnh sửa để chọn địa chỉ khác.';
    case 'forbidden': return 'Tài khoản của bạn không thực hiện được thao tác này.';
    case 'busy':
    case 'retryable': return 'Chưa nhận được phản hồi. Bấm Gửi lại, hệ thống không tạo trùng.';
    case 'invalid': return userFacingError(failure, 'Chưa gửi được. Kiểm tra lại rồi thử lại.');
    default: return 'Đơn nháp vừa thay đổi. Đã tải lại, xem lại trước khi tiếp tục.';
  }
}

async function send<T>(key: string, fingerprint: string, action: (operationKey: string) => Promise<T>): Promise<T | null> {
  actionError.value = '';
  actionNotice.value = '';
  let raw: unknown = null;
  const result = await command.run(fingerprint, async (operationKey) => {
    try {
      return await action(operationKey);
    } catch (failure) {
      raw = failure;
      throw failure;
    }
  });
  if (!result.ok && result.failure === 'busy') return null;
  if (!result.ok && result.failure === 'blocked') {
    actionError.value = 'Yêu cầu này đã được gửi với nội dung khác. Tải lại rồi thử lại.';
    return null;
  }
  if (result.ok) {
    retryKey.value = null;
    return result.value;
  }
  // Refused only because of the guarantee: nothing was booked, the notice is on the choice itself.
  if (raw && guarantee.handleError(raw)) return null;
  const failure = raw ? assistedDraftFailure(raw) : { kind: 'invalid' as const };
  actionError.value = raw ? failureText(raw) : 'Chưa gửi được. Kiểm tra lại rồi thử lại.';
  retryKey.value = failure.kind === 'busy' || failure.kind === 'retryable' || failure.kind === 'rate_limited' ? key : null;
  if (failure.kind === 'quote_changed') {
    const before = shownQuote.value;
    if (failure.quote) freshQuote.value = { quote: failure.quote, version: failure.version ?? version.value };
    else {
      // No new price came with the refusal: an edited request would be refused again with the old one.
      edited.value = null;
      await load();
    }
    changedLines.value = shownQuote.value ? changedQuoteLines(before, shownQuote.value) : [];
  } else if (['unavailable', 'version_changed', 'conflict', 'not_found'].includes(failure.kind)) {
    await load();
  }
  return null;
}

/** Opens on the draft of the chat card when one is given; without it, the newest draft of the case. */
async function pick(draftId?: string) {
  if (draftId && draftId !== draft.value?.id) {
    wantedId.value = draftId;
    draft.value = null;
    resetEdit();
    await load();
  }
}

/** "Đặt dịch vụ": the review reads the draft fresh first, like the mobile confirmation screen. */
async function openReview(draftId?: string) {
  if (busy.value || reviewLoading.value) return;
  if (!draftId && !canReview.value) return;
  actionError.value = '';
  actionNotice.value = '';
  editError.value = '';
  editNotice.value = '';
  changedLines.value = null;
  editing.value = false;
  reviewOpen.value = true;
  reviewLoading.value = true;
  guarantee.reset();
  void guarantee.load();
  if (draftId && draftId !== draft.value?.id) await pick(draftId);
  else await load();
  reviewLoading.value = false;
  if (pending.value) return;
  reviewOpen.value = false;
  if (draft.value?.status === 'ACCEPTED') actionNotice.value = 'Đơn này đã được đặt.';
  else actionError.value = draft.value ? endedText.value : 'Chưa tải được đơn nháp. Thử lại sau ít phút.';
  emit('changed');
}

function closeReview() {
  if (busy.value || previewing.value) return;
  if (editing.value) editing.value = false;
  else reviewOpen.value = false;
}

function startEdit() {
  const row = draft.value;
  if (!row || !editable.value || busy.value || reviewLoading.value) return;
  editingVersion = `${row.id}:${row.version}`;
  editError.value = '';
  editNotice.value = '';
  actionError.value = '';
  editValue.value = null;
  editing.value = true;
}

/** Back to what FixHome prepared. */
function dropEdit() {
  if (busy.value) return;
  resetEdit();
  freshQuote.value = null;
  changedLines.value = null;
  actionError.value = '';
  retryKey.value = null;
}

/** "Xem giá": the server prices the edited content; nothing is booked and nothing is kept until it answers. */
async function previewEdit() {
  const row = draft.value;
  const next = editValue.value;
  if (!row?.booking || !next || previewing.value) return;
  const at = editingVersion;
  editError.value = '';
  if (sameAssistedRequest(next.request, { kind: 'booking', data: row.booking })) {
    dropEdit();
    return;
  }
  previewing.value = true;
  try {
    const preview = await assistedBookingDraftsApi.previewMine(row.id, next.request);
    // The draft moved on, or the customer changed something meanwhile: this price belongs to nothing on screen.
    if (!editing.value || at !== editingVersion) return;
    if (next !== editValue.value) {
      editError.value = 'Nội dung vừa thay đổi. Bấm Xem giá lần nữa.';
      return;
    }
    const blocked = availabilityProblems(preview.availability, 'customer');
    if (needsDescription(preview.quote, next.request.data.description)) blocked.push('Dịch vụ này thợ báo giá tại nhà. Mô tả tình trạng máy trước khi đặt.');
    if (blocked.length) {
      editError.value = blocked.join(' ');
      return;
    }
    edited.value = { draftId: row.id, version: row.version, request: next.request, preview, address: next.address };
    retryKey.value = null;
    actionError.value = '';
    freshQuote.value = null;
    changedLines.value = null;
    editing.value = false;
  } catch (failure) {
    if (!editing.value || at !== editingVersion) return;
    const kind = assistedDraftFailure(failure).kind;
    if (kind === 'unavailable' || kind === 'not_found' || kind === 'version_changed') {
      actionError.value = failureText(failure);
      await load();
      emit('changed');
      return;
    }
    editError.value = kind === 'rate_limited' ? 'Bạn thao tác hơi nhanh. Đợi một chút rồi xem giá lại.'
      : userFacingError(failure, 'Chưa xem được giá. Kiểm tra lại nội dung rồi thử lại.');
  } finally {
    previewing.value = false;
  }
}

const reviewConfirmText = computed(() => {
  if (editing.value) return 'Xem giá';
  if (changedLines.value) return 'Xác nhận với giá mới';
  return retryKey.value === `accept:${draft.value?.id}` ? 'Gửi lại' : 'Xác nhận đặt dịch vụ';
});
const reviewConfirmDisabled = computed(() => (editing.value ? !editValue.value || previewing.value
  : !canAccept.value || reviewLoading.value || guarantee.blocksSubmit.value));

// The buttons are at the end of a long box: what they bring (the form, the new price, the notice of a changed one)
// starts at its top, so the box goes back there instead of staying where the button was.
const reviewBody = useTemplateRef<HTMLElement>('review-body');
watch([editing, changedLines], () => {
  const box = reviewBody.value?.closest('[role="dialog"]');
  if (box) box.scrollTop = 0;
}, { flush: 'post' });

async function accept() {
  const row = draft.value;
  const quote = shownQuote.value;
  if (!row || !quote || !canAccept.value || reviewLoading.value || guarantee.blocksSubmit.value) return;
  const consent = guarantee.payload();
  const expectedVersion = version.value;
  const request = edited.value?.request;
  // The same content sent again keeps its operationKey, so one confirmation never books twice; any change takes a new one.
  const fingerprint = `accept:${row.id}:${expectedVersion}:${quote.fingerprint}:${consent.guaranteeConsent?.policyVersion ?? ''}:${request ? JSON.stringify(request) : ''}`;
  const receipt = await send(`accept:${row.id}`, fingerprint,
    (operationKey) => assistedBookingDraftsApi.accept(row.id, { operationKey, expectedVersion, quoteFingerprint: quote.fingerprint, ...(request ? { request } : {}), ...consent }));
  if (!receipt) {
    if (pending.value) return;
    reviewOpen.value = false;
    // An earlier press got through although its answer was lost: it is booked, not refused.
    if (draft.value?.status === 'ACCEPTED') {
      actionError.value = '';
      actionNotice.value = 'Đơn này đã được đặt.';
    }
    emit('changed');
    return;
  }
  reviewOpen.value = false;
  resetEdit();
  const booking = customerDraftBookingPath(receipt);
  if (booking) await router.push(booking);
  else {
    await load();
    emit('changed');
  }
}

function onReviewConfirm() {
  if (editing.value) void previewEdit();
  else void accept();
}

async function openDecline(draftId?: string) {
  if (busy.value) return;
  actionError.value = '';
  actionNotice.value = '';
  await pick(draftId);
  if (!canDecline.value) {
    if (draftId) actionError.value = draft.value && !pending.value ? endedText.value : 'Chưa tải được đơn nháp. Thử lại sau ít phút.';
    return;
  }
  declineNote.value = '';
  declineOpen.value = true;
}

async function decline() {
  const row = draft.value;
  if (!row || !row.capabilities.canDecline || noteTooLong.value) return;
  const note = declineNote.value.trim();
  const expectedVersion = version.value;
  const receipt = await send(`decline:${row.id}`, `decline:${row.id}:${expectedVersion}:${note}`,
    (operationKey) => assistedBookingDraftsApi.decline(row.id, { operationKey, expectedVersion, ...(note ? { note } : {}) }));
  if (receipt || !retryKey.value) declineOpen.value = false;
  if (receipt) {
    actionNotice.value = 'Đã gửi phản hồi cho FixHome. Không có lịch nào được tạo.';
    await load();
    emit('changed');
  }
}

const endedText = computed(() => {
  const row = draft.value;
  if (!row) return '';
  switch (row.status) {
    case 'DECLINED': return row.declineNote ? `Bạn đã từ chối. Ghi chú: ${row.declineNote}` : 'Bạn đã từ chối đơn nháp này.';
    case 'WITHDRAWN': return 'FixHome đã rút đơn nháp này. Không có lịch nào được tạo.';
    case 'EXPIRED': return 'Đơn nháp đã hết hạn. Liên hệ FixHome nếu bạn vẫn cần đặt lịch.';
    case 'INVALIDATED': return `Đơn nháp không còn hiệu lực: ${invalidatedReasonLabel(row.invalidatedReason).toLowerCase()}.`;
    default: return '';
  }
});

defineExpose({ openReview, openDecline, load });
</script>

<template>
  <section v-if="state === 'loading' && !compact" class="shrink-0 space-y-2 rounded-[var(--radius-sm)] border border-ink-200 p-3" aria-busy="true" data-testid="assisted-card-loading">
    <span class="sr-only">Đang tải đơn nháp…</span>
    <FhSkeleton width="60%" height="14px" />
    <FhSkeleton width="90%" height="12px" />
  </section>

  <section v-else-if="state === 'error' && !compact" class="shrink-0 rounded-[var(--radius-sm)] border border-ink-200 p-3 text-sm text-ink-700" role="alert" data-testid="assisted-card-error">
    <p>Chưa tải được đơn nháp từ FixHome.</p>
    <FhButton size="sm" variant="secondary" class="mt-2" @click="load()">Thử lại</FhButton>
  </section>

  <section v-else-if="state === 'ok' && draft && !compact" class="shrink-0 space-y-2 rounded-[var(--radius-sm)] border border-brand-200 bg-brand-50/40 p-3 text-sm text-ink-800"
    :aria-labelledby="`${uid}-title`" :aria-busy="busy" data-testid="assisted-card" :data-status="draft.status">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <h3 :id="`${uid}-title`" class="flex min-w-0 items-center gap-2 font-semibold text-ink-900">
        <CalendarCheck :size="16" class="shrink-0 text-brand-600" aria-hidden="true" />Đơn nháp từ FixHome
      </h3>
      <FhStatusPill :status="DRAFT_PILL_STATUS[draft.status]" :label="CUSTOMER_DRAFT_STATUS_LABELS[draft.status]" />
    </div>
    <ul v-if="shownQuote" class="space-y-0.5" data-testid="assisted-card-lines">
      <li v-for="line in shownQuote.lines" :key="`${line.serviceId}:${line.variantCode}`" class="font-num">{{ quoteLineText(line) }}</li>
    </ul>
    <p>
      {{ draftScheduleLabel(draft) }} · {{ shortAddress(draft.address) }}<template v-if="draft.proposedByName"> · Soạn bởi: {{ draft.proposedByName }}</template>
    </p>
    <p v-if="draft.contextNote" class="[overflow-wrap:anywhere]">Lời nhắn: “{{ draft.contextNote }}”</p>
    <p v-if="priceChanged" role="status" class="rounded-[var(--radius-sm)] bg-warning-50 px-2 py-1 text-warning-900" data-testid="assisted-card-price-changed">
      Giá đã thay đổi so với lúc FixHome gửi. Xem giá mới trước khi xác nhận.
    </p>
    <p v-if="pending && draft.expiresAt" class="text-xs text-ink-600">Hết hạn lúc <time class="font-num" :datetime="draft.expiresAt">{{ formatDateTimeVN(draft.expiresAt) }}</time></p>
    <p v-if="acceptBlock" class="text-sm text-danger-700" data-testid="assisted-card-blocked">{{ acceptBlock }}</p>
    <p v-if="stale" role="alert" class="text-sm text-danger-700" data-testid="assisted-card-stale">
      Chưa cập nhật được. Đang hiện nội dung lần đọc trước.
      <button type="button" class="ml-1 font-semibold text-brand-700 underline" @click="load()">Thử lại</button>
    </p>

    <template v-if="pending && (draft.capabilities.canAccept || draft.capabilities.canDecline)">
      <p class="text-xs text-ink-600">
        Chưa tạo đơn cho đến khi bạn xác nhận.
        {{ editable ? 'Bấm Đặt dịch vụ để xem lại, đổi địa chỉ, lịch hoặc số lượng nếu cần.' : 'Muốn đổi lịch hay dịch vụ? Chọn Từ chối kèm ghi chú để FixHome soạn lại.' }}
      </p>
      <div class="flex flex-col gap-2 sm:flex-row">
        <FhButton v-if="draft.capabilities.canAccept" class="w-full sm:w-auto" :disabled="!canReview"
          data-testid="assisted-card-accept" @click="openReview()">Đặt dịch vụ</FhButton>
        <FhButton v-if="draft.capabilities.canDecline" variant="secondary" class="w-full sm:w-auto" :disabled="!canDecline"
          data-testid="assisted-card-decline" @click="openDecline()">Từ chối kèm ghi chú</FhButton>
      </div>
    </template>

    <p v-if="draft.status === 'ACCEPTED'" data-testid="assisted-card-accepted">
      Đã đặt lịch.
      <router-link v-if="customerDraftBookingPath(draft)" :to="customerDraftBookingPath(draft)!" class="inline-flex min-h-11 items-center font-semibold text-brand-700 underline">Xem yêu cầu đặt lịch</router-link>
    </p>
    <p v-else-if="endedText" class="text-ink-700 [overflow-wrap:anywhere]" data-testid="assisted-card-ended">{{ endedText }}</p>

    <p v-if="actionNotice" role="status" class="text-success-700" data-testid="assisted-card-notice">{{ actionNotice }}</p>
    <p v-if="actionError" role="alert" class="text-danger-700" data-testid="assisted-card-error-text">{{ actionError }}</p>

  </section>

  <!-- The chat shows the card: only what the actions answered, then the dialogs. -->
  <div v-else-if="compact && (actionNotice || actionError || stale)" class="shrink-0 space-y-1 text-sm" data-testid="assisted-card-compact">
    <p v-if="actionNotice" role="status" class="text-success-700" data-testid="assisted-card-notice">{{ actionNotice }}</p>
    <p v-if="actionError" role="alert" class="text-danger-700" data-testid="assisted-card-error-text">{{ actionError }}</p>
    <p v-else-if="stale" role="alert" class="text-danger-700">
      Chưa cập nhật được đơn nháp.
      <button type="button" class="ml-1 min-h-11 font-semibold text-brand-700 underline" @click="load()">Thử lại</button>
    </p>
  </div>

  <FhConfirmDialog
    :open="reviewOpen"
    wide
    :loading="busy || previewing"
    :danger="false"
    :title="editing ? 'Chỉnh sửa đơn nháp' : 'Đơn nháp từ FixHome'"
    :consequence="editing ? 'Sửa xong, bấm “Xem giá” để xem giá mới. Chưa tạo đơn cho đến khi bạn xác nhận.'
      : `Chưa tạo đơn cho đến khi bạn xác nhận. Chưa thu tiền, chưa giao thợ. Bấm “${reviewConfirmText}” để đặt theo nội dung dưới đây.`"
    :confirm-text="reviewConfirmText"
    :cancel-text="editing ? 'Bỏ sửa' : 'Quay lại'"
    :confirm-disabled="reviewConfirmDisabled"
    @confirm="onReviewConfirm"
    @cancel="closeReview"
  >
    <div v-if="editing && draft && shownBooking" ref="review-body" class="space-y-3" data-testid="assisted-review-edit">
      <AssistedDraftEditForm :key="`${draft.id}:${draft.version}`" :initial="shownBooking" :current-address="draft.address" :disabled="previewing" @change="editValue = $event" />
      <p v-if="editError" role="alert" class="text-sm text-danger-700" data-testid="assisted-edit-error">{{ editError }}</p>
    </div>
    <div v-else ref="review-body" class="space-y-2 text-sm text-ink-800" :aria-busy="reviewLoading" data-testid="assisted-review">
      <p v-if="editNotice" role="status" class="rounded-[var(--radius-sm)] bg-warning-50 px-2 py-1 text-warning-900" data-testid="assisted-review-edit-notice">{{ editNotice }}</p>
      <div v-if="changedLines" role="status" class="rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 p-2.5 text-warning-900" data-testid="assisted-review-changed">
        <p class="font-medium">Giá đã thay đổi. Chưa đặt lịch; hãy xem giá mới và xác nhận lại.</p>
        <ul v-if="changedLines.length" class="mt-1 space-y-0.5">
          <li v-for="line in changedLines" :key="line.name" class="font-num">{{ line.name }}: {{ line.from }} → {{ line.to }}</li>
        </ul>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="font-semibold text-ink-900">Nội dung đơn nháp</h4>
        <FhButton v-if="editable && !reviewLoading" size="sm" variant="secondary" :disabled="busy || stale" data-testid="assisted-review-edit-open" @click="startEdit">Chỉnh sửa</FhButton>
      </div>
      <p v-if="edited" class="flex flex-wrap items-center gap-x-2 text-ink-700" data-testid="assisted-review-edited">
        Đây là nội dung bạn đã sửa.
        <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 underline disabled:opacity-60" :disabled="busy" data-testid="assisted-review-edit-drop" @click="dropEdit">Dùng lại nội dung ban đầu</button>
      </p>
      <p v-if="reviewLoading || !draft" class="text-ink-600">Đang tải đơn nháp…</p>
      <template v-else>
        <ul v-if="shownQuote" class="space-y-1" data-testid="assisted-review-lines">
          <li v-for="line in shownQuote.lines" :key="`${line.serviceId}:${line.variantCode}`" class="flex flex-wrap justify-between gap-x-3">
            <span>{{ customerLineName(line) }}</span><span class="font-num whitespace-nowrap">{{ customerLineValue(line) }}</span>
          </li>
        </ul>
        <p v-if="draft.kind === 'visit_group'" data-testid="assisted-review-visit">Đặt nhiều thiết bị{{ draft.itemCount ? ` (${draft.itemCount} thiết bị)` : '' }}</p>
        <p data-testid="assisted-review-schedule">Lịch: {{ customerScheduleText(shownSchedule) }}</p>
        <p v-if="fullAddress(shownAddress)" class="[overflow-wrap:anywhere]" data-testid="assisted-review-address">Địa chỉ: {{ fullAddress(shownAddress) }}</p>
        <p v-if="shownDevice" data-testid="assisted-review-device">Máy: {{ shownDevice }}</p>
        <p v-if="shownBooking?.description" class="[overflow-wrap:anywhere]" data-testid="assisted-review-description">Tình trạng: {{ shownBooking.description }}</p>
        <p v-if="shownBooking?.customerNote" class="[overflow-wrap:anywhere]" data-testid="assisted-review-note">Ghi chú cho thợ: {{ shownBooking.customerNote }}</p>
        <p v-if="draft.contextNote" class="[overflow-wrap:anywhere]">Lời nhắn của FixHome: {{ draft.contextNote }}</p>
        <p v-if="draft.expiresAt" class="text-xs text-ink-600">Hết hạn lúc <time class="font-num" :datetime="draft.expiresAt">{{ formatDateTimeVN(draft.expiresAt) }}</time></p>
        <p v-if="guarantee.contactNotice.value" class="text-xs leading-relaxed text-ink-600" data-testid="booking-contact-note">Kỹ thuật viên được mời có thể gọi hoặc nhắn tin để xác nhận lịch với bạn.</p>
        <BookingGuaranteeChoice :state="guarantee" :disabled="busy" />
      </template>
      <p v-if="stale" role="alert" class="text-danger-700">Chưa cập nhật được. Đang hiện nội dung lần đọc trước.</p>
      <p v-if="acceptBlock && !reviewLoading" class="text-danger-700" data-testid="assisted-review-blocked">{{ acceptBlock }}</p>
      <p v-if="actionError" role="alert" class="text-danger-700" data-testid="assisted-review-error">{{ actionError }}</p>
    </div>
  </FhConfirmDialog>

  <FhConfirmDialog
    :open="declineOpen"
    :loading="busy"
    :danger="false"
    title="Từ chối đơn nháp này?"
    consequence="Không có lịch nào được tạo. FixHome sẽ đọc ghi chú của bạn để soạn lại nếu cần."
    :confirm-text="retryKey === `decline:${draft?.id}` ? 'Gửi lại' : 'Gửi từ chối'"
    cancel-text="Quay lại"
    :confirm-disabled="noteTooLong"
    @confirm="decline"
    @cancel="() => { if (!busy) declineOpen = false; }"
  >
    <label class="mt-3 flex flex-col gap-1.5 text-sm font-medium text-ink-700">
      Ghi chú cho FixHome (không bắt buộc, tối đa 500 ký tự)
      <textarea v-model="declineNote" rows="3" maxlength="500" class="w-full rounded-xl border border-ink-300 p-3 text-sm font-normal"
        :aria-invalid="noteTooLong" data-testid="assisted-card-decline-note" />
    </label>
  </FhConfirmDialog>
</template>
