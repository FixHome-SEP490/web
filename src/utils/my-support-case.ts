// N01 "Hỗ trợ FixHome" tab: wording and query helpers for the customer's or technician's own support cases.
import type { MySupportCase, SupportCaseStatus } from '../api/support-cases.api';
import { getHttpStatus } from '../api/client';
import { complaintTypeLabel, type ComplaintRole } from './order-complaint';
import { orderSupportPath, readSupportCaseIdQuery } from './support-link';

export const MY_SUPPORT_PAGE_SIZE = 20;

/** Filter chips: one server `status` each (no client-side merge, which would break totals and paging). */
export const MY_SUPPORT_FILTERS: readonly { value: SupportCaseStatus | null; label: string }[] = [
  { value: null, label: 'Tất cả' },
  { value: 'open', label: 'Đã tiếp nhận' },
  { value: 'in_review', label: 'Đang xử lý' },
  { value: 'resolved', label: 'Đã giải quyết' },
  { value: 'rejected', label: 'Đã đóng' },
];

const STATUSES: readonly SupportCaseStatus[] = ['open', 'in_review', 'resolved', 'rejected'];

export function isMySupportCaseOpen(item: Pick<MySupportCase, 'status'>): boolean {
  return item.status === 'open' || item.status === 'in_review';
}

/** The case is about one of the reader's orders or bookings. */
export function isOrderLinkedCase(item: Pick<MySupportCase, 'serviceOrderId' | 'bookingId'>): boolean {
  return !!item.serviceOrderId || !!item.bookingId;
}

/**
 * Chip text. A rejected case about an order keeps the order card's wording (OrderComplaintPanel); "Đã đóng" is for a
 * case with nothing to refuse.
 */
export function mySupportStatusLabel(item: Pick<MySupportCase, 'status' | 'serviceOrderId' | 'bookingId'>): string {
  switch (item.status) {
    case 'open': return 'Đã tiếp nhận';
    case 'in_review': return 'Đang xử lý';
    case 'resolved': return 'Đã giải quyết';
    case 'rejected': return isOrderLinkedCase(item) ? 'Đã đóng, không chấp nhận yêu cầu' : 'Đã đóng';
  }
}

/** FhStatusPill status giving the tone: brand, amber, green, grey. */
export function mySupportStatusTone(status: SupportCaseStatus): string {
  switch (status) {
    case 'open': return 'ACCEPTED';
    case 'in_review': return 'PENDING';
    case 'resolved': return 'RESOLVED';
    case 'rejected': return 'CANCELLED';
  }
}

/** First 8 characters of an id, upper case, as everywhere else ("#AB12CD34"). */
export function shortRef(id: string | null | undefined): string {
  const compact = String(id ?? '').replace(/-/g, '');
  return compact ? `#${compact.slice(0, 8).toUpperCase()}` : '';
}

/** Line 1 of a row and the detail title: what the case is about. */
export function mySupportContextLabel(item: MySupportCase, role: ComplaintRole): string {
  const type = complaintTypeLabel(item.caseType, role) || 'Yêu cầu hỗ trợ';
  if (item.serviceOrderId) return `Đơn ${shortRef(item.serviceOrderId)} · ${type}`;
  if (item.bookingId) return `Lịch hẹn ${shortRef(item.bookingId)} · ${type}`;
  return type;
}

/** The order page's "Hỗ trợ đơn này" card at this case, or null when this reader has no page for it. */
export function mySupportOrderPath(item: MySupportCase, role: ComplaintRole): string | null {
  if (role === 'technician') {
    return item.serviceOrderId ? orderSupportPath(`/tech/jobs/${encodeURIComponent(item.serviceOrderId)}`, item.id) : null;
  }
  if (item.serviceOrderId) return orderSupportPath(`/app/orders/${encodeURIComponent(item.serviceOrderId)}`, item.id);
  if (item.bookingId) return orderSupportPath(`/app/bookings/${encodeURIComponent(item.bookingId)}`, item.id);
  return null;
}

export interface MySupportQuery {
  caseId: string | null;
  page: number;
  status: SupportCaseStatus | null;
}

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

/** Reads the tab's own query; anything malformed falls back to the default. */
export function readMySupportQuery(query: Record<string, unknown>): MySupportQuery {
  const rawPage = Number(first(query.page));
  const rawStatus = first(query.status);
  return {
    caseId: readSupportCaseIdQuery(query.caseId),
    page: Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 100000 ? rawPage : 1,
    status: typeof rawStatus === 'string' && (STATUSES as readonly string[]).includes(rawStatus) ? rawStatus as SupportCaseStatus : null,
  };
}

export type MySupportLoadFailure = 'rate_limited' | 'forbidden' | 'not_found' | 'other';

export function mySupportLoadFailure(error: unknown): MySupportLoadFailure {
  const status = getHttpStatus(error);
  if (status === 429) return 'rate_limited';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  return 'other';
}

export const MY_SUPPORT_RATE_LIMIT_TEXT = 'Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.';
