import { computed, onScopeDispose, ref } from 'vue';
import { getHttpStatus } from '../api/client';
import {
  assistedBookingDraftsApi,
  assistedDraftFailure,
  sameAssistedRequest,
  type AssistedAvailability,
  type AssistedBookingData,
  type AssistedConsent,
  type AssistedQuote,
  type AssistedReceipt,
  type AssistedRequest,
  type MyAssistedDraft,
} from '../api/assisted-booking-drafts.api';
import { chatSocketService } from '../services/chat-socket.service';
import { availabilityProblems, changedQuoteLines } from '../utils/assisted-draft';
import { inspectionFeeError } from '../utils/inspection-fee';
import { userFacingError } from '../utils/user-facing-error';
import { useSupportCommand } from './useSupportCommand';

/** `several`: a visit with several devices, confirmed as it is from the support chat and not in the booking form. */
export type AssistedBookingView = 'loading' | 'open' | 'ended' | 'several' | 'missing' | 'error';

export type AssistedConfirmResult =
  | { kind: 'booked'; receipt: AssistedReceipt }
  /** Nothing was booked and the form stays; `error` lets the form handle what is its own (quota, area, guarantee, inspection fee). */
  | { kind: 'refused'; error: unknown }
  | { kind: 'busy' };

/**
 * The booking form filled from a draft FixHome prepared (PO 27/12/2026). The draft is read from the server, never from
 * the address bar, and the only thing this ever sends is the draft's own preview and accept: a draft is booked at most
 * once, whatever is reloaded, pressed twice or sent again. The same content keeps its operationKey.
 */
