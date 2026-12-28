<script setup lang="ts">
// D2 (Backend cf443ad): the customer's side of a booking draft FixHome prepared on one of their support cases
// ("Đơn nháp từ FixHome"). The newest draft of the case is shown; while it waits, the customer confirms it with the
// current quote they see ("Xác nhận đặt dịch vụ"), or declines it with an optional note. Buttons follow only the
// capabilities the server returns. A confirmed draft opens the new booking.
// Mobile parity (24/12/2026): "Đặt dịch vụ" opens a review read fresh (full content, "Chưa tạo đơn…"), a changed
// price lists each line old → new, a draft notice for this case reads the card again, and a failed re-read keeps the
// last content with the actions locked.
// PO 27/12/2026: a one-device draft opens the booking form itself, filled in, where the customer changes what they need
// and confirms. Only a visit with several devices is still reviewed here, as it is. When the chat already shows the
// draft (`compact`), only the dialogs and their messages live here; the chat card opens them.
import { computed, onUnmounted, ref, useId, useTemplateRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { CalendarCheck } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import FhSkeleton from '../FhSkeleton.vue';
import FhStatusPill from '../FhStatusPill.vue';
import { getHttpStatus } from '../../api/client';
import {
  assistedBookingDraftsApi,
  assistedDraftFailure,
  type AssistedConsent,
  type AssistedQuote,
  type MyAssistedDraft,
} from '../../api/assisted-booking-drafts.api';
import BookingGuaranteeChoice from '../booking/BookingGuaranteeChoice.vue';
import InspectionFeeConsent from '../booking/InspectionFeeConsent.vue';
import { useBookingGuarantee } from '../../composables/useBookingGuarantee';
import { useInspectionFeeConsent } from '../../composables/useInspectionFeeConsent';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { chatSocketService, type NotificationNewEvent } from '../../services/chat-socket.service';
import { assistedDraftBookingPath } from '../../utils/booking-form-key';
import { formatDateTimeVN } from '../../utils/formatters';
import { userFacingError } from '../../utils/user-facing-error';
import {
  CUSTOMER_DRAFT_STATUS_LABELS,
  DRAFT_PILL_STATUS,
  availabilityProblems,
  changedQuoteLines,
  customerDraftBookingPath,
  customerDraftEndedText,
  customerLineName,
  customerLineValue,
  customerScheduleText,
  draftScheduleLabel,
  fullAddress,
  quoteLineText,
  quoteMayNeedInspection,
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
/** Lines whose price changed when an accept was refused for a new quote; null before any such refusal. */
const changedLines = ref<{ name: string; from: string; to: string }[] | null>(null);
/** Optional guarantee: only the customer chooses it, here in the review. */
const guarantee = useBookingGuarantee({ returnPath: () => `/app/messages?tab=support&caseId=${encodeURIComponent(props.caseId)}` });
let run = 0;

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
    if (detail.status !== 'PENDING') reviewOpen.value = false;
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
  guarantee.reset();
  stale.value = false;
  state.value = 'loading';
  void load();
}, { immediate: true });

const busy = computed(() => command.busy.value);
const pending = computed(() => draft.value?.status === 'PENDING');
/** The quote to confirm: the newer one from a refused accept, else the one recomputed when read. */
const shownQuote = computed<AssistedQuote | null>(() => freshQuote.value?.quote ?? (pending.value ? draft.value?.currentQuote ?? null : draft.value?.quote ?? null));
const version = computed(() => freshQuote.value?.version ?? draft.value?.version ?? 0);
/** One consent for the whole visit, given by the customer in the review; another draft or version asks again. */
const inspection = useInspectionFeeConsent({
  needed: () => quoteMayNeedInspection(shownQuote.value),
  waived: () => !!guarantee.payload().guaranteeConsent,
});
watch([() => draft.value?.id, version], () => inspection.reset());
const problems = computed(() => {
  const availability = draft.value?.availability;
  return pending.value && availability ? availabilityProblems(availability, 'customer') : [];
});
/** One device: booked through the booking form, where everything the customer may change is. */
const opensForm = computed(() => pending.value && draft.value?.kind === 'booking' && !!draft.value.booking && !!draft.value.capabilities.canAccept);
const priceChanged = computed(() => pending.value && (!!freshQuote.value || !!draft.value?.quoteChanged));
const acceptBlock = computed(() => {
  if (!pending.value) return '';
  if (!shownQuote.value) return 'Chưa tính được giá hiện tại. Thử tải lại sau ít phút.';
  if (draft.value?.address?.areaPaused) return 'Khu vực của địa chỉ này đang tạm dừng nhận đơn mới.';
  if (problems.value.length) return problems.value[0];
  return '';
});
const canAccept = computed(() => !!draft.value?.capabilities.canAccept && !acceptBlock.value && !busy.value && !stale.value);
/** The form opens even when the draft cannot be booked as it is: the customer can put it right there. */
const canReview = computed(() => !!draft.value?.capabilities.canAccept && !busy.value && !stale.value && (!acceptBlock.value || opensForm.value));
const canDecline = computed(() => !!draft.value?.capabilities.canDecline && !busy.value && !stale.value);
const noteTooLong = computed(() => declineNote.value.trim().length > NOTE_MAX);

