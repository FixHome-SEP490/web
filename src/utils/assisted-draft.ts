// D2: wording shared by the service manager's "Soạn đơn hộ khách" form, the card in the support chat and the customer's review.
import type { AssistedAvailability, AssistedDraft, AssistedDraftStatus, AssistedQuote, AssistedQuoteLine } from '../api/assisted-booking-drafts.api';
import { SLOT_LABELS, type BookingMode, type BookingSlot } from './booking-session';
import { formatCurrencyVND } from './formatters';
import { deviceMayNeedInspection } from './inspection-fee';

export const SLOT_NAMES: Record<BookingSlot, string> = { morning: 'Sáng', afternoon: 'Chiều', evening: 'Tối' };
export const SLOT_HOURS: Record<BookingSlot, string> = { morning: '08:00–12:00', afternoon: '13:00–18:00', evening: '18:00–23:00' };

/** A draft's arrival, or a request's: "Tới ngay" has no day and no session. */
export interface DraftSchedule { mode?: BookingMode; date?: string | null; slot?: BookingSlot | null }

/** "Sáng 26/12" from a Vietnam day key and a session, or "Tới ngay". */
export function draftScheduleLabel(draft: DraftSchedule): string {
  if (draft.mode === 'urgent') return 'Tới ngay';
  const day = draft.date && /^\d{4}-\d{2}-\d{2}$/.test(draft.date) ? `${draft.date.slice(8, 10)}/${draft.date.slice(5, 7)}` : '';
  const slot = draft.slot ? SLOT_NAMES[draft.slot] : '';
  return [slot, day].filter(Boolean).join(' ') || 'Chưa rõ buổi';
}

/** "Vệ sinh máy lạnh · 1 × 250.000 ₫" or, without a firm price, the on-site quote line. */
export function quoteLineText(line: AssistedQuoteLine): string {
  const price = line.unitPriceVnd !== null ? `${line.quantity} × ${formatCurrencyVND(line.unitPriceVnd)}` : `${line.quantity} · thợ kiểm tra và báo giá tại nhà`;
  return `${line.serviceName} · ${price}`;
}

export const SM_DRAFT_STATUS_LABELS: Record<AssistedDraftStatus, string> = {
  PENDING: 'Chờ khách xác nhận',
  ACCEPTED: 'Khách đã xác nhận',
  DECLINED: 'Khách từ chối',
  WITHDRAWN: 'Đã rút',
  EXPIRED: 'Hết hạn',
  INVALIDATED: 'Không còn hiệu lực',
};

export const CUSTOMER_DRAFT_STATUS_LABELS: Record<AssistedDraftStatus, string> = {
  PENDING: 'Chờ bạn xác nhận',
  ACCEPTED: 'Đã đặt lịch',
  DECLINED: 'Bạn đã từ chối',
  WITHDRAWN: 'FixHome đã rút',
  EXPIRED: 'Hết hạn',
  INVALIDATED: 'Không còn hiệu lực',
};

/** FhStatusPill status giving the tone. */
export const DRAFT_PILL_STATUS: Record<AssistedDraftStatus, string> = {
  PENDING: 'PENDING',
  ACCEPTED: 'RESOLVED',
  DECLINED: 'CANCELLED',
  WITHDRAWN: 'CANCELLED',
  EXPIRED: 'CANCELLED',
  INVALIDATED: 'CANCELLED',
};

export function invalidatedReasonLabel(reason: string | null): string {
  switch (reason) {
    case 'CASE_CLOSED': return 'Hồ sơ đã đóng';
    case 'CASE_REASSIGNED': return 'Đổi người phụ trách';
    case 'PROPOSER_REVOKED': return 'Người soạn không còn quyền';
    case 'CUSTOMER_CHANGED': return 'Hồ sơ đổi khách hàng';
    default: return 'Hồ sơ đã thay đổi';
  }
}

/** What became of a draft that ended without a booking, as the customer reads it; empty for the others. */
export function customerDraftEndedText(draft: Pick<AssistedDraft, 'status' | 'declineNote' | 'invalidatedReason'>): string {
  switch (draft.status) {
    case 'DECLINED': return draft.declineNote ? `Bạn đã từ chối. Ghi chú: ${draft.declineNote}` : 'Bạn đã từ chối đơn nháp này.';
    case 'WITHDRAWN': return 'FixHome đã rút đơn nháp này. Không có lịch nào được tạo.';
    case 'EXPIRED': return 'Đơn nháp đã hết hạn. Liên hệ FixHome nếu bạn vẫn cần đặt lịch.';
    case 'INVALIDATED': return `Đơn nháp không còn hiệu lực: ${invalidatedReasonLabel(draft.invalidatedReason).toLowerCase()}.`;
    default: return '';
  }
}

