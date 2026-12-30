import { describe, expect, it } from 'vitest';
import { formatVoucherDateTime } from '../src/components/vouchers/voucher-model';

describe('Console fixes found 30/12/2026', () => {
  it('shows voucher times in Vietnam on the 24-hour clock, never SA/CH', () => {
    expect(formatVoucherDateTime('2026-12-08T18:48:00Z')).toBe('09/12/2026 01:48');
    expect(formatVoucherDateTime('2026-12-09T06:48:00Z')).toBe('09/12/2026 13:48');
    expect(formatVoucherDateTime(null)).toBe('Chưa thiết lập');
    expect(formatVoucherDateTime('not a date')).toBe('Chưa xác định');
  });
});
