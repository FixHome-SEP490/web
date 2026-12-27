/** Why an order was cancelled (FH-03): a tolerant reader and the sentences each reader sees. */
export type CancellationActor = 'customer' | 'technician' | 'service_manager' | 'admin' | 'system';
export type QuoteDecision = 'REASONABLE' | 'UNREASONABLE' | 'REVISION_REQUESTED';
export type CancellationAudience = 'customer' | 'technician';

export interface OrderCancellation {
  by: CancellationActor | null;
  /** Already safe for this reader; internal notes never reach the web. */
  reason: string | null;
  at: string | null;
  quoteDispute: { decision: QuoteDecision; decidedAt: string | null; caseId: string | null; /** The manager's words, as both sides were told. */ conclusionText?: string } | null;
}

const ACTORS: readonly CancellationActor[] = ['customer', 'technician', 'service_manager', 'admin', 'system'];
const DECISIONS: readonly QuoteDecision[] = ['REASONABLE', 'UNREASONABLE', 'REVISION_REQUESTED'];
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 500) : null);
const time = (value: unknown): string | null => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null);

/** Null when nothing usable was sent: the screen then stays as with an older server. */
export function readCancellation(value: unknown): OrderCancellation | null {
  if (!isRecord(value)) return null;
  const dispute = isRecord(value.quoteDispute) ? value.quoteDispute : null;
  const decision = DECISIONS.find((known) => known === dispute?.decision);
  const conclusionText = text(dispute?.conclusionText);
  const by = typeof value.by === 'string' ? value.by.toLowerCase() as CancellationActor : null;
  const read: OrderCancellation = {
    by: by && ACTORS.includes(by) ? by : null,
    reason: text(value.reason),
    at: time(value.at),
    quoteDispute: dispute && decision ? { decision, decidedAt: time(dispute.decidedAt), caseId: text(dispute.caseId), ...(conclusionText ? { conclusionText } : {}) } : null,
  };
  return read.by || read.reason || read.at || read.quoteDispute ? read : null;
}

export function cancellationActorText(by: CancellationActor | null, audience: CancellationAudience): string {
  switch (by) {
    case 'customer': return audience === 'customer' ? 'Bạn đã hủy đơn' : 'Khách hàng đã hủy đơn';
    case 'technician': return audience === 'technician' ? 'Bạn đã rút khỏi đơn' : 'Kỹ thuật viên đã hủy đơn';
    case 'service_manager': return 'Quản lý dịch vụ đã hủy đơn';
    case 'admin': return 'Quản trị viên đã hủy đơn';
    case 'system': return 'Hệ thống đã hủy đơn';
    default: return 'Đơn đã hủy';
  }
}

export const quoteDecisionText = (decision: QuoteDecision): string => ({
  REASONABLE: 'báo giá hợp lý',
  UNREASONABLE: 'báo giá không hợp lý',
  REVISION_REQUESTED: 'cần báo giá mới',
})[decision];
