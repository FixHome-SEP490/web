import type { WalletLedgerFilters } from '../api/wallet.api';

/** L08: what the SM picked in the wallet history; days are Vietnam calendar days (YYYY-MM-DD), both included. */
export interface WalletLedgerPick {
  dateFrom: string;
  dateTo: string;
  /** An order's id (UUID) or its exact code, as typed. */
  order: string;
}

export const EMPTY_LEDGER_PICK: WalletLedgerPick = { dateFrom: '', dateTo: '', order: '' };

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ORDER_CODE_MAX = 40;

function isDay(day: string): boolean {
  const m = DAY.exec(day);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** 00:00 of that Vietnam day, with its offset: the server refuses an instant without a time zone. */
export function vnDayStart(day: string): string {
  return `${day}T00:00:00+07:00`;
}

/** 00:00 Vietnam time of the next day: the last day picked counts in full, and dateTo is exclusive. */
export function vnNextDayStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return vnDayStart(next.toISOString().slice(0, 10));
}

/** A Vietnamese sentence when the pick cannot be sent as is, otherwise null. */
export function ledgerPickProblem(pick: WalletLedgerPick): string | null {
  if (pick.dateFrom && !isDay(pick.dateFrom)) return '“Từ ngày” chưa đúng định dạng ngày.';
  if (pick.dateTo && !isDay(pick.dateTo)) return '“Đến ngày” chưa đúng định dạng ngày.';
  if (pick.dateFrom && pick.dateTo && pick.dateFrom > pick.dateTo) return '“Từ ngày” không được sau “Đến ngày”.';
  if (pick.order.trim().length > ORDER_CODE_MAX) return `Mã đơn dài tối đa ${ORDER_CODE_MAX} ký tự.`;
  return null;
}

/** Why wallet lines cannot be traced to their order, naming the missing right. The server needs both rights. */
export function orderLinkProblem(canReadOrder: boolean, canReadInvoice: boolean): string {
  const right = canReadOrder && !canReadInvoice ? 'xem hóa đơn liên quan'
    : canReadInvoice && !canReadOrder ? 'xem đơn liên quan'
      : 'xem đơn liên quan và quyền xem hóa đơn liên quan';
  return `Tài khoản của bạn chưa có quyền ${right}, nên chưa lọc được theo mã đơn và chưa mở được đơn từ lịch sử ví. Hãy nhờ quản trị viên cấp quyền.`;
}

export function hasLedgerPick(pick: WalletLedgerPick): boolean {
  return Boolean(pick.dateFrom || pick.dateTo || pick.order.trim());
}

/** The server's filters for a pick: an id goes as serviceOrderId, anything else as the exact orderCode, never both. */
export function ledgerFilters(pick: WalletLedgerPick, type: string): WalletLedgerFilters {
  const filters: WalletLedgerFilters = {};
  if (type && type !== 'ALL') filters.type = type;
  if (pick.dateFrom) filters.dateFrom = vnDayStart(pick.dateFrom);
  if (pick.dateTo) filters.dateTo = vnNextDayStart(pick.dateTo);
  const order = pick.order.trim();
  if (order) {
    if (UUID.test(order)) filters.serviceOrderId = order;
    else filters.orderCode = order;
  }
  return filters;
}
