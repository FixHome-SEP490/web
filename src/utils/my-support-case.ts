// N01 "Hỗ trợ FixHome" tab: wording and query helpers for the customer's or technician's own support cases.
import { ref } from 'vue';
import type { MySupportCase, MySupportThread, SupportCaseScope, SupportCaseStatus, SupportGeneralCategory } from '../api/support-cases.api';
import { getHttpStatus } from '../api/client';
import { caseRowTypeLabel, type ComplaintRole } from './order-complaint';
import { orderSupportPath, readSupportCaseIdQuery } from './support-link';

export const MY_SUPPORT_PAGE_SIZE = 20;

/**
 * Filter chips: one server `status` each (no client-side merge, which would break totals and paging). "Tất cả" reads
 * `mine/threads` (unread count per row, newest activity first); threads has no status filter, so a status chip reads
 * `mine?status=` instead, whose rows carry no unread count.
 */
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

/** Topics of a general case (N01, Backend 123187d). */
export const GENERAL_CATEGORY_LABELS: Record<SupportGeneralCategory, string> = {
  account_login: 'Tài khoản / đăng nhập',
  profile_kyc: 'Hồ sơ / xác minh danh tính',
  app_issue: 'Ứng dụng',
  wallet_payment: 'Tiền nạp / rút',
  booking_help: 'Đặt dịch vụ',
  other: 'Khác',
};

/** The topics this reader may pick. "Đặt dịch vụ" is for customers only (PO default 0.2.1). */
export function generalCategoryOptions(role: ComplaintRole): SupportGeneralCategory[] {
  const all = Object.keys(GENERAL_CATEGORY_LABELS) as SupportGeneralCategory[];
  return role === 'customer' ? all : all.filter((key) => key !== 'booking_help');
}

export function isGeneralCase(item: Pick<MySupportCase, 'scope'>): boolean {
  return item.scope === 'GENERAL';
}

export function isHistoricalAppeal(item: Pick<MySupportCase, 'scope'>): boolean {
  return item.scope === 'HISTORICAL_APPEAL';
}

/**
 * Chip text. "Đã đóng" is for a general case, which has nothing to refuse; a rejected case about an order (or an
 * appeal) keeps the order card's wording (OrderComplaintPanel). An older server sends no scope: a case with no order
 * then reads as general.
 */
