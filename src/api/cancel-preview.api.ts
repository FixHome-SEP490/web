// L02: what cancelling would do, as the server computes it (GET .../cancel-preview). Read strictly: an unknown
// value is left out, never replaced by a guess; penaltyKnown false means "unknown", never 0 points.
import apiClient from './client';
import { apiErrorCode } from '../utils/api-error-code';

export type CancelBlockedReason =
  | 'ALREADY_CANCELLED'
  | 'VISIT_GROUP_USE_VISIT_CANCEL'
  | 'STAFF_UNDER_REPAIR_USE_RESOLVE'
  | 'CUSTOMER_UNDER_REPAIR'
  | 'TECHNICIAN_ARRIVED'
  | 'ONSITE_INTERRUPTION'
  | 'STATE_NOT_CANCELLABLE'
  | 'VISIT_ALREADY_CANCELLED'
  | 'MULTIPLE_ACTIVE_ASSIGNMENTS'
  | 'MANAGER_REVIEW_REQUIRED';

export type CancelPenaltyRule =
  | 'CUSTOMER_CANCEL_HELD_ORDER'
  | 'CUSTOMER_CANCEL_WAITING_REPLACEMENT'
  | 'TECHNICIAN_WITHDRAWAL'
  | 'TECHNICIAN_REPLACEMENT_REPORTED'
  | 'STAFF_CANCEL_NO_POINTS'
  | 'NO_TECHNICIAN_YET'
  | 'NO_POINTS';

export type CancelConsequence =
  | { kind: 'none' }
  | { kind: 'suspend'; hours: number; label: string; target: 'booking' | 'jobs' }
  | { kind: 'lock' };

export interface CancelPenalty {
  penaltyKnown: boolean;
  applies: boolean;
  subject: 'customer' | 'technician' | null;
  rule: CancelPenaltyRule | null;
  configuredPoints: number | null;
  pointsBefore: number | null;
  delta: number | null;
  pointsAfter: number | null;
  consequence: CancelConsequence | null;
}

export interface CancelWaiver {
  code: 'DELAY_NOTICE_CANCEL';
  available: boolean;
  orderId: string | null;
}

export interface CancelPreviewOrder {
  orderId: string;
  status: string | null;
  /** Staff only; null for the customer and the technician. */
  activeAssignmentId: string | null;
}

export interface CancelPreview {
  scope: 'order' | 'visit_group';
  allowed: boolean;
  /** Null when allowed; a reason the page does not know reads as a generic "cannot cancel". */
  blockedReason: CancelBlockedReason | string | null;
  technicianHolds: boolean;
  ordersAffected: number | null;
  orders: CancelPreviewOrder[];
  penalty: CancelPenalty | null;
  waivers: CancelWaiver[];
  /** Staff only. */
  priorityBoostIfOnBehalf: boolean | null;
  /** Staff only: what the staff cancel must confirm. */
  snapshot: { expectedStatus: string; expectedAssignmentId: string | null } | null;
  previewToken: string;
  /**
   * Backend 2b5c87f: present only when the booking froze inspection-fee terms. A cancel never charges it;
   * the fee applies only when the customer refuses the quotation after the technician checked.
   */
  inspectionFee?: { agreedAmountVnd: number };
  /**
   * The optional guarantee: returned in full at once, or reviewed by a manager first. Staff also get
   * `outcomeIfOnBehalf`: what happens when they cancel for the customer.
   */
  guarantee?: { amountVnd: number; outcome: GuaranteeOutcome; outcomeIfOnBehalf?: GuaranteeOutcome };
}

type GuaranteeOutcome = 'RELEASE' | 'REVIEW';

const RULES = new Set<CancelPenaltyRule>([
  'CUSTOMER_CANCEL_HELD_ORDER', 'CUSTOMER_CANCEL_WAITING_REPLACEMENT', 'TECHNICIAN_WITHDRAWAL',
  'TECHNICIAN_REPLACEMENT_REPORTED', 'STAFF_CANCEL_NO_POINTS', 'NO_TECHNICIAN_YET', 'NO_POINTS',
]);
const TOKEN = /^[0-9a-f]{64}$/;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
function int(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}
function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function readConsequence(value: unknown): CancelConsequence | null {
  const row = record(value);
  if (!row) return null;
  if (row.kind === 'none') return { kind: 'none' };
  if (row.kind === 'lock') return { kind: 'lock' };
  const hours = int(row.hours);
  const label = text(row.label);
  if (row.kind === 'suspend' && hours !== null && hours > 0 && label && (row.target === 'booking' || row.target === 'jobs')) {
    return { kind: 'suspend', hours, label, target: row.target };
  }
  return null;
}

