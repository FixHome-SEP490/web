// Customer sees where an extra-work price comes from, as on mobile. NOT RUN in this change (static checks only).
import { describe, expect, it } from 'vitest';
import { extraCostPriceLabel, extraCostScopeText, legacyPartSourceLabel } from '../src/utils/extra-cost-label';

describe('extra-work price source label', () => {
  it('names a FixHome listed service and a technician price', () => {
    expect(extraCostPriceLabel({ type: 'LABOR', priceSource: 'catalog' })).toBe('Giá niêm yết FixHome');
    expect(extraCostPriceLabel({ type: 'LABOR', priceSource: 'custom' })).toBe('Giá thợ tự đề xuất');
    expect(extraCostPriceLabel({ type: 'LABOR', priceSource: null })).toBe('Công thợ');
  });

  it('shows the frozen scope only for a listed service', () => {
    expect(extraCostScopeText({ priceSource: 'catalog', scopeSnapshot: 'Một máy, dưới 2 HP' })).toBe('Phạm vi: Một máy, dưới 2 HP');
    expect(extraCostScopeText({ priceSource: 'custom', scopeSnapshot: 'x' })).toBeNull();
  });

  it('keeps the old supplier label only on old parts lines', () => {
    expect(extraCostPriceLabel({ type: 'PARTS_EQUIPMENT', priceSource: null })).toBeNull();
    expect(legacyPartSourceLabel({ type: 'PARTS_EQUIPMENT', partSource: 'external' })).toBe('Linh kiện ngoài');
    expect(legacyPartSourceLabel({ type: 'LABOR', partSource: 'fixhome' })).toBeNull();
  });
});