export function mySupportStatusLabel(item: Pick<MySupportCase, 'status' | 'serviceOrderId' | 'bookingId'> & { scope?: SupportCaseScope }): string {
  switch (item.status) {
    case 'open': return 'Đã tiếp nhận';
    case 'in_review': return 'Đang xử lý';
    case 'resolved': return 'Đã giải quyết';
    case 'rejected': {
      const general = item.scope ? item.scope === 'GENERAL' : !isOrderLinkedCase(item);
      return general ? 'Đã đóng' : 'Đã đóng, không chấp nhận yêu cầu';
    }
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
export function mySupportContextLabel(
  item: Pick<MySupportCase, 'caseType' | 'target' | 'serviceOrderId' | 'bookingId' | 'scope' | 'category'>,
  role: ComplaintRole,
): string {
  // E7: an appeal never shows the title or order code the service manager sees.
  if (isHistoricalAppeal(item)) return 'Khiếu nại sau hủy';
  if (isGeneralCase(item)) return item.category ? `Hỗ trợ chung · ${GENERAL_CATEGORY_LABELS[item.category]}` : 'Hỗ trợ chung';
  const type = caseRowTypeLabel(item, role) || 'Yêu cầu hỗ trợ';
  if (item.serviceOrderId) return `Đơn ${shortRef(item.serviceOrderId)} · ${type}`;
  if (item.bookingId) return `Lịch hẹn ${shortRef(item.bookingId)} · ${type}`;
  return type;
}

/** One row of the tab's list, from either source (threads for "Tất cả", the case list for a status chip). */
export interface MySupportListRow {
  id: string;
  caseType: MySupportCase['caseType'];
  target?: MySupportCase['target'];
  scope?: SupportCaseScope;
  category?: SupportGeneralCategory | null;
  serviceOrderId: string | null;
  bookingId: string | null;
  status: SupportCaseStatus;
  /** Line 2: the newest message (threads) or the request text (case list). */
  summary: string;
  /** When the row last changed: newest activity (threads) or `updatedAt` (case list). */
  time: string;
  /** FixHome messages I have not read; null when the source does not say (a status chip). */
  unreadCount: number | null;
}

export function mySupportRowFromThread(thread: MySupportThread): MySupportListRow {
  const last = thread.lastMessage;
  const summary = !last ? 'Chưa có tin nhắn' : last.mine ? `Bạn: ${last.preview}` : last.fromFixHome ? `FixHome: ${last.preview}` : last.preview;
  return {
    id: thread.caseId, caseType: thread.caseType, target: thread.target ?? null, scope: thread.scope, category: thread.category,
    serviceOrderId: thread.serviceOrderId, bookingId: thread.bookingId, status: thread.caseStatus,
    summary, time: thread.activityAt, unreadCount: thread.unreadCount,
  };
}

export function mySupportRowFromCase(item: MySupportCase): MySupportListRow {
  return {
    id: item.id, caseType: item.caseType, target: item.target ?? null, scope: item.scope, category: item.category,
    serviceOrderId: item.serviceOrderId, bookingId: item.bookingId, status: item.status,
    summary: item.reason, time: item.updatedAt, unreadCount: null,
  };
}

/** The order page's "Hỗ trợ đơn này" card at this case, or null when this reader has no page for it. */
export function mySupportOrderPath(item: MySupportCase, role: ComplaintRole): string | null {
  if (isHistoricalAppeal(item) || isGeneralCase(item)) return null;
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
  /** `new=1`: the "Liên hệ hỗ trợ" form is open (never together with a case). */
  compose: boolean;
  /** Topic to start the form with (`category=`), e.g. from "Mở yêu cầu mới" of a closed general case. */
  category: SupportGeneralCategory | null;
}

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

/** Reads the tab's own query; anything malformed falls back to the default. */
export function readMySupportQuery(query: Record<string, unknown>): MySupportQuery {
  const rawPage = Number(first(query.page));
  const rawStatus = first(query.status);
  const rawCategory = first(query.category);
  const caseId = readSupportCaseIdQuery(query.caseId);
  const compose = !caseId && first(query.new) === '1';
  return {
    caseId,
    compose,
    category: compose && typeof rawCategory === 'string' && rawCategory in GENERAL_CATEGORY_LABELS
      ? rawCategory as SupportGeneralCategory : null,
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

/** What a general-case or appeal send failed with, read from the error code (never the message). */
export type ScopedCaseFailure =
  | 'open_limit' | 'command_reused' | 'rate_limited' | 'invalid' | 'forbidden' | 'not_found' | 'unavailable' | 'retryable';

export function scopedCaseFailure(error: unknown): ScopedCaseFailure {
  const response = typeof error === 'object' && error !== null && 'response' in error
    ? (error as { response?: { status?: unknown; data?: { error?: { code?: unknown } } } }).response : undefined;
  const status = typeof response?.status === 'number' ? response.status : undefined;
  const code = typeof response?.data?.error?.code === 'string' ? response.data.error.code : '';
  if (code === 'SUPPORT_OPEN_CASE_LIMIT') return 'open_limit';
  if (code === 'SUPPORT_COMMAND_REUSED') return 'command_reused';
  if (code === 'SUPPORT_ACTION_UNAVAILABLE') return 'unavailable';
  if (code === 'OWNERSHIP_DENIED' || status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status === 400 || status === 422) return 'invalid';
  if (status === 401 || status === 403) return 'forbidden';
  return 'retryable';
}

export const SCOPED_REUSED_TEXT = 'Yêu cầu này đã được gửi với nội dung khác. Hãy sửa lại nội dung rồi gửi lại.';
export const SCOPED_RATE_LIMIT_TEXT = 'Bạn gửi hơi nhanh. Đợi một chút rồi thử lại.';
export const SCOPED_RETRY_TEXT = 'Chưa chắc yêu cầu đã được gửi. Bấm Gửi lại, hệ thống sẽ không tạo trùng.';

/**
 * A note for the support tab to show once it opens a case, set by the screen that sent the request just before it
 * navigates there (the appeal on a cancelled job lives on another page).
 */
export type MySupportNotice = { caseId: string; kind: 'created' | 'replayed' | 'appeal_reused' };
export const pendingMySupportNotice = ref<MySupportNotice | null>(null);

export function mySupportNoticeText(notice: MySupportNotice): string {
  switch (notice.kind) {
    case 'created': return `Đã gửi yêu cầu ${shortRef(notice.caseId)}. FixHome sẽ trả lời ngay trong yêu cầu này. Bạn sẽ nhận thông báo khi có tin mới.`;
    case 'replayed': return 'Yêu cầu này đã được gửi trước đó.';
    case 'appeal_reused': return 'Bạn đã có một khiếu nại đang mở cho đơn này. Hãy nhắn tiếp tại đây.';
  }
}

/** Where a customer or technician opens the "Liên hệ hỗ trợ" form (the Messages page, no route of its own). */
export function contactSupportPath(role: ComplaintRole): string {
  return `${role === 'technician' ? '/tech' : '/app'}/messages?tab=support&new=1`;
}

export function mySupportListPath(role: ComplaintRole): string {
  return `${role === 'technician' ? '/tech' : '/app'}/messages?tab=support`;
}

/** Anchor of the L03 appeal on a cancelled job's summary; the jobs list links to it ("Khiếu nại sau hủy ›"). */
export const HISTORICAL_APPEAL_ANCHOR = 'khieu-nai-sau-huy';
