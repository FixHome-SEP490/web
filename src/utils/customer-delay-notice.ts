import type { DelayNoticeView, DelayReasonCode, ServiceOrderItem } from '../api/orders.api';
import { vnClock, vnDateTimeString, isSameVnDay } from './vn-time';

// What a customer sees when the technician, still on another job, reports their order late (PO 31/10/2026).

type DelayedOrder = Pick<ServiceOrderItem, 'status' | 'delayNotice' | 'arrivalVerified' | 'technician' | 'workStopped' | 'operationalDisposition'>;

const REASON_TEXT: Record<DelayReasonCode, string> = {
  new_fault_found: 'phát sinh lỗi thêm',
  waiting_parts: 'chờ linh kiện',
  repair_longer: 'sửa lâu hơn dự kiến',
  other: 'lý do khác',
};
export const customerDelayReason = (code: DelayReasonCode | null | undefined): string => (code && REASON_TEXT[code]) || REASON_TEXT.other;

/** The notice while the order still waits for the technician who sent it; null once it no longer matters. */
export function activeDelayNotice(order: DelayedOrder | null | undefined): DelayNoticeView | null {
  const notice = order?.delayNotice;
  if (!order || !notice || !(notice.minutes > 0)) return null;
  if (!['ACCEPTED', 'EN_ROUTE'].includes(String(order.status).toUpperCase())) return null;
  if (!order.technician || order.arrivalVerified || order.workStopped || order.operationalDisposition === 'STOPPED') return null;
  return notice.decision === null || notice.decision === 'wait' ? notice : null;
}

export const isDelayUnanswered = (order: DelayedOrder | null | undefined): boolean => activeDelayNotice(order)?.decision === null;

/**
 * The reported device that speaks for the visit. The server keeps the notice on that device only and "wait" on it
 * postpones the whole visit, so only the newest notice is asked about. Nothing is asked once the technician is there.
 */
export function visitDelayedOrder<T extends DelayedOrder>(orders: readonly T[]): T | null {
  if (orders.some(order => order.arrivalVerified || String(order.status).toUpperCase() === 'UNDER_REPAIR')) return null;
  const at = (order: T) => new Date(order.delayNotice?.noticedAt ?? 0).getTime() || 0;
  return orders.filter(order => activeDelayNotice(order)).sort((a, b) => at(b) - at(a))[0] ?? null;
}

/** Hour only for today, with the date otherwise. */
export const delayTimeText = (value: string, now: Date): string => isSameVnDay(value, now) ? vnClock(value) : vnDateTimeString(value);
