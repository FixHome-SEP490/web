import type { QueryClient } from '@tanstack/vue-query';
import { fundedCheckoutApi, type FundedReservation, type FundedTerminalReceipt } from '../api/funded-checkout.api';
import { vouchersApi, type VoucherCheckoutPreview } from '../api/vouchers.api';
import { claimOffer, type VoucherOffer } from '../components/vouchers/voucher-model';
import { queryKeys } from '../lib/query-keys';

/** Same wording as mobile (customer-payment-controller HOLD_ACTIVE_MESSAGE). */
export const VOUCHER_HOLD_ACTIVE_MESSAGE = 'Đơn này đang giữ một voucher nên chưa thanh toán không voucher được. Hãy dùng voucher đang giữ hoặc bỏ voucher rồi thử lại.';

/** The checkout's voucher attempt as the chooser keeps it in the query cache (key voucherAttempts.scope). */
export type SavedVoucherAttempt = {
  attemptId: string; offer: VoucherOffer; preview: VoucherCheckoutPreview; reservation: FundedReservation | null;
  terminal?: FundedTerminalReceipt; requestPending?: boolean;
};

/**
 * held: the server's live hold is now in the cache. none: no hold anywhere.
 * ended: the cache still shows a hold the server no longer has; replay its attempt to learn how it ended.
 * kept: the local attempt is newer or still unresolved, so it stays. unknown: the server could not be read.
 */
export type ServerHoldSync = 'held' | 'none' | 'ended' | 'kept' | 'unknown';

/** The server refused before writing anything because the checkout still holds a voucher. */
export function isVoucherHoldActive(error: unknown): boolean {
  const response = (error as { response?: { status?: unknown; data?: { error?: { code?: unknown } } } } | null)?.response;
  return response?.status === 409 && response.data?.error?.code === 'VOUCHER_HOLD_ACTIVE';
}

/** Reads the hold from the server and makes it the cached attempt: the server, not the browser cache, says whether one exists. */
export async function syncServerVoucherHold(cache: QueryClient, owner: string, scopeId: string): Promise<ServerHoldSync> {
  const key = queryKeys.voucherAttempts.scope(owner, scopeId);
  const before = cache.getQueryData<SavedVoucherAttempt>(key);
  // A request of this tab is in flight; its own answer settles the attempt.
  if (before?.requestPending) return 'kept';
  let hold: Awaited<ReturnType<typeof fundedCheckoutApi.getHold>>;
  try { hold = await fundedCheckoutApi.getHold(scopeId); } catch { return 'unknown'; }
  // An apply that started while this read was in flight is newer than the answer.
  if (cache.getQueryData(key) !== before) return 'kept';
  if (!hold) {
    if (!before) return 'none';
    // A cached hold must not silently vanish: its replay tells expired/released apart from redeemed.
    return before.reservation && !before.terminal ? 'ended' : 'kept';
  }
  const held = hold.reservation;
  let offer = before?.offer.id === held.claimId && before.offer.ownerCustomerId === owner ? before.offer : null;
  if (!offer) {
    try {
      const claim = (await vouchersApi.wallet()).find((item) => item.id === held.claimId);
      if (!claim) return 'unknown';
      offer = claimOffer(claim, owner);
    } catch { return 'unknown'; }
    if (cache.getQueryData(key) !== before) return 'kept';
  }
  cache.setQueryData<SavedVoucherAttempt>(key, { attemptId: held.attemptId, offer, preview: hold.preview, reservation: held });
  return 'held';
}

/**
 * For a payment that failed: when the server refused because a voucher is held, puts that hold back in the cache
 * (the chooser and the page read it from there) and returns the message to show. Otherwise null.
 */
export async function recoverVoucherHold(error: unknown, cache: QueryClient, owner: string | null | undefined, scopeId: string | null | undefined): Promise<string | null> {
  if (!isVoucherHoldActive(error)) return null;
  if (owner && scopeId) await syncServerVoucherHold(cache, owner, scopeId);
  return VOUCHER_HOLD_ACTIVE_MESSAGE;
}
