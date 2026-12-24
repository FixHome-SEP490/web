// L07: the words on one row of the directory drawers (orders, bookings,
// support cases, warranty claims). The main line is what the work is about
// (the service, the kind of request); the second line carries the code, the
// status in Vietnamese and the date. Support cases and warranty claims have
// no code in the database, so no stand-in code is ever shown for them.
import type {
  DirectoryBookingRef,
  DirectoryOrderRef,
  DirectorySupportRef,
  DirectoryWarrantyRef,
} from '../../api/sm-directory.api';
import type { SupportCaseStatus, SupportCaseType } from '../../api/support-cases.api';
import { bookingStatusLabel, orderStatusLabel } from '../../components/console/console-labels';
import { claimStatusMeta } from '../../utils/warranty-claim';
import { supportCaseStatusLabels, supportCaseTypeLabels } from './support-cases.utils';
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
