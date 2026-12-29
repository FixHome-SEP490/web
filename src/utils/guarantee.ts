/**
 * Khoản đảm bảo (optional booking guarantee): tolerant readers and texts only.
 * Backend owns who is offered it, the amount and every settlement; nothing here computes money.
 * An older backend sends none of these fields: `undefined` then means "show the screen as before".
 */
import { formatCurrencyVND } from './formatters';

export interface GuaranteePolicy {
  offered: boolean;
  amountVnd: number;
  policyVersion: string;
  availableBalanceVnd: number;
  shortfallVnd: number;
  minTopUpVnd: number;
  /** An invited technician may contact the customer before accepting; sent even when the guarantee is not offered. */
  invitedContact: boolean;
}

export type GuaranteeStatus = 'HELD' | 'REVIEW_PENDING' | 'APPLIED' | 'RELEASED' | 'RETAINED' | 'UNKNOWN';

export interface GuaranteeView {
  id: string | null;
  status: GuaranteeStatus;
  amountVnd: number | null;
  appliedVnd: number;
  releasedVnd: number;
  retainedVnd: number;
  /** SM and Admin only. */
  technicianShareVnd: number | null;
  platformShareVnd: number | null;
  /** Bug 470 (PO 30/12/2026), SM and Admin, while held: what keeping it would pay, from the share agreed at booking. */
  retainSplit?: { technicianShareBps: number; technicianShareVnd: number; platformShareVnd: number } | null;
  settledAt: string | null;
  reasonText: string | null;
  supportCaseId: string | null;
}

/** The guarantee behind a wallet entry, as it stands now. */
export interface WalletGuarantee extends GuaranteeView {
  orderId: string | null;
  orderCode: string | null;
  bookingId: string | null;
  visitGroupId: string | null;
}

/** What a technician reads about it on an order that ended: only what reached their wallet. */
export interface TechnicianGuaranteeOutcome {
  status: 'REVIEW_PENDING' | 'RETAINED' | 'RELEASED';
  creditedVnd: number;
  reasonText: string | null;
  supportCaseId: string | null;
  settledAt: string | null;
}

/** What a technician (or the matching screen) is told. */
export type TechnicianGuaranteeStatus = 'NONE' | 'HELD' | 'UNKNOWN';
export interface TechnicianGuarantee {
  status: TechnicianGuaranteeStatus;
  amountVnd: number | null;
}

export type QuoteDisputeStatus = 'OPEN' | 'REASONABLE' | 'UNREASONABLE' | 'REVISION_REQUESTED' | 'UNKNOWN';
export interface QuoteDispute {
  supportCaseId: string | null;
  caseCode: string | null;
  status: QuoteDisputeStatus;
  conclusionText: string | null;
  decidedAt: string | null;
}

export interface QuoteDeclined {
  quotationId: string;
  declinedAt: string | null;
  reason: string | null;
  acknowledgedAt: string | null;
  canReport: boolean;
  supportCaseId: string | null;
}

export type GuaranteeErrorCode = 'GUARANTEE_INSUFFICIENT_BALANCE' | 'GUARANTEE_POLICY_CHANGED' | 'GUARANTEE_NOT_OFFERED';
export interface GuaranteeError {
  code: GuaranteeErrorCode;
  policy: GuaranteePolicy | null;
  availableVnd: number | null;
  shortfallVnd: number | null;
}