function failureText(failure: unknown): string {
  const result = assistedDraftFailure(failure);
  switch (result.kind) {
    case 'quote_changed': return 'Giá vừa thay đổi. Xem giá mới bên trên rồi bấm “Xác nhận với giá mới”.';
    case 'unavailable': return 'Đơn nháp đã hết hạn hoặc không còn hiệu lực. Bạn có thể nhắn FixHome trong yêu cầu hỗ trợ.';
    case 'command_reused': return 'Yêu cầu này đã được gửi với nội dung khác. Tải lại rồi thử lại.';
    case 'rate_limited': return 'Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.';
    case 'area_paused': return 'Khu vực của địa chỉ này đang tạm dừng nhận đơn mới.';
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
  // Refused only for the inspection fee: nothing was booked, the draft still waits and the terms ask again.
  if (raw && inspection.handleError(raw)) {
    retryKey.value = null;
    return null;
  }
  // Refused only because of the guarantee: nothing was booked, the notice is on the choice itself.
  if (raw && guarantee.handleError(raw)) return null;
  const failure = raw ? assistedDraftFailure(raw) : { kind: 'invalid' as const };
  actionError.value = raw ? failureText(raw) : 'Chưa gửi được. Kiểm tra lại rồi thử lại.';
  retryKey.value = failure.kind === 'busy' || failure.kind === 'retryable' || failure.kind === 'rate_limited' ? key : null;
  if (failure.kind === 'quote_changed') {
    const before = shownQuote.value;
    if (failure.quote) freshQuote.value = { quote: failure.quote, version: failure.version ?? version.value };
    else await load();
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
    await load();
  }
}

/** "Đặt dịch vụ": the booking form, which reads the draft itself; a visit with several devices is read fresh and reviewed here. */
async function openReview(draftId?: string) {
  if (busy.value || reviewLoading.value) return;
  if (!draftId && !canReview.value) return;
  actionError.value = '';
  actionNotice.value = '';
  changedLines.value = null;
  reviewLoading.value = true;
  // Which kind it is has to be known first; the draft on screen usually is the one picked.
  if (draftId && draftId !== draft.value?.id) await pick(draftId);
  else if (!opensForm.value) {
    reviewOpen.value = pending.value;
    await load();
  }
  reviewLoading.value = false;
  if (opensForm.value) {
    reviewOpen.value = false;
    await router.push(assistedDraftBookingPath(draft.value!.id));
    return;
  }
  if (pending.value) {
    reviewOpen.value = true;
    guarantee.reset();
    void guarantee.load();
    inspection.reset();
    void inspection.load();
    return;
  }
  if (draft.value?.status === 'ACCEPTED') actionNotice.value = 'Đơn này đã được đặt.';
  else actionError.value = draft.value ? endedText.value : 'Chưa tải được đơn nháp. Thử lại sau ít phút.';
  emit('changed');
}

function closeReview() {
  if (!busy.value) reviewOpen.value = false;
}

const reviewConfirmText = computed(() => {
  if (changedLines.value) return 'Xác nhận với giá mới';
  return retryKey.value === `accept:${draft.value?.id}` ? 'Gửi lại' : 'Xác nhận đặt dịch vụ';
});
const reviewConfirmDisabled = computed(() => !canAccept.value || reviewLoading.value || inspection.blocksSubmit.value || guarantee.blocksSubmit.value);

// The buttons are at the end of a long box: the notice of a changed price
// starts at its top, so the box goes back there instead of staying where the button was.
const reviewBody = useTemplateRef<HTMLElement>('review-body');
watch(changedLines, () => {
  const box = reviewBody.value?.closest('[role="dialog"]');
  if (box) box.scrollTop = 0;
}, { flush: 'post' });

async function accept() {
  const row = draft.value;
  const quote = shownQuote.value;
  if (!row || !quote || !canAccept.value || reviewLoading.value || inspection.blocksSubmit.value || guarantee.blocksSubmit.value) return;
  const consent: AssistedConsent = { ...inspection.payload(), ...guarantee.payload() };
  const expectedVersion = version.value;
  // The same content sent again keeps its operationKey, so one confirmation never books twice; any change takes a new one.
  const fingerprint = `accept:${row.id}:${expectedVersion}:${quote.fingerprint}:${consent.guaranteeConsent?.policyVersion ?? ''}:${consent.inspectionFeeConsent?.policyVersion ?? ''}`;
  const receipt = await send(`accept:${row.id}`, fingerprint,
    (operationKey) => assistedBookingDraftsApi.accept(row.id, { operationKey, expectedVersion, quoteFingerprint: quote.fingerprint, ...consent }));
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
  const booking = customerDraftBookingPath(receipt);
  if (booking) await router.push(booking);
  else {
    await load();
    emit('changed');
  }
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

const endedText = computed(() => (draft.value ? customerDraftEndedText(draft.value) : ''));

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
        {{ opensForm ? 'Bấm Đặt dịch vụ để xem lại, đổi địa chỉ, lịch hoặc số lượng nếu cần.' : 'Muốn đổi lịch hay dịch vụ? Chọn Từ chối kèm ghi chú để FixHome soạn lại.' }}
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
    :loading="busy"
    :danger="false"
    title="Đơn nháp từ FixHome"
    :consequence="`Chưa tạo đơn cho đến khi bạn xác nhận. Chưa thu tiền, chưa giao thợ. Bấm “${reviewConfirmText}” để đặt theo nội dung dưới đây.`"
    :confirm-text="reviewConfirmText"
    cancel-text="Quay lại"
    :confirm-disabled="reviewConfirmDisabled"
    @confirm="accept"
    @cancel="closeReview"
  >
    <div ref="review-body" class="space-y-2 text-sm text-ink-800" :aria-busy="reviewLoading" data-testid="assisted-review">
      <div v-if="changedLines" role="status" class="rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 p-2.5 text-warning-900" data-testid="assisted-review-changed">
        <p class="font-medium">Giá đã thay đổi. Chưa đặt lịch; hãy xem giá mới và xác nhận lại.</p>
        <ul v-if="changedLines.length" class="mt-1 space-y-0.5">
          <li v-for="line in changedLines" :key="line.name" class="font-num">{{ line.name }}: {{ line.from }} → {{ line.to }}</li>
        </ul>
      </div>
      <h4 class="font-semibold text-ink-900">Nội dung đơn nháp</h4>
      <p v-if="reviewLoading || !draft" class="text-ink-600">Đang tải đơn nháp…</p>
      <template v-else>
        <ul v-if="shownQuote" class="space-y-1" data-testid="assisted-review-lines">
          <li v-for="line in shownQuote.lines" :key="`${line.serviceId}:${line.variantCode}`" class="flex flex-wrap justify-between gap-x-3">
            <span>{{ customerLineName(line) }}</span><span class="font-num whitespace-nowrap">{{ customerLineValue(line) }}</span>
          </li>
        </ul>
        <p v-if="draft.kind === 'visit_group'" data-testid="assisted-review-visit">Đặt nhiều thiết bị{{ draft.itemCount ? ` (${draft.itemCount} thiết bị)` : '' }}</p>
        <p data-testid="assisted-review-schedule">Lịch: {{ customerScheduleText(draft) }}</p>
        <p v-if="fullAddress(draft.address)" class="[overflow-wrap:anywhere]" data-testid="assisted-review-address">Địa chỉ: {{ fullAddress(draft.address) }}</p>
        <p v-if="draft.contextNote" class="[overflow-wrap:anywhere]">Lời nhắn của FixHome: {{ draft.contextNote }}</p>
        <p v-if="draft.expiresAt" class="text-xs text-ink-600">Hết hạn lúc <time class="font-num" :datetime="draft.expiresAt">{{ formatDateTimeVN(draft.expiresAt) }}</time></p>
        <InspectionFeeConsent :state="inspection" :disabled="busy" />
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
