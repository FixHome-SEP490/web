/**
 * Inspection fee ("Phí kiểm tra"), display and request helpers only.
 * Backend owns the policy, the amount and whether a fee is due; nothing here
 * computes money. Amounts shown always come from a server answer.
 */

export interface InspectionFeePolicy {
  enabled: boolean;
  amountVnd: number;
  policyVersion: string;
}

export type InspectionFeeErrorCode =
  | 'INSPECTION_FEE_CONSENT_REQUIRED'
  | 'INSPECTION_FEE_POLICY_CHANGED'
  | 'INSPECTION_FEE_ACK_REQUIRED';

export interface InspectionFeeError {
  code: InspectionFeeErrorCode;
  /** details.policy of a booking error (consent/changed), when well formed. */
  policy: InspectionFeePolicy | null;
  /** details.amountVnd of a refusal error (ack), or the policy amount. */
  amountVnd: number | null;
}

export type VisitInspectionStatus = 'pending' | 'included_in_labor' | 'not_applicable' | 'due' | 'paid';

export interface VisitInspectionFee {
  status: VisitInspectionStatus;
  amountVnd: number;
  serviceOrderId: string | null;
  invoiceId: string | null;
}

const CODES: InspectionFeeErrorCode[] = ['INSPECTION_FEE_CONSENT_REQUIRED', 'INSPECTION_FEE_POLICY_CHANGED', 'INSPECTION_FEE_ACK_REQUIRED'];
const VISIT_STATUSES: VisitInspectionStatus[] = ['pending', 'included_in_labor', 'not_applicable', 'due', 'paid'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const wholeVnd = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** A well-formed policy, or null. An enabled policy needs a positive amount and a version. */
export function readInspectionFeePolicy(value: unknown): InspectionFeePolicy | null {
  if (!isRecord(value) || typeof value.enabled !== 'boolean') return null;
  const amountVnd = wholeVnd(value.amountVnd);
  const policyVersion = typeof value.policyVersion === 'string' ? value.policyVersion.trim() : '';
  if (amountVnd === null || !policyVersion) return null;
  if (value.enabled && amountVnd <= 0) return null;
  return { enabled: value.enabled, amountVnd, policyVersion };
}

/** The fee a booking froze when the customer agreed (booking.inspectionFeeTerms), or null when none applies. */
export function agreedInspectionFeeAmount(terms: unknown): number | null {
  if (!isRecord(terms) || terms.enabled !== true) return null;
  const amountVnd = wholeVnd(terms.amountVnd);
  return amountVnd && amountVnd > 0 ? amountVnd : null;
}

/** The inspection fee error carried by an Axios error (response.data.error), or null. */
export function inspectionFeeError(error: unknown): InspectionFeeError | null {
  const body = (error as { response?: { data?: { error?: unknown } } } | null)?.response?.data?.error;
  if (!isRecord(body) || !CODES.includes(body.code as InspectionFeeErrorCode)) return null;
  const details = isRecord(body.details) ? body.details : {};
  const policy = readInspectionFeePolicy(details.policy);
  const amountVnd = wholeVnd(details.amountVnd) ?? policy?.amountVnd ?? null;
  return { code: body.code as InspectionFeeErrorCode, policy, amountVnd: amountVnd && amountVnd > 0 ? amountVnd : null };
}

/**
 * A device the customer books may be charged the fee unless its price is firm:
 * a server-confirmed variant or a fixed-price service. Mirrors the server's
 * pricing snapshot only to decide whether to ask; the server re-decides.
 */
export function deviceMayNeedInspection(pricingMode: string | null | undefined, selectedVariantCode?: string | null): boolean {
  if (selectedVariantCode) return false;
  return String(pricingMode ?? '').trim().toLowerCase() !== 'fixed_price';
}

/**
 * The consent block is shown when the policy is on and a device may be inspected,
 * or whenever the server asked for consent (422/409), whatever the device guess says,
 * unless the policy read since then says the fee is off.
 */
export function showsInspectionConsent(policy: InspectionFeePolicy | null, anyInspectionDevice: boolean, serverAsked = false): boolean {
  if (serverAsked) return policy?.enabled !== false;
  return anyInspectionDevice && policy?.enabled === true;
}

/** The consent object sent with POST /bookings or /visit-groups, or nothing. */
export function inspectionConsentPayload(
  policy: InspectionFeePolicy | null,
  shown: boolean,
  checked: boolean,
): { inspectionFeeConsent: { policyVersion: string } } | Record<string, never> {
  return shown && checked && policy?.enabled ? { inspectionFeeConsent: { policyVersion: policy.policyVersion } } : {};
}

export type InvoiceKind = 'REPAIR' | 'INSPECTION';

/** The invoice kind; an invoice without one is a repair invoice (backend default). */
export function invoiceKind(invoice: Record<string, unknown> | null | undefined): InvoiceKind | null {
  if (!invoice) return null;
  return String(invoice.kind ?? 'REPAIR').toUpperCase() === 'INSPECTION' ? 'INSPECTION' : 'REPAIR';
}

export function invoiceIsPaid(invoice: Record<string, unknown> | null | undefined): boolean {
  return String(invoice?.paymentStatus ?? '').toLowerCase() === 'paid';
}

/** The INSPECTION invoice of a cancelled order with its server total, or null for anything else. */
export function cancelledInspectionInvoice(
  orderStatus: string | null | undefined,
  invoice: Record<string, unknown> | null | undefined,
): { id: string; grandTotal: number; paid: boolean } | null {
  if (String(orderStatus ?? '').toUpperCase() !== 'CANCELLED' || invoiceKind(invoice) !== 'INSPECTION') return null;
  const id = typeof invoice?.id === 'string' ? invoice.id : '';
  const grandTotal = wholeVnd(invoice?.grandTotal);
  if (!id || grandTotal === null || grandTotal <= 0) return null;
  return { id, grandTotal, paid: invoiceIsPaid(invoice) };
}

/** checkout.inspectionFee read leniently: anything malformed shows nothing, it never rejects the checkout. */
export function readVisitInspectionFee(value: unknown): VisitInspectionFee | null {
  if (!isRecord(value) || !VISIT_STATUSES.includes(value.status as VisitInspectionStatus)) return null;
  const amountVnd = wholeVnd(value.amountVnd);
  if (amountVnd === null) return null;
  return {
    status: value.status as VisitInspectionStatus,
    amountVnd,
    serviceOrderId: typeof value.serviceOrderId === 'string' ? value.serviceOrderId : null,
    invoiceId: typeof value.invoiceId === 'string' ? value.invoiceId : null,
  };
}

/** The one summary line of a visit's fee; null when nothing is shown. */
export function visitInspectionFeeLine(fee: VisitInspectionFee | null): { text: string; amount: number | null } | null {
  if (!fee) return null;
  switch (fee.status) {
    case 'due': return fee.amountVnd > 0 ? { text: 'Phí kiểm tra', amount: fee.amountVnd } : null;
    case 'paid': return { text: 'Đã thanh toán phí kiểm tra', amount: null };
    case 'included_in_labor': return { text: 'Phí kiểm tra đã nằm trong tiền công', amount: null };
    case 'pending': return { text: 'Phí kiểm tra (nếu có) được xác định khi mọi thiết bị có kết quả', amount: null };
    default: return null;
  }
}

/** The fee amount that is part of the visit's invoices (due or paid), for the display gross only. */
export function visitInspectionFeeInvoiced(fee: VisitInspectionFee | null): number {
  return fee && (fee.status === 'due' || fee.status === 'paid') ? fee.amountVnd : 0;
}
