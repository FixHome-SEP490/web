import { describe, expect, it } from 'vitest';
import { partWarrantyLabel } from '../src/utils/part-warranty';

describe('partWarrantyLabel', () => {
  it('says what the technician promised, and nothing for a customer-supplied part', () => {
    expect(partWarrantyLabel({ source: 'technician_bought', warrantyDays: 30 })).toBe('Thợ bảo hành 30 ngày');
    expect(partWarrantyLabel({ source: 'technician_bought', warrantyDays: 0 })).toBe('Thợ không bảo hành');
    expect(partWarrantyLabel({ source: 'technician_bought', warrantyDays: null })).toBe('Thợ chưa ghi thời hạn bảo hành');
    expect(partWarrantyLabel({ source: 'customer_supplied', warrantyDays: 30 })).toBeNull();
  });
});