export function useAssistedDraftBooking(draftId: string, options: {
  /** The draft was read for the first time, or FixHome sent another version: fill the form from it. */
  onContent: (draft: MyAssistedDraft & { booking: AssistedBookingData }) => void;
}) {
  const command = useSupportCommand();
  const view = ref<AssistedBookingView>('loading');
  const draft = ref<MyAssistedDraft | null>(null);
  /** The price on screen: only its fingerprint can be confirmed. */
  const quote = ref<AssistedQuote | null>(null);
  const availability = ref<AssistedAvailability | null>(null);
  const pricing = ref(false);
  const priceError = ref('');
  /** Lines of a price refused at confirmation, old → new; null when none was. */
  const changedLines = ref<{ name: string; from: string; to: string }[] | null>(null);
  const error = ref('');
  /** The last confirmation got no answer: pressing again sends the same thing. */
  const retry = ref(false);
  const notice = ref('');
  let read = 0;
  let priceRun = 0;
  let filledVersion = 0;

  const problems = computed(() => (availability.value ? availabilityProblems(availability.value, 'customer') : []));
  /** The unchanged draft costs something else than when FixHome sent it. */
  const catalogChanges = computed(() => (draft.value?.quoteChanged && draft.value.currentQuote
    ? changedQuoteLines(draft.value.quote, draft.value.currentQuote) : []));

  function forgetPrice() {
    priceRun += 1;
    pricing.value = false;
    quote.value = null;
    availability.value = null;
    priceError.value = '';
    changedLines.value = null;
    error.value = '';
    retry.value = false;
  }

  async function load(): Promise<void> {
    const current = ++read;
    if (!draft.value) view.value = 'loading';
    try {
      const next = await assistedBookingDraftsApi.getMine(draftId);
      if (current !== read) return;
      draft.value = next;
      if (next.status !== 'PENDING' || !next.capabilities.canAccept) {
        view.value = 'ended';
        return;
      }
      const { booking } = next;
      if (next.kind !== 'booking' || !booking) {
        view.value = 'several';
        return;
      }
      view.value = 'open';
      if (next.version === filledVersion) return;
      if (filledVersion) notice.value = 'FixHome vừa cập nhật đơn nháp. Xem lại nội dung mới trước khi xác nhận.';
      filledVersion = next.version;
      forgetPrice();
      options.onContent({ ...next, booking });
    } catch (failure) {
      if (current !== read) return;
      const status = getHttpStatus(failure);
      if (status === 403 || status === 404) view.value = 'missing';
      // What the customer is filling in stays: the next confirmation is checked by the server anyway.
      else if (!draft.value) view.value = 'error';
    }
  }

  // Revised, withdrawn, or confirmed on another device while the form is open.
  onScopeDispose(chatSocketService.subscribe({
    onSupportChatDraft: (event) => {
      if (draft.value && event.caseId === draft.value.caseId && !command.busy.value) void load();
    },
  }));

  /** Reads the price and the checks of what would be confirmed; writes nothing. */
  async function price(request: AssistedRequest): Promise<void> {
    forgetPrice();
    const run = priceRun;
    pricing.value = true;
    try {
      const result = await assistedBookingDraftsApi.previewMine(draftId, request);
      if (run !== priceRun) return;
      quote.value = result.quote;
      availability.value = result.availability;
    } catch (failure) {
      if (run !== priceRun) return;
      const { kind } = assistedDraftFailure(failure);
      priceError.value = kind === 'rate_limited' ? 'Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.'
        : userFacingError(failure, 'Chưa tính được giá. Vui lòng thử lại.');
      if (kind === 'unavailable' || kind === 'not_found') await load();
    } finally {
      if (run === priceRun) pricing.value = false;
    }
  }

  async function confirm(request: AssistedRequest, consent: AssistedConsent): Promise<AssistedConfirmResult> {
    const row = draft.value;
    const seen = quote.value;
    if (!row?.booking || !seen || command.busy.value) return { kind: 'busy' };
    error.value = '';
    // Unchanged, the draft is confirmed as FixHome wrote it.
    const edited = sameAssistedRequest(request, { kind: 'booking', data: row.booking }) ? null : request;
    const expectedVersion = row.version;
    const content = JSON.stringify([row.id, expectedVersion, seen.fingerprint, consent.guaranteeConsent?.policyVersion ?? null,
      consent.inspectionFeeConsent?.policyVersion ?? null, edited]);
    let raw: unknown = null;
    const result = await command.run(content, async (operationKey) => {
      try {
        return await assistedBookingDraftsApi.accept(row.id, {
          operationKey, expectedVersion, quoteFingerprint: seen.fingerprint, ...(edited ? { request: edited } : {}), ...consent,
        });
      } catch (failure) {
        raw = failure;
        throw failure;
      }
    });
    if (result.ok) return { kind: 'booked', receipt: result.value };
    if (result.failure === 'busy') return { kind: 'busy' };
    retry.value = false;
    // The draft is still pending and nothing about it changed: the form shows the terms and asks again.
    if (inspectionFeeError(raw)) return { kind: 'refused', error: raw };
    const failure = raw ? assistedDraftFailure(raw) : { kind: 'command_reused' as const };
    switch (failure.kind) {
      case 'quote_changed':
        if (failure.quote) {
          changedLines.value = changedQuoteLines(seen, failure.quote);
          quote.value = failure.quote;
        } else {
          await price(request);
          changedLines.value = quote.value ? changedQuoteLines(seen, quote.value) : [];
        }
        break;
      case 'unavailable':
      case 'version_changed':
      case 'conflict':
      case 'not_found':
        // An earlier press may have got through although its answer was lost: the draft then reads as booked.
        await load();
        if (view.value === 'open' && filledVersion === expectedVersion) error.value = userFacingError(raw, 'Chưa đặt được lịch. Xem lại nội dung rồi thử lại.');
        break;
      case 'busy':
      case 'retryable':
        retry.value = true;
        error.value = 'Chưa nhận được phản hồi. Bấm Gửi lại, hệ thống không tạo trùng.';
        break;
      case 'rate_limited':
        error.value = 'Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.';
        break;
      case 'command_reused':
        error.value = 'Yêu cầu này đã được gửi với nội dung khác. Tải lại trang rồi thử lại.';
        break;
      default:
        error.value = userFacingError(raw, 'Chưa đặt được lịch. Kiểm tra lại rồi thử lại.');
    }
    return { kind: 'refused', error: raw };
  }

  return {
    view, draft, quote, pricing, priceError, problems, changedLines, catalogChanges, error, retry, notice,
    busy: command.busy, load, price, confirm,
  };
}
