import type { AdditionalCostRecord } from '../api/orders.api';
import { readQuoteDispute } from './guarantee';

/** SM-03 (27/12/2026): an additional cost reported to the manager. Mirrors the Backend rules for UX only; the Backend decides. */
type Cost = Pick<AdditionalCostRecord, 'id' | 'status'> & Partial<Pick<AdditionalCostRecord, 'dispute' | 'expiresAt' | 'decidedAt' | 'supersedesId'>>;

const REPORT_WINDOW_MS = 7 * 86_400_000;
const statusOf = (cost: Cost) => readQuoteDispute(cost.dispute)?.status ?? null;

/** Nobody approves, refuses or replaces it until the manager concludes, and it does not run out meanwhile. */
export const isCostUnderReview = (cost: Cost): boolean => statusOf(cost) === 'OPEN';

/** The customer's report: only while the cost waits for them. `dispute` is absent on an older backend, which has no such report. */
export const canCustomerReportCost = (cost: Cost, now = Date.now()): boolean =>
  cost.dispute === null && cost.status === 'PENDING_APPROVAL' && (!cost.expiresAt || new Date(cost.expiresAt).getTime() > now);

/** The technician's: within 7 days of the refusal, once per cost. */
export const canTechnicianReportCost = (cost: Cost, now = Date.now()): boolean =>
  cost.dispute === null && cost.status === 'REJECTED' && !!cost.decidedAt && now - new Date(cost.decidedAt).getTime() <= REPORT_WINDOW_MS;

/** "Sửa và gửi lại": refused, run out, or cancelled by the manager's conclusion and not sent again yet. */
export function canSendCostAgain(cost: Cost, costs: readonly Cost[]): boolean {
  if (isCostUnderReview(cost)) return false;
  if (cost.status === 'REJECTED' || cost.status === 'EXPIRED') return true;
  const concluded = statusOf(cost);
  return cost.status === 'CANCELLED' && (concluded === 'UNREASONABLE' || concluded === 'REVISION_REQUESTED')
    && !costs.some((other) => other.supersedesId === cost.id);
}

/** The status shown for a cost: a pending one that the manager is looking at is not waiting for the customer. */
export const costStatusLabel = (cost: Cost, labels: Record<string, string>): string =>
  (cost.status === 'PENDING_APPROVAL' && isCostUnderReview(cost) ? 'SM đang xem xét' : labels[cost.status] || 'Trạng thái chưa xác định');
