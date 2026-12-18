import type { AdditionalCostRecord } from '../api/orders.api';

type ExtraCostItem = AdditionalCostRecord['items'][number];

/**
 * Where the price of an extra-work labor line comes from, as mobile shows it: a FixHome listed service, or a price the
 * technician typed. An older line without a source reads "Công thợ". Parts lines (old data only) get no price label.
 */
export function extraCostPriceLabel(item: Pick<ExtraCostItem, 'type' | 'priceSource'>): string | null {
  if (item.type !== 'LABOR') return null;
  if (item.priceSource === 'catalog') return 'Giá niêm yết FixHome';
  if (item.priceSource === 'custom') return 'Giá thợ tự đề xuất';
  return 'Công thợ';
}

/** "Phạm vi: …" under a listed-service line, when the server froze what the price covers. */
export function extraCostScopeText(item: Pick<ExtraCostItem, 'priceSource' | 'scopeSnapshot'>): string | null {
  return item.priceSource === 'catalog' && item.scopeSnapshot ? `Phạm vi: ${item.scopeSnapshot}` : null;
}

/** Old parts lines keep their supplier label so earlier records still read correctly. */
export function legacyPartSourceLabel(item: Pick<ExtraCostItem, 'type' | 'partSource'>): string | null {
  if (item.type === 'LABOR') return null;
  if (item.partSource === 'external') return 'Linh kiện ngoài';
  if (item.partSource === 'fixhome') return 'Linh kiện FixHome';
  return null;
}
