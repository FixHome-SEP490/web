import apiClient from './client';
import type { VoucherCheckoutPreview } from './vouchers.api';

/** The reservation/finance API accepts ServiceOrder IDs for reservation and cash,
 * while solo wallet, VNPay and ZERO routes accept the linked Invoice ID. */
export type FundedScope =
  | { kind: 'SOLO'; serviceOrderId: string; invoiceId: string }
  | { kind: 'VISIT_GROUP'; id: string };
export type FundedCashScope =
  | { kind: 'SOLO'; serviceOrderId: string }
  | { kind: 'VISIT_GROUP'; id: string };
export type FundedCashReservation = { voucherReservationId: string; customerDueVnd: number };

export type FundedReservation = {
  id: string; claimId: string; scopeId: string; attemptId: string;
  state: 'RESERVED'; reservedAt: string; expiresAt: string;
  serverTimeAtResponse?: string; receivedAtMs?: number;
};
export type FundedHold = { reservation: FundedReservation; preview: VoucherCheckoutPreview };
export type FundedCashDeclaration = {
  declaredAmount: number;
  technicianNotes?: string;
  receiptEvidenceUrl?: string;
};
export type FundedCashConfirmation = { agreed: true } | { agreed: false; disputeReason: string };

export type FundedTerminalState = 'EXPIRED' | 'RELEASED' | 'REDEEMED' | 'REFUNDED';
export type FundedTerminalReceipt = Omit<FundedReservation, 'state'> & { state: FundedTerminalState };

/** Only constructed after the response identity and reservation window are verified. */
export class VoucherReservationTerminalError extends Error {
  readonly code: string;
  constructor(readonly receipt: FundedTerminalReceipt) {
    super('Giữ chỗ voucher đã kết thúc. Cần đối chiếu trạng thái thanh toán từ máy chủ.');
    this.name = 'VoucherReservationTerminalError';
    this.code = 'VOUCHER_RESERVATION_' + receipt.state;
  }
}
export class VoucherReservationExpiredError extends VoucherReservationTerminalError {
  constructor(receipt: FundedTerminalReceipt & { state: 'EXPIRED' }) {
    super(receipt);
    this.name = 'VoucherReservationExpiredError';
  }
}

