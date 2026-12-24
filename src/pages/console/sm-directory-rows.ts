// L07: the words on one row of the directory drawers (orders, bookings,
// support cases, warranty claims). The main line is what the work is about
// (the service, the kind of request); the second line carries the code, the
// status in Vietnamese and the date. Support cases and warranty claims have
// no code in the database, so no stand-in code is ever shown for them.
import type {
  DirectoryContext,
  DirectoryBookingRef,
  DirectoryOrderRef,
  DirectorySupportRef,
  DirectoryWarrantyRef,
} from '../../api/sm-directory.api';
import type { SupportCaseStatus, SupportCaseType } from '../../api/support-cases.api';
import { bookingStatusLabel, orderStatusLabel } from '../../components/console/console-labels';
import { claimStatusMeta } from '../../utils/warranty-claim';
import { guaranteeDecisionCodeLabels, resolutionCodeLabels, supportCaseStatusLabels, supportCaseTypeLabels, technicianReportCodeLabels } from './support-cases.utils';
import { vnDateString, vnDateTimeString } from '../../utils/vn-time';

export interface DirectoryRowText {
  title: string;
  meta: string;
}

const text = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? '').trim();
  return trimmed === '' ? null : trimmed;
};

const join = (parts: Array<string | null | undefined>): string =>
  parts.filter((part): part is string => !!part).join(' · ');

/** `when`: the drawer's recent work shows the day it was created; the schedule shows the visit time. */
export function orderRowText(order: DirectoryOrderRef, when: 'created' | 'scheduled' = 'created'): DirectoryRowText {
  const service = text(order.serviceName);
  const code = text(order.code);
  const date = when === 'scheduled'
    ? (order.scheduledAt ? vnDateTimeString(order.scheduledAt) : null)
    : (order.createdAt ? vnDateString(order.createdAt) : null);
  return {
    title: service ?? code ?? 'Đơn sửa chữa',
    meta: join([service ? code : null, orderStatusLabel(order.status), date]),
  };
}

export function bookingRowText(booking: DirectoryBookingRef): DirectoryRowText {
  const date = booking.scheduledAt
    ? vnDateTimeString(booking.scheduledAt)
    : booking.createdAt ? vnDateString(booking.createdAt) : null;
  return {
    title: text(booking.serviceName) ?? 'Lịch đặt dịch vụ',
    meta: join([text(booking.code), bookingStatusLabel(booking.status), date]),
  };
}

export function supportStatusLabel(status: string | null | undefined): string {
  return supportCaseStatusLabels[String(status ?? '').trim().toLowerCase() as SupportCaseStatus]
    ?? 'Trạng thái chưa xác định';
}

export function supportRowText(item: DirectorySupportRef): DirectoryRowText {
  const type = supportCaseTypeLabels[String(item.type ?? '').trim().toLowerCase() as SupportCaseType];
  return {
    title: type ?? 'Yêu cầu hỗ trợ',
    meta: join([text(item.code), supportStatusLabel(item.status), item.createdAt ? vnDateString(item.createdAt) : null]),
  };
}

/** L07(a): the reason picked and the conclusion, in plain words; a code without a label is left out. */
export function supportCodesText(item: DirectorySupportRef): string {
  const reason = item.reasonCode ? (technicianReportCodeLabels as Record<string, string>)[item.reasonCode] : undefined;
  const resolution = item.resolutionCode ? resolutionCodeLabels[item.resolutionCode] ?? guaranteeDecisionCodeLabels[item.resolutionCode] : undefined;
  return join([reason ? `Lý do: ${reason}` : null, resolution ? `Kết luận: ${resolution}` : null]);
}

/**
 * L07(a): the line about what a case or claim belongs to. `restricted` (or no context) says nothing at all; a
 * missing parent says so without guessing; `orderId` is the order to link when the viewer may open orders.
 */
