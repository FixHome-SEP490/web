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

/** The quote an SM looks at in a quote_dispute case. */
export interface QuoteDisputeDetail {
  quotationId: string;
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

export function readQuoteDisputeDetail(value: unknown): QuoteDisputeDetail | null {
  if (!isRecord(value)) return null;
  const quotationId = text(value.quotationId);
  if (!quotationId) return null;
  return {
    quotationId,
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
  /** Customer while the quote waits for an answer; technician within 7 days after it was declined. */
  async report(quotationId: string, body: { requestId: string; reason: string; itemIds?: string[]; evidenceRefs?: string[] }): Promise<QuoteReportResult> {
    const res = await apiClient.post<{ data?: Record<string, unknown> }>(`/quotations/${encodeURIComponent(quotationId)}/report`, body);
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
