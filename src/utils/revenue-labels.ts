// Money words of the admin revenue screens (PO 26/12/2026): revenue is the total bill of completed orders,
// profit is the fees (service fee on labour + parts fee on parts the technician bought), and the platform pays
// the vouchers, so profit after vouchers = fees - voucher subsidy.
import type { AdminRevenueSummary } from '../api/admin-revenue.api';

const money = (value: number) => `${value.toLocaleString('vi-VN')} ₫`;

/** Sublabel of the profit card: the two fees, and profit after vouchers when the server sends it. */
export function profitSublabel(s: AdminRevenueSummary): string {
  const fees = `Phí dịch vụ ${money(s.commission)} · phí linh kiện ${money(s.partsOpsFee)}`;
  return typeof s.platformProfit !== 'number' ? fees : `${fees} · sau voucher ${money(s.platformProfit)}`;
}

/** Orders whose fees are not collected yet; an older server only lets us count unpaid orders. */
export function unpaidOrderCount(s: AdminRevenueSummary): number {
  return typeof s.unpaidOrders === 'number' ? s.unpaidOrders : Math.max(0, s.orders - s.paidOrders);
}

/** Sublabel of the uncollected fees card: split per fee when the server sends it. */
export function unpaidFeesSublabel(s: AdminRevenueSummary): string {
  const count = unpaidOrderCount(s).toLocaleString('vi-VN');
  if (typeof s.unpaidCommission !== 'number' || typeof s.unpaidPartsOpsFee !== 'number') return `${count} đơn chưa thanh toán`;
  return `Phí dịch vụ ${money(s.unpaidCommission)} · phí linh kiện ${money(s.unpaidPartsOpsFee)} · ${count} đơn`;
}
