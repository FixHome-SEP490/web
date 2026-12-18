// Extra-work draft rules, same as mobile CostItemEditor. NOT RUN in this change (static checks only).
import { describe, expect, it } from 'vitest';
import {
  addExtraCostOption,
  blankExtraCostRow,
  checkExtraCostDraft,
  extraCostRowsFromRecord,
  extraCostRowsToItems,
  extraCostTotal,
  groupExtraLaborOptions,
} from '../src/utils/extra-cost-rows';
import type { AdditionalCostRecord, ExtraLaborOption } from '../src/api/orders.api';

const option: ExtraLaborOption = { serviceId: 's1', serviceName: 'Vệ sinh máy lạnh', variantCode: 'AC-01-02', scopeVi: 'Một máy', laborPriceVnd: 300000, warrantyDays: 30 };

describe('extra-work rows', () => {
  it('puts a listed service in place of the untouched blank row and sends only its quantity', () => {
    const rows = addExtraCostOption([blankExtraCostRow()], option);
    expect(rows).toHaveLength(1);
    rows[0].quantity = '2';
    expect(extraCostRowsToItems(rows)).toEqual([{ description: 'Vệ sinh máy lạnh - Một máy', quantity: 2, unitPrice: 300000, serviceId: 's1', variantCode: 'AC-01-02' }]);
    expect(extraCostTotal(rows)).toBe(600000);
  });

  it('requires a reason, content and a whole-number price on a typed line, never reading empty as 0', () => {
    const row = { ...blankExtraCostRow(), description: 'Hàn ống', unitPrice: '' , quantity: '1' };
    const typed = { ...blankExtraCostRow(), description: 'Thay dây', unitPrice: '12a' };
    const check = checkExtraCostDraft('  ', [row, typed]);
    expect(check.ok).toBe(false);
    expect(check.reason).toBe('Nhập lý do phát sinh để khách hàng hiểu vì sao cần thêm chi phí.');
    expect(check.rows[row.key].unitPrice).toBe('Nhập đơn giá bằng số nguyên (đ).');
    expect(check.rows[typed.key].unitPrice).toBeDefined();
    expect(extraCostTotal([row])).toBeNull();
  });

  it('limits quantity to 1-1000 and warranty to 0-3650 days, blank warranty meaning the default', () => {
    const row = { ...blankExtraCostRow(), description: 'Hàn', unitPrice: '100000', quantity: '1001', warrantyDays: '4000' };
    const check = checkExtraCostDraft('Lý do', [row]);
    expect(check.rows[row.key].quantity).toBe('Nhập số lượng từ 1 đến 1000.');
    expect(check.rows[row.key].warrantyDays).toBeDefined();
    const ok = { ...row, quantity: '3', warrantyDays: '' };
    expect(checkExtraCostDraft('Lý do', [ok]).ok).toBe(true);
    expect(extraCostRowsToItems([ok])).toEqual([{ description: 'Hàn', quantity: 3, unitPrice: 100000, warrantyDays: null }]);
  });

  it('needs at least one line', () => {
    expect(checkExtraCostDraft('Lý do', [blankExtraCostRow()]).form).toBe('Thêm ít nhất 1 hạng mục phát sinh.');
  });

  it('keeps listed lines as listed when revising', () => {
    const record = { items: [
      { id: 'i1', type: 'LABOR', description: 'Vệ sinh', quantity: 2, unitPrice: 300000, lineTotal: 600000, priceSource: 'catalog', serviceId: 's1', variantCode: 'AC-01-02', scopeSnapshot: 'Một máy' },
      { id: 'i2', type: 'LABOR', description: 'Hàn', quantity: 1, unitPrice: 100000, lineTotal: 100000, priceSource: 'custom' },
    ] } as unknown as AdditionalCostRecord;
    const rows = extraCostRowsFromRecord(record);
    expect(rows[0]).toMatchObject({ serviceId: 's1', variantCode: 'AC-01-02', quantity: '2' });
    expect(rows[1].serviceId).toBeUndefined();
  });

  it('groups listed services by category and searches without accents', () => {
    const other = { ...option, serviceId: 's2', serviceName: 'Sửa tủ lạnh', scopeVi: null };
    const groups = groupExtraLaborOptions([option, other], id => (id === 's1' ? 'Máy lạnh' : null));
    expect(groups.map(group => group.name)).toEqual(['Máy lạnh', 'Dịch vụ khác']);
    expect(groupExtraLaborOptions([option, other], () => null, 've sinh')[0].options).toEqual([option]);
  });
});
