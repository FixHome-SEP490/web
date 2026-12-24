import { formatCurrencyVND } from './formatters';
import { readGuarantee, readQuoteDispute } from './guarantee';

/** Match the Backend quotation-decision gate without treating demo values as actionable. */
export const canDecideOfficialQuotation = (
  order: { workStopped?: boolean; operationalDisposition?: string; status?: string; quotation?: { status?: string; dispute?: unknown } | null } | null | undefined,
): boolean => !!order && !order.workStopped && order.operationalDisposition !== 'STOPPED' && String(order.status).toUpperCase() === 'EN_ROUTE'
  && String(order.quotation?.status).toUpperCase() === 'SENT' && !isQuotationUnderReview(order.quotation);

/** A reported quote waits for the manager: nobody may approve or refuse it until then. */
export const isQuotationUnderReview = (quotation: { dispute?: unknown } | null | undefined): boolean =>
  readQuoteDispute(quotation?.dispute)?.status === 'OPEN';

/** "Báo giá không hợp lý" and the optional reason: only for a backend that sends the quote's `dispute` field. */
export const canReportQuotation = (quotation: { id?: string; dispute?: unknown } | null | undefined): boolean =>
  !!quotation?.id && quotation.dispute === null;

/** What refusing means for the held guarantee, or nothing when there is none. */
export function rejectGuaranteeText(guarantee: unknown, quotation: { dispute?: unknown } | null | undefined): string {
  const view = readGuarantee(guarantee);
  if (!view || view.status !== 'HELD') return '';
  const amount = formatCurrencyVND(view.amountVnd!);
  return readQuoteDispute(quotation?.dispute)?.status === 'REASONABLE'
    ? ` Quản lý dịch vụ đã kết luận báo giá hợp lý, nên nếu từ chối và không sửa, khoản đảm bảo ${amount} sẽ được giữ lại.`
    : ` Khoản đảm bảo ${amount} được chuyển Quản lý dịch vụ xem xét, chưa tự động bị thu.`;
}