/** Thrown only when the reservation lookup contract explicitly confirms no active hold. */
export class NoActiveFundedCashReservationError extends Error {
  readonly code = 'NO_ACTIVE_FUNDED_CASH_RESERVATION';
  constructor() {
    super('Không có voucher đang giữ cho thanh toán này.');
    this.name = 'NoActiveFundedCashReservationError';
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function invalid(): never { throw new Error('Không thể xác minh giao dịch ưu đãi.'); }
function key(value: unknown): value is string { return typeof value === 'string' && uuid.test(value); }
function obj(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function vnd(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function data(value: unknown): Record<string, unknown> {
  if (!obj(value) || value.success !== true || !obj(value.data)) invalid();
  return value.data;
}
function ensureScope(scope: FundedScope): void {
  if (scope.kind === 'SOLO') {
    if (!key(scope.serviceOrderId) || !key(scope.invoiceId)) invalid();
  } else if (scope.kind === 'VISIT_GROUP') {
    if (!key(scope.id)) invalid();
  } else invalid();
}
function route(scope: FundedScope, rail: 'wallet' | 'vnpay' | 'zero-closeout'): string {
  ensureScope(scope);
  const id = scope.kind === 'SOLO' ? scope.invoiceId : scope.id;
  return '/finance/funded/' + (scope.kind === 'SOLO' ? 'solo/' : 'visit-groups/')
    + encodeURIComponent(id) + '/' + rail;
}
function ensureCashScope(scope: FundedCashScope): void {
  if (scope.kind === 'SOLO') {
    if (!key(scope.serviceOrderId)) invalid();
  } else if (scope.kind === 'VISIT_GROUP') {
    if (!key(scope.id)) invalid();
  } else invalid();
}
function cashRoute(scope: FundedCashScope, rail: 'cash/reservation' | 'cash/declare' | 'cash/confirm'): string {
  ensureCashScope(scope);
  const id = scope.kind === 'SOLO' ? scope.serviceOrderId : scope.id;
  return '/finance/funded/' + (scope.kind === 'SOLO' ? 'solo/' : 'visit-groups/')
    + encodeURIComponent(id) + '/' + rail;
}
function hold(id: string): { voucherReservationId: string } {
  if (!key(id)) invalid();
  return { voucherReservationId: id };
}
function reservationWindow(value: Record<string, unknown>): value is Record<string, unknown> & { reservedAt: string; expiresAt: string } {
  if (typeof value.reservedAt !== 'string' || typeof value.expiresAt !== 'string') return false;
  const reservedAt = Date.parse(value.reservedAt);
  const expiresAt = Date.parse(value.expiresAt);
  return Number.isFinite(reservedAt) && Number.isFinite(expiresAt) && expiresAt > reservedAt
    && expiresAt - reservedAt <= 15 * 60 * 1000;
}
// HTTP Date is the response clock, not the original reservation creation time.
function responseClock(date: unknown, receivedAtMs: number): { serverTimeAtResponse?: string; receivedAtMs?: number } {
  return typeof date === 'string' && Number.isFinite(Date.parse(date))
    ? { serverTimeAtResponse: new Date(Date.parse(date)).toISOString(), receivedAtMs } : {};
}
const previewFields = ['scopeId', 'claimId', 'previewOnly', 'paymentAvailable', 'reason', 'originalGrossVnd',
  'eligibleBaseVnd', 'fixHomeDiscountSubsidyVnd', 'customerDueVnd', 'guaranteeAppliedVnd', 'amountDueVnd', 'reasonCodes'];
const optionalPreviewFields = ['reason', 'guaranteeAppliedVnd', 'amountDueVnd'];
function checkoutPreview(value: unknown): value is VoucherCheckoutPreview {
  return obj(value) && Object.keys(value).every((field) => previewFields.includes(field))
    && previewFields.every((field) => optionalPreviewFields.includes(field) || Object.hasOwn(value, field))
    && typeof value.scopeId === 'string' && typeof value.claimId === 'string'
    && value.previewOnly === true && typeof value.paymentAvailable === 'boolean'
    && (value.reason === undefined || value.reason === null || typeof value.reason === 'string')
    && vnd(value.originalGrossVnd) && vnd(value.eligibleBaseVnd)
    && vnd(value.fixHomeDiscountSubsidyVnd) && vnd(value.customerDueVnd)
    && (value.guaranteeAppliedVnd === undefined || vnd(value.guaranteeAppliedVnd))
    && (value.amountDueVnd === undefined || vnd(value.amountDueVnd))
    && Array.isArray(value.reasonCodes) && value.reasonCodes.every((code) => typeof code === 'string');
}
function cashSettlement(value: unknown): Record<string, unknown> {
  const result = data(value);
  if (!key(result.id) || !['pending_confirmation', 'confirmed', 'disputed', 'verified'].includes(String(result.status))) invalid();
  return result;
}

export const fundedCheckoutApi = {
  async reserve(claimId: string, scopeId: string, attemptId: string, expectedReservationId?: string): Promise<FundedReservation> {
    if (![claimId, scopeId, attemptId].every(key) || (expectedReservationId !== undefined && !key(expectedReservationId))) invalid();
    const response = await apiClient.post<unknown>('/vouchers/apply', { claimId, scopeId, attemptId });
    const receivedAtMs = Date.now();
    const result = data(response.data);
    // Applying the same voucher to the same checkout again (another tab, a reload) returns the live hold with the
    // attempt id of the request that created it. Only that live RESERVED hold may carry another attempt id; a replay
    // of this attempt, a terminal receipt or a reconcile of a known reservation must echo ours.
    const adopted = result.attemptId !== attemptId;
    if (!key(result.id) || (expectedReservationId !== undefined && result.id !== expectedReservationId) || result.claimId !== claimId || result.scopeId !== scopeId
      || !key(result.attemptId) || (adopted && (result.state !== 'RESERVED' || expectedReservationId !== undefined))
      || !reservationWindow(result)) invalid();
    const heldAttemptId = result.attemptId;
    const identity = { id: result.id, claimId, scopeId, attemptId: heldAttemptId, reservedAt: result.reservedAt, expiresAt: result.expiresAt };
    if (result.state === 'EXPIRED') throw new VoucherReservationExpiredError({ ...identity, state: 'EXPIRED' });
    if (result.state === 'RELEASED' || result.state === 'REDEEMED' || result.state === 'REFUNDED') {
      throw new VoucherReservationTerminalError({ ...identity, state: result.state });
    }
    if (result.state !== 'RESERVED') invalid();
    return { ...identity, state: 'RESERVED', ...responseClock(response.headers?.date, receivedAtMs) };
  },
  /** The customer's live hold on this checkout with its server preview, or null when the server holds none. */
  async getHold(scopeId: string): Promise<FundedHold | null> {
    if (!key(scopeId)) invalid();
    const response = await apiClient.get<unknown>('/vouchers/checkout/' + encodeURIComponent(scopeId) + '/hold');
    const receivedAtMs = Date.now();
    if (obj(response.data) && response.data.success === true && response.data.data === null) return null;
    const result = data(response.data);
    const held = result.reservation;
    const quote = result.preview;
    if (!obj(held) || !key(held.id) || !key(held.claimId) || !key(held.attemptId) || held.scopeId !== scopeId
      || held.state !== 'RESERVED' || !reservationWindow(held)
      || !checkoutPreview(quote) || quote.claimId !== held.claimId || quote.scopeId !== scopeId) invalid();
    return {
      reservation: { id: held.id, claimId: held.claimId, scopeId, attemptId: held.attemptId, state: 'RESERVED',
        reservedAt: held.reservedAt, expiresAt: held.expiresAt, ...responseClock(response.headers?.date, receivedAtMs) },
      preview: {
        scopeId, claimId: held.claimId, previewOnly: true, paymentAvailable: quote.paymentAvailable,
        ...(quote.reason !== undefined ? { reason: quote.reason } : {}),
        originalGrossVnd: quote.originalGrossVnd, eligibleBaseVnd: quote.eligibleBaseVnd,
        fixHomeDiscountSubsidyVnd: quote.fixHomeDiscountSubsidyVnd, customerDueVnd: quote.customerDueVnd,
        ...(quote.guaranteeAppliedVnd !== undefined ? { guaranteeAppliedVnd: quote.guaranteeAppliedVnd } : {}),
        ...(quote.amountDueVnd !== undefined ? { amountDueVnd: quote.amountDueVnd } : {}),
        reasonCodes: [...quote.reasonCodes],
      },
    };
  },
  async release(reservationId: string): Promise<void> {
    const body = hold(reservationId);
    const v = data((await apiClient.post<unknown>(
      '/vouchers/reservations/' + encodeURIComponent(body.voucherReservationId) + '/release')).data);
    if (v.id !== reservationId || !['RELEASED', 'EXPIRED'].includes(String(v.state))) invalid();
  },
  async wallet(scope: FundedScope, reservationId: string): Promise<{ paid: true; amount: number; balance: number }> {
    const v = data((await apiClient.post<unknown>(route(scope, 'wallet'), hold(reservationId))).data);
    if (v.paid !== true || !vnd(v.amount) || !vnd(v.balance)
      || (scope.kind === 'SOLO' ? v.invoiceId !== scope.invoiceId : v.visitGroupId !== scope.id)) invalid();
    return { paid: true, amount: v.amount, balance: v.balance };
  },
  async vnpay(scope: FundedScope, reservationId: string): Promise<string> {
    const v = data((await apiClient.post<unknown>(route(scope, 'vnpay'), hold(reservationId))).data);
    if (typeof v.paymentUrl !== 'string') invalid();
    let target: URL;
    try { target = new URL(v.paymentUrl); } catch { return invalid(); }
    if (target.protocol !== 'https:' || !target.hostname || target.username || target.password) invalid();
    return target.toString();
  },
  async zero(scope: FundedScope, reservationId: string): Promise<{ paid: true; amount: 0; settlementId: string }> {
    const v = data((await apiClient.post<unknown>(route(scope, 'zero-closeout'), hold(reservationId))).data);
    if (v.paid !== true || v.amount !== 0 || !key(v.settlementId)) invalid();
    return { paid: true, amount: 0, settlementId: v.settlementId };
  },
  async cashReservation(scope: FundedCashScope): Promise<FundedCashReservation> {
    const v = data((await apiClient.get<unknown>(cashRoute(scope, 'cash/reservation'))).data);
    if (v.voucherReservationId === null && v.customerDueVnd === null) {
      throw new NoActiveFundedCashReservationError();
    }
    if (!key(v.voucherReservationId) || !vnd(v.customerDueVnd)) invalid();
    return { voucherReservationId: v.voucherReservationId, customerDueVnd: v.customerDueVnd };
  },
  async declareCash(scope: FundedCashScope, reservationId: string, input: FundedCashDeclaration): Promise<void> {
    if (!vnd(input.declaredAmount)
      || (input.technicianNotes !== undefined && typeof input.technicianNotes !== 'string')
      || (input.receiptEvidenceUrl !== undefined && typeof input.receiptEvidenceUrl !== 'string')) invalid();
    const result = cashSettlement((await apiClient.post<unknown>(cashRoute(scope, 'cash/declare'), {
      declaredAmount: input.declaredAmount,
      ...(input.technicianNotes !== undefined ? { technicianNotes: input.technicianNotes } : {}),
      ...(input.receiptEvidenceUrl !== undefined ? { receiptEvidenceUrl: input.receiptEvidenceUrl } : {}),
      ...hold(reservationId),
    })).data);
    if (result.status !== 'pending_confirmation') invalid();
  },
  async confirmCash(scope: FundedCashScope, reservationId: string, input: FundedCashConfirmation): Promise<void> {
    if (typeof input.agreed !== 'boolean'
      || (input.agreed === false && (!input.disputeReason.trim() || input.disputeReason.length > 2000))) invalid();
    const body = input.agreed
      ? { agreed: true, ...hold(reservationId) }
      : { agreed: false, disputeReason: input.disputeReason.trim(), ...hold(reservationId) };
    const result = cashSettlement((await apiClient.post<unknown>(cashRoute(scope, 'cash/confirm'), body)).data);
    const expectedStatus = input.agreed ? (scope.kind === 'VISIT_GROUP' ? 'verified' : 'confirmed') : 'disputed';
    if (result.status !== expectedStatus) invalid();
  },
};