export function directoryContextLine(context: DirectoryContext | null | undefined): { text: string; orderId: string | null } | null {
  if (!context || context.kind === 'restricted') return null;
  if (context.kind === 'general') return { text: 'Hỗ trợ chung', orderId: null };
  if (context.kind === 'order') {
    if (context.orderMissing || !context.order) return { text: 'Đơn sửa chữa không còn dữ liệu', orderId: null };
    return { text: join([text(context.order.code) ?? 'Đơn sửa chữa', text(context.order.serviceName)]), orderId: context.order.id };
  }
  if (context.bookingMissing || !context.booking) return { text: 'Lịch đặt không còn dữ liệu', orderId: null };
  return { text: join(['Lịch đặt', text(context.booking.serviceName)]), orderId: null };
}

export function warrantyRowText(claim: DirectoryWarrantyRef): DirectoryRowText {
  const date = claim.scheduledAt
    ? `Hẹn ${vnDateTimeString(claim.scheduledAt)}`
    : claim.createdAt ? `Gửi ${vnDateString(claim.createdAt)}` : null;
  return {
    title: 'Phiếu bảo hành',
    meta: join([text(claim.code), claimStatusMeta(String(claim.status ?? '').trim().toLowerCase()).label, date]),
  };
}

/** The schedule's time zone in plain words; only the zone the server uses today has a name. */
export function scheduleTimeZoneLabel(timeZone: string | null | undefined): string | null {
  return timeZone === 'Asia/Ho_Chi_Minh' ? 'Giờ Việt Nam' : null;
}

// ---- L07e: the compact drawers

/** The server sends at most this many rows per drawer list; a full list may hide more. */
export const DIRECTORY_LIST_CAP = 10;
/** Rows a drawer list shows before "Xem thêm". */
export const DIRECTORY_ROWS_SHOWN = 5;

/** The number next to a drawer heading: the rows received, "10+" when the server's cap is reached (never a total). */
export function directoryCountLabel(count: number): string {
  return count >= DIRECTORY_LIST_CAP ? `${DIRECTORY_LIST_CAP}+` : String(count);
}

/** "TP. Hồ Chí Minh (3 quận) · Bình Dương (1 quận)", provinces in the order received. */
export function serviceAreaSummary(areas: ReadonlyArray<{ provinceCode: string; provinceName: string; districtCode: string }>): string {
  const provinces = new Map<string, { name: string; districts: Set<string> }>();
  for (const area of areas) {
    const key = area.provinceCode || area.provinceName;
    const entry = provinces.get(key) ?? { name: area.provinceName, districts: new Set<string>() };
    entry.districts.add(area.districtCode);
    provinces.set(key, entry);
  }
  return [...provinces.values()].map((entry) => `${entry.name} (${entry.districts.size} quận)`).join(' · ');
}

/** Working hours of one weekday (0 = Sunday), "08:00–12:00, 13:00–18:00"; empty when there is none. */
export function workingHoursOn(slots: ReadonlyArray<{ dayOfWeek: number; startTime: string; endTime: string }>, weekday: number): string {
  return slots
    .filter((slot) => slot.dayOfWeek === weekday)
    .map((slot) => `${slot.startTime}–${slot.endTime}`)
    .join(', ');
}

/** L07(b): one plain sentence per refusal of the exact phone/email look-up. */
export function contactLookupErrorText(status: number | null | undefined): string {
  switch (status) {
    case 400: return 'Số điện thoại hoặc email chưa đúng. Nhập đủ số (ví dụ 0901234567) hoặc email đầy đủ, không kèm tên.';
    case 403: return 'Bạn không có quyền tra cứu theo số điện thoại hoặc email.';
    case 429: return 'Bạn đã tra cứu theo số điện thoại hoặc email quá 30 lần trong 10 phút. Thử lại sau ít phút.';
    case 503: return 'Hệ thống chưa ghi được nhật ký tra cứu nên chưa trả kết quả. Thử lại sau.';
    default: return 'Chưa tra cứu được theo số điện thoại hoặc email. Thử lại sau.';
  }
}

export function contactMatchText(match: 'phone' | 'email' | null): string {
  if (match === 'email') return 'Kết quả khớp đúng email. Bộ lọc khác không áp dụng khi tra theo email.';
  if (match === 'phone') return 'Kết quả khớp đúng số điện thoại. Bộ lọc khác không áp dụng khi tra theo số.';
  return 'Kết quả tra theo số điện thoại hoặc email. Bộ lọc khác không áp dụng.';
}
