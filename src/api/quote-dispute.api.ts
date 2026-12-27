import apiClient from './client';
import { readGuarantee, wholeVnd, type GuaranteeView } from '../utils/guarantee';

export const QUOTE_DECISIONS = ['REASONABLE', 'UNREASONABLE', 'REQUEST_REVISION', 'RELEASE', 'RETAIN'] as const;
export type QuoteDecision = (typeof QUOTE_DECISIONS)[number];

export interface QuoteDisputeItem {
  id: string;
  name: string;
  type: string;
  quantity: number;
  unitPrice: number | null;
  amount: number | null;
  reported: boolean;
}

/** What a quote dispute is about: the first quotation, or a cost added during the repair (SM-03). */
export const QUOTE_DISPUTE_TARGETS = ['INITIAL_QUOTATION', 'ADDITIONAL_COST'] as const;
export type QuoteDisputeTarget = (typeof QUOTE_DISPUTE_TARGETS)[number];
/** `target` of a case row; null on every other case and on an older server. */
export interface CaseTarget { type: QuoteDisputeTarget; id: string }

/** The quote an SM looks at in a quote_dispute case. */
export interface QuoteDisputeDetail {
  targetType: QuoteDisputeTarget;
  /** Set for the first quotation only. */
  quotationId: string | null;
  /** Set for an additional cost only. */
  additionalCostRequestId: string | null;
  /** The additional cost still waits for the customer, so a conclusion opens or cancels it. */
  targetPending: boolean;
  /** Why the technician asks for the additional cost, and the photos sent with it. */
  proposalReason: string | null;
  proposalPhotoUrls: string[];
  quotationNo: string | null;
  orderClosed: boolean;
  laborTotal: number | null;
  partsTotal: number | null;
  grandTotal: number | null;
  items: QuoteDisputeItem[];
  customerReason: string | null;
  technicianReason: string | null;
  guarantee: GuaranteeView | null;
  allowedDecisions: QuoteDecision[];
}

/** The guarantee an SM decides on a cancellation_review case. */
export interface GuaranteeReview {
  guarantee: GuaranteeView | null;
  allowedDecisions: QuoteDecision[];
}

export interface QuoteReportResult {
  supportCaseId: string;
  caseCode: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
/** A decision this screen does not know is left out: no button without a stated effect. */
const decisions = (value: unknown): QuoteDecision[] => (Array.isArray(value) ? QUOTE_DECISIONS.filter((d) => value.includes(d)) : []);

export function readCaseTarget(value: unknown): CaseTarget | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  return id && (QUOTE_DISPUTE_TARGETS as readonly unknown[]).includes(value.type) ? { type: value.type as QuoteDisputeTarget, id } : null;
}

export function readQuoteDisputeDetail(value: unknown): QuoteDisputeDetail | null {
  if (!isRecord(value)) return null;
  const quotationId = text(value.quotationId);
  const additionalCostRequestId = text(value.additionalCostRequestId);
  const targetType: QuoteDisputeTarget = value.targetType === 'ADDITIONAL_COST' ? 'ADDITIONAL_COST' : 'INITIAL_QUOTATION';
  if (targetType === 'ADDITIONAL_COST' ? !additionalCostRequestId : !quotationId) return null;
  return {
    targetType,
    quotationId,
    additionalCostRequestId,
    targetPending: value.targetPending === true,
    proposalReason: text(value.proposalReason),
    proposalPhotoUrls: (Array.isArray(value.proposalPhotoUrls) ? value.proposalPhotoUrls : []).filter((url): url is string => typeof url === 'string' && /^https:\/\//.test(url)),
    quotationNo: text(value.quotationNo),
    orderClosed: value.orderClosed === true,
    laborTotal: wholeVnd(value.laborTotal),
    partsTotal: wholeVnd(value.partsTotal),
    grandTotal: wholeVnd(value.grandTotal),
    items: (Array.isArray(value.items) ? value.items : []).flatMap((item, index) => (isRecord(item)
      ? [{
          id: text(item.id) ?? `line-${index}`,
          name: text(item.name) ?? 'Hạng mục chưa có tên',
          type: String(item.type ?? ''),
          quantity: typeof item.quantity === 'number' && item.quantity > 0 ? item.quantity : 1,
          unitPrice: wholeVnd(item.unitPrice),
          amount: wholeVnd(item.amount),
          reported: item.reported === true,
        }]
      : [])),
    customerReason: text(value.customerReason),
    technicianReason: text(value.technicianReason),
    guarantee: readGuarantee(value.guarantee) ?? null,
    allowedDecisions: decisions(value.allowedDecisions),
  };
}

export function readGuaranteeReview(value: unknown): GuaranteeReview | null {
  if (!isRecord(value)) return null;
  return { guarantee: readGuarantee(value.guarantee) ?? null, allowedDecisions: decisions(value.allowedDecisions) };
}

export const quoteDisputeApi = {
  /** Customer while the quote or the additional cost waits for an answer; technician within 7 days after it was declined. */
  async report(targetId: string, body: { requestId: string; reason: string; itemIds?: string[]; evidenceRefs?: string[] },
    target: QuoteDisputeTarget = 'INITIAL_QUOTATION'): Promise<QuoteReportResult> {
    const path = target === 'ADDITIONAL_COST' ? 'additional-costs' : 'quotations';
    const res = await apiClient.post<{ data?: Record<string, unknown> }>(`/${path}/${encodeURIComponent(targetId)}/report`, body);
    const supportCaseId = text(res.data?.data?.supportCaseId);
    if (!supportCaseId) throw new Error('Chưa xác nhận được yêu cầu. Vui lòng tải lại.');
    return { supportCaseId, caseCode: text(res.data?.data?.caseCode) };
  },

  /** "Kết thúc đơn": the technician has seen the refusal. Cancels nothing and moves no money. */
  async acknowledgeDecline(quotationId: string): Promise<void> {
    await apiClient.post(`/quotations/${encodeURIComponent(quotationId)}/decline-acknowledgement`);
  },

  async decide(caseId: string, body: { requestId: string; decision: QuoteDecision; reason: string }): Promise<void> {
    await apiClient.post(`/support/cases/${encodeURIComponent(caseId)}/quote-dispute/decision`, body);
  },
};
