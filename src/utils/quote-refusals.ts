// Part B words: "Báo giá bị từ chối" report in the technician directory (wireframe approved 24/12).
import type { CsvCell } from './csv-export';
import type { QuoteRefusalRow, QuoteRefusalThresholds } from '../api/quote-refusals.api';
import { formatCurrencyVND } from './formatters';

/** 0.625 → "63%"; unknown → "—" (never 0%). */
export function refusalRateText(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 100)}%`;
}

export function countText(value: number | null): string {
  return value === null ? '—' : String(value);
}

/** "3 · 150.000 ₫", or "0" when nothing was collected; unknown → "—". */
export function inspectionFeesText(fees: QuoteRefusalRow['inspectionFeesPaid']): string {
  if (!fees) return '—';
  if (fees.count === 0) return '0';
  return `${fees.count} · ${formatCurrencyVND(fees.amountVnd)}`;
}

/** "⚑ = tỷ lệ ≥ 50% và ≥ 5 báo giá. Chỉ là báo cáo, không tự chặn." from the server's thresholds. */
export function thresholdNote(thresholds: QuoteRefusalThresholds | null): string {
  if (!thresholds) return 'Chỉ là báo cáo, không tự chặn.';
  return `⚑ = tỷ lệ ≥ ${Math.round(thresholds.rate * 100)}% và ≥ ${thresholds.minQuotations} báo giá. Chỉ là báo cáo, không tự chặn.`;
}

/** The drawer line: "Báo giá 30 ngày: 8 · bị từ chối 5 (63%)". */
export function drawerQuoteLine(row: QuoteRefusalRow, days: number): string {
  return `Báo giá ${days} ngày: ${countText(row.quotations)} · bị từ chối ${countText(row.refused)} (${refusalRateText(row.refusalRate)})`;
}

export const QUOTE_REFUSAL_CSV_HEADER: CsvCell[] = [
  'Mã thợ', 'Thợ', 'Báo giá', 'Bị từ chối', 'Tỷ lệ (%)', 'Phí KT đã thu (lượt)', 'Phí KT đã thu (₫)', 'Vượt ngưỡng',
];

/** Unknown numbers stay empty cells, never 0. */
export function quoteRefusalCsvRow(row: QuoteRefusalRow): CsvCell[] {
  return [
    row.technicianId,
    row.name,
    row.quotations,
    row.refused,
    row.refusalRate === null ? null : Math.round(row.refusalRate * 100),
    row.inspectionFeesPaid?.count ?? null,
    row.inspectionFeesPaid?.amountVnd ?? null,
    row.flagged,
  ];
}

/** The SM drawer's own figure (`quoteStats30d`), said like the report line. */
export function quoteStats30dLine(stats: { quotations: number; refused: number; refusalRate: number | null }): string {
  return `Báo giá 30 ngày: ${stats.quotations} · bị từ chối ${stats.refused} (${refusalRateText(stats.refusalRate)})`;
}
