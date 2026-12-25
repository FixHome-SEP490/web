import type { FinanceTraceInvoice, FinanceTraceRefund } from '../api/sm-finance-trace.api';
import type { WalletTransaction } from '../api/wallet.api';

/** The signed movement of one line, from the balances the server stored; null when it cannot be known. */
export function lineMovement(tx: Pick<WalletTransaction, 'signedAmount' | 'balanceBefore' | 'balanceAfter'>): number | null {
  if (typeof tx.signedAmount === 'number' && Number.isSafeInteger(tx.signedAmount)) return tx.signedAmount;
  const moved = Number.isSafeInteger(tx.balanceBefore) && Number.isSafeInteger(tx.balanceAfter) ? tx.balanceAfter - tx.balanceBefore : NaN;
  return Number.isSafeInteger(moved) ? moved : null;
}

/** Sum of the lines' movements; one unknown line makes the sum unknown. */
export function movementTotal(lines: readonly WalletTransaction[]): number | null {
  return sum(lines.map(lineMovement));
}

function sum(values: ReadonlyArray<number | null>): number | null {
  let total = 0;
  for (const value of values) {
    if (value === null) return null;
    total += value;
  }
  return total;
}

/**
 * What went back to the customer's wallet for the order: null when nothing was recorded or the server did not send it.
 * One unreadable amount makes the total unknown. It is shown on its own, never taken off the technician's earning.
 */
export function orderRefund(refunds: Pick<FinanceTraceRefund, 'customerWalletTransactions'> | null | undefined): { count: number; amount: number | null } | null {
  const rows = refunds?.customerWalletTransactions;
  if (!Array.isArray(rows) || !rows.length) return null;
  return { count: rows.length, amount: sum(rows.map((row) => row.amount)) };
}

export interface OrderEarningRow {
  key: 'labor' | 'parts' | 'platformFee' | 'fixHomeParts' | 'shipping' | 'net';
  label: string;
  value: number | null;
}

/**
 * What the technician earns on the order, from the invoice snapshot, by the server's settlement rule: grand total −
 * commission − parts supplied by FixHome − shipping − parts warranty operations fee. A missing figure stays null.
 */
export function orderEarningRows(invoice: FinanceTraceInvoice | null): OrderEarningRow[] {
  const platformFee = invoice ? sum([invoice.commissionAmount, invoice.partsWarrantyOpsFee]) : null;
  const minus = (value: number | null) => (value === null ? null : -value);
  const net = invoice
    ? sum([invoice.grandTotal, minus(platformFee), minus(invoice.fixHomePartsTotal), minus(invoice.shippingFee)])
    : null;
  return [
    { key: 'labor', label: 'Tiền công', value: invoice?.laborTotal ?? null },
    { key: 'parts', label: 'Linh kiện', value: invoice?.partsTotal ?? null },
    { key: 'platformFee', label: 'Hoa hồng, phí nền tảng', value: platformFee },
    // Only when they apply: they explain why "Thực nhận" is lower than labour and parts less the fee.
    ...(invoice?.fixHomePartsTotal ? [{ key: 'fixHomeParts' as const, label: 'Linh kiện do FixHome cung cấp', value: invoice.fixHomePartsTotal }] : []),
    ...(invoice?.shippingFee ? [{ key: 'shipping' as const, label: 'Phí giao linh kiện', value: invoice.shippingFee }] : []),
    { key: 'net', label: 'Thực nhận', value: net },
  ];
}