/** Why the request cannot go ahead now, in plain words; empty when every check passes. */
export function availabilityProblems(availability: AssistedAvailability, audience: 'manager' | 'customer'): string[] {
  const problems: string[] = [];
  const customer = audience === 'manager' ? 'Khách' : 'Tài khoản của bạn';
  if (!availability.slotValid) problems.push('Buổi hẹn này không còn đặt được. Chọn buổi khác.');
  if (availability.areaPaused) problems.push('Khu vực của địa chỉ này đang tạm dừng nhận đơn mới.');
  if (!availability.pendingVisitQuotaOk) problems.push(`${customer} đã có đủ 2 lịch đang chờ thợ.`);
  if (availability.customerSuspended) problems.push(`${customer} đang tạm bị khoá đặt lịch.`);
  return problems;
}

/** A job quoted on site needs a few words about the device: the server refuses to book it without them. */
export function needsDescription(quote: AssistedQuote | null, description: string | undefined): boolean {
  return !!quote && quote.lines.some((line) => line.unitPriceVnd === null) && !description?.trim();
}

/** At least one line of the server's price is quoted on site, so the inspection fee may apply. */
export function quoteMayNeedInspection(quote: AssistedQuote | null): boolean {
  return !!quote && quote.lines.some((line) => deviceMayNeedInspection(line.pricingMode, line.variantCode));
}

/** The booking or visit a confirmed draft created, on the customer's pages. */
export function customerDraftBookingPath(draft: { bookingId: string | null; visitGroupId: string | null }): string | null {
  if (draft.bookingId) return `/app/bookings/${encodeURIComponent(draft.bookingId)}`;
  return draft.visitGroupId ? `/app/visits/${encodeURIComponent(draft.visitGroupId)}` : null;
}

/** The same on the console: the row in "Ghép thợ" (the console has no booking page of its own). */
export function consoleDraftUnitPath(draft: { bookingId: string | null; visitGroupId: string | null }): { path: string; query: { unitId: string } } | null {
  const unitId = draft.visitGroupId ?? draft.bookingId;
  return unitId ? { path: '/console/matching', query: { unitId } } : null;
}

/** Address shown on the customer's card: the label and the start of the text (the full text stays in the manager's block). */
export function shortAddress(address: { label: string | null; text: string | null } | null): string {
  if (!address) return 'Địa chỉ đã lưu';
  const text = address.text ?? '';
  const start = text.length > 24 ? `${text.slice(0, 24).trimEnd()}…` : text;
  return [address.label, start].filter(Boolean).join(' – ') || 'Địa chỉ đã lưu';
}

// ── The customer's review before confirming (same wording as the mobile confirmation screen) ──
const WEEKDAYS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const SESSION_NAMES: Record<BookingSlot, string> = { morning: 'Buổi sáng', afternoon: 'Buổi chiều', evening: 'Buổi tối' };

/** "Thứ 6, 26/12/2026 · Buổi sáng (08:00 - 12:00)" from the stored calendar day and session, or "Tới ngay". */
export function customerScheduleText(draft: DraftSchedule): string {
  if (draft.mode === 'urgent') return 'Tới ngay';
  const match = draft.date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(draft.date) : null;
  const day = match ? `${WEEKDAYS[new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])).getUTCDay()]}, ${match[3]}/${match[2]}/${match[1]}` : 'Chưa có ngày';
  const session = draft.slot ? `${SESSION_NAMES[draft.slot]} (${SLOT_LABELS[draft.slot]})` : 'Chưa có buổi';
  return `${day} · ${session}`;
}

/** "Vệ sinh máy lạnh · Gói tiêu chuẩn". */
export function customerLineName(line: AssistedQuoteLine): string {
  return line.scope ? `${line.serviceName} · ${line.scope}` : line.serviceName;
}

/** "1 × 250.000 ₫", or "1 × báo giá sau khi kiểm tra" without a firm price. */
export function customerLineValue(line: AssistedQuoteLine): string {
  return `${line.quantity} × ${line.unitPriceVnd !== null ? formatCurrencyVND(line.unitPriceVnd) : 'báo giá sau khi kiểm tra'}`;
}

/** Lines whose price differs between two quotes (same service and variant); a new line reads "chưa có" before. */
export function changedQuoteLines(before: AssistedQuote | null, after: AssistedQuote): { name: string; from: string; to: string }[] {
  const key = (line: AssistedQuoteLine) => `${line.serviceId}|${line.variantCode ?? ''}`;
  const old = new Map((before?.lines ?? []).map((line) => [key(line), line]));
  return after.lines.flatMap((line) => {
    const previous = old.get(key(line));
    const from = previous ? customerLineValue(previous) : 'chưa có';
    const to = customerLineValue(line);
    return from === to ? [] : [{ name: line.serviceName, from, to }];
  });
}

/** The whole saved address, "Nhà – 12 Lê Lợi, …", for the review (the card itself keeps the short form). */
export function fullAddress(address: { label: string | null; text: string | null } | null): string {
  return address ? [address.label, address.text].filter(Boolean).join(' – ') : '';
}