/** A penalty whose numbers do not add up is read as unknown, so nothing made up is shown. */
function readPenalty(value: unknown): CancelPenalty | null {
  const row = record(value);
  const applies = bool(row?.applies);
  if (!row || applies === null) return null;
  const rule = typeof row.rule === 'string' && RULES.has(row.rule as CancelPenaltyRule) ? row.rule as CancelPenaltyRule : null;
  const subject = row.subject === 'customer' || row.subject === 'technician' ? row.subject : null;
  const pointsBefore = int(row.pointsBefore);
  const delta = int(row.delta);
  const pointsAfter = int(row.pointsAfter);
  const numbersAgree = pointsBefore !== null && delta !== null && pointsAfter !== null && delta <= 0;
  const penaltyKnown = row.penaltyKnown === true && (!applies || numbersAgree);
  return {
    penaltyKnown,
    applies,
    subject,
    rule,
    configuredPoints: penaltyKnown ? int(row.configuredPoints) : null,
    pointsBefore: penaltyKnown && applies ? pointsBefore : null,
    delta: penaltyKnown && applies ? delta : null,
    pointsAfter: penaltyKnown && applies ? pointsAfter : null,
    consequence: penaltyKnown && applies ? readConsequence(row.consequence) : null,
  };
}

/** Null when the answer cannot be used (no allowed flag or no valid token): the page keeps its old behaviour. */
export function readCancelPreview(value: unknown): CancelPreview | null {
  const row = record(value);
  const allowed = bool(row?.allowed);
  const previewToken = text(row?.previewToken);
  if (!row || allowed === null || !previewToken || !TOKEN.test(previewToken)) return null;
  const snapshot = record(row.snapshot);
  const expectedStatus = text(snapshot?.expectedStatus);
  return {
    scope: row.scope === 'visit_group' ? 'visit_group' : 'order',
    allowed,
    blockedReason: allowed ? null : text(row.blockedReason),
    technicianHolds: row.technicianHolds === true,
    ordersAffected: int(row.ordersAffected),
    orders: (Array.isArray(row.orders) ? row.orders : []).flatMap((item) => {
      const o = record(item);
      const orderId = text(o?.orderId);
      return o && orderId ? [{ orderId, status: text(o.status), activeAssignmentId: text(o.activeAssignmentId) }] : [];
    }),
    penalty: readPenalty(row.penalty),
    waivers: (Array.isArray(row.waivers) ? row.waivers : []).flatMap((item) => {
      const w = record(item);
      return w && w.code === 'DELAY_NOTICE_CANCEL' && typeof w.available === 'boolean'
        ? [{ code: 'DELAY_NOTICE_CANCEL' as const, available: w.available, orderId: text(w.orderId) }]
        : [];
    }),
    priorityBoostIfOnBehalf: bool(row.priorityBoostIfOnBehalf),
    snapshot: snapshot && expectedStatus
      ? { expectedStatus, expectedAssignmentId: text(snapshot.expectedAssignmentId) }
      : null,
    previewToken,
    ...readCancelInspectionFee(row.inspectionFee),
    ...readCancelGuarantee(row.guarantee),
  };
}

/** The agreed fee a cancel does not charge; anything else (or a fee said to apply on cancel) shows nothing. */
function readCancelInspectionFee(value: unknown): { inspectionFee: { agreedAmountVnd: number } } | Record<string, never> {
  const fee = record(value);
  const amount = int(fee?.agreedAmountVnd);
  return fee && fee.appliesOnCancel !== true && amount !== null && amount > 0 && Number.isSafeInteger(amount)
    ? { inspectionFee: { agreedAmountVnd: amount } } : {};
}

/** An outcome this page does not know reads as a review, never as an automatic refund. */
const guaranteeOutcome = (value: unknown): GuaranteeOutcome => (value === 'RELEASE' ? 'RELEASE' : 'REVIEW');

function readCancelGuarantee(value: unknown): Pick<CancelPreview, 'guarantee'> {
  const row = record(value);
  const amountVnd = int(row?.amountVnd);
  return row && amountVnd !== null && amountVnd > 0
    ? { guarantee: { amountVnd, outcome: guaranteeOutcome(row.outcome),
      ...(row.outcomeIfOnBehalf == null ? {} : { outcomeIfOnBehalf: guaranteeOutcome(row.outcomeIfOnBehalf) }) } } : {};
}

/** 409 CANCEL_PREVIEW_STALE: what the preview showed changed; nothing was written. */
export function isCancelPreviewStale(error: unknown): boolean {
  const status = record(record(error)?.response)?.status;
  return status === 409 && apiErrorCode(error) === 'CANCEL_PREVIEW_STALE';
}

async function read(url: string): Promise<CancelPreview> {
  const res = await apiClient.get<{ data?: unknown }>(url);
  const preview = readCancelPreview(res.data?.data);
  if (!preview) throw new Error('Chưa đọc được thông tin huỷ.');
  return preview;
}

export const cancelPreviewApi = {
  /** Customer owner, assigned technician or staff. */
  order(orderId: string): Promise<CancelPreview> {
    return read(`/service-orders/${encodeURIComponent(orderId)}/cancel-preview`);
  },
  /** Customer owner of the visit only. */
  visit(groupId: string): Promise<CancelPreview> {
    return read(`/visit-groups/${encodeURIComponent(groupId)}/cancel-preview`);
  },
};