const VIEW_STATUSES: readonly GuaranteeStatus[] = ['HELD', 'REVIEW_PENDING', 'APPLIED', 'RELEASED', 'RETAINED'];
const DISPUTE_STATUSES: readonly QuoteDisputeStatus[] = ['OPEN', 'REASONABLE', 'UNREASONABLE', 'REVISION_REQUESTED'];
const ERROR_CODES: readonly GuaranteeErrorCode[] = ['GUARANTEE_INSUFFICIENT_BALANCE', 'GUARANTEE_POLICY_CHANGED', 'GUARANTEE_NOT_OFFERED'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** A whole, non-negative amount or null; missing money never becomes 0. */
export const wholeVnd = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

export function readGuaranteePolicy(value: unknown): GuaranteePolicy | null {
  if (!isRecord(value) || typeof value.offered !== 'boolean') return null;
  const amountVnd = wholeVnd(value.amountVnd);
  const policyVersion = text(value.policyVersion);
  const availableBalanceVnd = wholeVnd(value.availableBalanceVnd);
  const invitedContact = value.invitedContact === true;
  if (!value.offered) {
    return { offered: false, amountVnd: amountVnd ?? 0, policyVersion: policyVersion ?? '', availableBalanceVnd: availableBalanceVnd ?? 0, shortfallVnd: 0, minTopUpVnd: 0, invitedContact };
  }
  if (!amountVnd || !policyVersion || availableBalanceVnd === null) return null;
  return {
    offered: true,
    amountVnd,
    policyVersion,
    availableBalanceVnd,
    shortfallVnd: wholeVnd(value.shortfallVnd) ?? Math.max(0, amountVnd - availableBalanceVnd),
    minTopUpVnd: wholeVnd(value.minTopUpVnd) ?? 0,
    invitedContact,
  };
}

/** Only a split that adds up to the guarantee is shown; anything else reads as unknown (null). */
function readRetainSplit(value: unknown, amountVnd: number | null): GuaranteeView['retainSplit'] {
  if (!isRecord(value) || amountVnd === null) return null;
  const technicianShareVnd = wholeVnd(value.technicianShareVnd), platformShareVnd = wholeVnd(value.platformShareVnd);
  const technicianShareBps = Number(value.technicianShareBps);
  if (technicianShareVnd === null || platformShareVnd === null || technicianShareVnd + platformShareVnd !== amountVnd) return null;
  if (!Number.isInteger(technicianShareBps) || technicianShareBps < 0 || technicianShareBps > 10000) return null;
  return { technicianShareBps, technicianShareVnd, platformShareVnd };
}

/** `undefined`: the server did not send the field. `null`: no guarantee on this booking. */
export function readGuarantee(value: unknown): GuaranteeView | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const amountVnd = wholeVnd(value.amountVnd);
  const known = VIEW_STATUSES.includes(value.status as GuaranteeStatus) && amountVnd !== null && amountVnd > 0;
  return {
    id: text(value.id),
    status: known ? value.status as GuaranteeStatus : 'UNKNOWN',
    amountVnd,
    appliedVnd: wholeVnd(value.appliedVnd) ?? 0,
    releasedVnd: wholeVnd(value.releasedVnd) ?? 0,
    retainedVnd: wholeVnd(value.retainedVnd) ?? 0,
    technicianShareVnd: wholeVnd(value.technicianShareVnd),
    platformShareVnd: wholeVnd(value.platformShareVnd),
    retainSplit: readRetainSplit(value.retainSplit, amountVnd),
    settledAt: text(value.settledAt),
    reasonText: text(value.reasonText),
    supportCaseId: text(value.supportCaseId),
  };
}

/** Null for an entry that is not about a guarantee, or from an older server. */
export function readWalletGuarantee(value: unknown): WalletGuarantee | null {
  if (!isRecord(value)) return null;
  const view = readGuarantee({ ...value, id: value.guaranteeId });
  return view ? { ...view, orderId: text(value.orderId), orderCode: text(value.orderCode), bookingId: text(value.bookingId), visitGroupId: text(value.visitGroupId) } : null;
}

export function readTechnicianOutcome(value: unknown): TechnicianGuaranteeOutcome | null {
  if (!isRecord(value)) return null;
  const status = (['REVIEW_PENDING', 'RETAINED', 'RELEASED'] as const).find((known) => known === value.status);
  const creditedVnd = wholeVnd(value.creditedVnd);
  // A kept guarantee without its amount says nothing rather than "0đ".
  if (!status || creditedVnd === null) return null;
  return { status, creditedVnd, reasonText: text(value.reasonText), supportCaseId: text(value.supportCaseId), settledAt: text(value.settledAt) };
}

export function technicianOutcomeText(outcome: TechnicianGuaranteeOutcome): string {
  if (outcome.status === 'REVIEW_PENDING') return 'Khoản đảm bảo của khách đang chờ quản lý kết luận';
  if (outcome.status === 'RELEASED') return 'Khoản đảm bảo đã trả lại khách, ví của bạn không đổi';
  return outcome.creditedVnd > 0 ? `Ví của bạn được cộng ${formatCurrencyVND(outcome.creditedVnd)} từ khoản đảm bảo` : 'Khoản đảm bảo đã được kết luận, ví của bạn không đổi';
}

/** Null when the backend sent nothing. Anything it does not say clearly reads as "unknown", never as held. */
export function readTechnicianGuarantee(source: unknown): TechnicianGuarantee | null {
  if (!isRecord(source) || source.guaranteeStatus === undefined || source.guaranteeStatus === null) return null;
  if (source.guaranteeStatus === 'NONE') return { status: 'NONE', amountVnd: null };
  const amountVnd = wholeVnd(source.guaranteeAmountVnd);
  return source.guaranteeStatus === 'HELD' && amountVnd
    ? { status: 'HELD', amountVnd }
    : { status: 'UNKNOWN', amountVnd: null };
}

