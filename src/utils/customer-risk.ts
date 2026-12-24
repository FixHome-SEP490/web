// Service Manager words for the customer risk label (part A, wireframe approved 24/12).
import type {
  CustomerRiskHistoryItem,
  CustomerRiskOverride,
  CustomerRiskReason,
  CustomerRiskWriteFailure,
} from '../api/customer-risk.api';
import { vnDateString, vnDateTimeString } from './vn-time';

const DAY_MS = 24 * 60 * 60 * 1000;

function within(windowDays: number | null): string {
  return windowDays !== null && windowDays > 0 ? ` trong ${windowDays} ngày` : '';
}

/** One reason that is true right now, in words a manager can check against the customer's history. */
export function customerRiskReasonText(reason: CustomerRiskReason): string {
  switch (reason.code) {
    case 'INSPECTION_FEE_OVERDUE':
      return reason.count !== null && reason.count > 0
        ? `Còn ${reason.count} phí kiểm tra quá hạn chưa trả`
        : 'Còn phí kiểm tra quá hạn chưa trả';
    case 'CANCEL_AFTER_ASSIGN':
      return reason.count !== null && reason.count > 0
        ? `Hủy ${reason.count} lần sau khi đã có thợ nhận${within(reason.windowDays)}`
        : `Hủy sau khi đã có thợ nhận${within(reason.windowDays)}`;
    case 'LOW_REPUTATION':
      return reason.points !== null ? `Điểm uy tín thấp (${reason.points} điểm)` : 'Điểm uy tín thấp';
    case 'SELF_CANCEL_STREAK':
      return reason.count !== null && reason.count > 0
        ? `Tự hủy liên tiếp ${reason.count} lịch${within(reason.windowDays)}`
        : `Tự hủy nhiều lịch liên tiếp${within(reason.windowDays)}`;
  }
}

/** "Đang tạm bỏ nhãn tới … · Lý do · người · lúc" */
export function customerRiskOverrideText(override: CustomerRiskOverride): string {
  const parts = [`Đang tạm bỏ nhãn tới ${vnDateTimeString(override.until)}`];
  if (override.reason) parts.push(override.reason);
  if (override.byName) parts.push(override.byName);
  if (override.at) parts.push(vnDateTimeString(override.at));
  return parts.join(' · ');
}

/** The day the label comes back if the manager hides it now for `days` days. */
export function customerRiskOverrideUntil(days: number, now: Date = new Date()): string {
  return vnDateString(new Date(now.getTime() + days * DAY_MS));
}

export function customerRiskHistoryTitle(item: CustomerRiskHistoryItem): string {
  switch (item.action) {
    case 'override':
      if (item.days !== null) return `Tạm bỏ nhãn ${item.days} ngày`;
      return item.until ? `Tạm bỏ nhãn tới ${vnDateTimeString(item.until)}` : 'Tạm bỏ nhãn';
    case 'clear':
      return 'Khôi phục nhãn';
    case 'expired':
      return 'Hết thời gian tạm bỏ nhãn';
    default:
      return 'Thay đổi nhãn';
  }
}

export function customerRiskHistoryMeta(item: CustomerRiskHistoryItem): string {
  return [item.byName, item.at ? vnDateTimeString(item.at) : null].filter(Boolean).join(' · ');
}

export function customerRiskWriteText(failure: CustomerRiskWriteFailure): string {
  switch (failure) {
    case 'forbidden':
      return 'Bạn chưa có quyền thay đổi nhãn rủi ro của khách.';
    case 'conflict':
      return 'Nhãn của khách vừa thay đổi. Đã tải lại trạng thái mới, bạn xem lại trước khi làm tiếp.';
    case 'reused':
      return 'Yêu cầu này đã được gửi với nội dung khác. Bạn bấm lại để gửi yêu cầu mới.';
    case 'invalid':
      return 'Thông tin chưa hợp lệ. Bạn kiểm tra số ngày và lý do (10–500 ký tự).';
    default:
      return 'Chưa lưu được thay đổi. Bạn thử lại sau ít phút.';
  }
}

/** Matching queue line: "⚠ Khách có rủi ro cao · N thợ từ chối · M lời mời hết hạn" (the mark is drawn apart). */
export function matchingRiskLineText(row: { refusedCount?: number; expiredInviteCount?: number }): string {
  const parts = ['Khách có rủi ro cao'];
  if (row.refusedCount !== undefined) parts.push(`${row.refusedCount} thợ từ chối`);
  if (row.expiredInviteCount !== undefined) parts.push(`${row.expiredInviteCount} lời mời hết hạn`);
  return parts.join(' · ');
}

/** "Mở khách ›": the customer look-up, searched by code and opened on this customer. */
export function customerDirectoryLink(customer: { id: string; code: string | null }): { path: string; query: Record<string, string> } {
  const query: Record<string, string> = { customer: customer.id };
  if (customer.code) query.q = customer.code;
  return { path: '/console/directory/customers', query };
}