export function readQuoteDispute(value: unknown): QuoteDispute | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  return {
    supportCaseId: text(value.supportCaseId),
    caseCode: text(value.caseCode),
    status: DISPUTE_STATUSES.includes(value.status as QuoteDisputeStatus) ? value.status as QuoteDisputeStatus : 'UNKNOWN',
    conclusionText: text(value.conclusionText),
    decidedAt: text(value.decidedAt),
  };
}

export function readQuoteDeclined(value: unknown): QuoteDeclined | null {
  if (!isRecord(value)) return null;
  const quotationId = text(value.quotationId);
  if (!quotationId) return null;
  return {
    quotationId,
    declinedAt: text(value.declinedAt),
    reason: text(value.reason),
    acknowledgedAt: text(value.acknowledgedAt),
    canReport: value.canReport === true,
    supportCaseId: text(value.supportCaseId),
  };
}

export function guaranteeError(error: unknown): GuaranteeError | null {
  const body = (error as { response?: { data?: { error?: unknown } } } | null)?.response?.data?.error;
  if (!isRecord(body) || !ERROR_CODES.includes(body.code as GuaranteeErrorCode)) return null;
  const details = isRecord(body.details) ? body.details : {};
  return {
    code: body.code as GuaranteeErrorCode,
    policy: readGuaranteePolicy(details.policy),
    availableVnd: wholeVnd(details.availableVnd),
    shortfallVnd: wholeVnd(details.shortfallVnd),
  };
}

/** What an invoice says about the guarantee; null when none was applied or the server did not send it. */
export function invoiceGuaranteeLines(invoice: unknown): { applied: number; due: number } | null {
  if (!isRecord(invoice)) return null;
  const applied = wholeVnd(invoice.guaranteeAppliedVnd);
  const due = wholeVnd(invoice.amountDueVnd);
  return applied && due !== null ? { applied, due } : null;
}

/** What a held voucher leaves to pay: after the guarantee too when the server says so. */
export const voucherPreviewDue = (preview: { customerDueVnd: number; amountDueVnd?: number }): number =>
  preview.amountDueVnd ?? preview.customerDueVnd;

export const GUARANTEE_UNKNOWN_TEXT = 'Chưa xác nhận khoản đảm bảo';

/** The one line and the explanation a customer (or SM) reads about a guarantee. */
export function guaranteeSummary(view: GuaranteeView): { title: string; detail: string } {
  const money = formatCurrencyVND;
  switch (view.status) {
    case 'HELD':
      return { title: `Đang giữ ${money(view.amountVnd!)} đảm bảo`, detail: 'Nếu sửa, tiền này được trừ vào hóa đơn. Nếu không phát sinh khoản giữ hợp lệ, tiền được trả về ví.' };
    case 'REVIEW_PENDING':
      return { title: `Khoản đảm bảo ${money(view.amountVnd!)} đang được xem xét`, detail: 'Quản lý dịch vụ đang xem xét. Chưa có khoản tiền nào bị thu.' };
    case 'APPLIED':
      return {
        title: `Đã trừ ${money(view.appliedVnd)} vào hóa đơn`,
        detail: view.releasedVnd > 0 ? `Phần còn lại ${money(view.releasedVnd)} đã trả về ví.` : 'Khoản đảm bảo đã được dùng cho hóa đơn.',
      };
    case 'RELEASED':
      return { title: `Đã trả ${money(view.releasedVnd || view.amountVnd!)} về ví`, detail: 'Khoản đảm bảo đã được trả lại đầy đủ.' };
    case 'RETAINED':
      return { title: `Đã giữ lại ${money(view.retainedVnd || view.amountVnd!)}`, detail: 'Khoản đảm bảo được giữ lại theo kết luận xử lý. Ví không bị trừ thêm lần nữa.' };
    default:
      return { title: GUARANTEE_UNKNOWN_TEXT, detail: 'Tải lại trang để xem thông tin mới nhất.' };
  }
}

/** The reason worth reading beside the state: while it is reviewed or once it is deducted, the server's text only repeats the state. */
export const guaranteeReason = (view: { status: string | null; reasonText: string | null }): string | null =>
  view.status === 'REVIEW_PENDING' || view.status === 'APPLIED' ? null : view.reasonText;

/** Short line for the technician and the matching screen. */
export function technicianGuaranteeText(guarantee: TechnicianGuarantee, highRisk = false): string {
  if (guarantee.status === 'HELD') {
    const amount = formatCurrencyVND(guarantee.amountVnd!);
    return highRisk ? `Đã giữ ${amount} đảm bảo` : `Đã có đảm bảo ${amount}`;
  }
  if (guarantee.status !== 'NONE') return GUARANTEE_UNKNOWN_TEXT;
  return highRisk ? 'Chưa có khoản đảm bảo' : 'Khách thanh toán sau • Chưa có khoản đảm bảo';
}
