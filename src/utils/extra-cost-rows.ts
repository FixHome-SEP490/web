import type { AdditionalCostRecord, ExtraCostItemPayload, ExtraLaborOption } from '../api/orders.api';

/**
 * Extra-work ("phát sinh") draft rows, same rules as mobile `CostItemEditor` and the quotation validator:
 * labor only; a row picked from the FixHome list ("Dịch vụ có giá sẵn") changes only its quantity; a typed row
 * ("Lỗi hoặc việc khác") has content, unit price and optional warranty. Numbers stay strings until sent, so an empty
 * or invalid price is never read as 0.
 */
export interface ExtraCostRow {
  key: string;
  description: string;
  quantity: string;
  unitPrice: string;
  warrantyDays: string;
  /** Set on a listed-service row: name and price are read-only, the server prices it. */
  serviceId?: string;
  variantCode?: string | null;
  scopeVi?: string | null;
}

export interface ExtraCostRowErrors {
  description?: string;
  quantity?: string;
  unitPrice?: string;
  warrantyDays?: string;
}

export const EXTRA_COST_MAX_ITEMS = 100;
export const EXTRA_COST_MAX_PHOTOS = 10;
export const EXTRA_COST_MAX_QUANTITY = 1000;
export const EXTRA_COST_MAX_UNIT_PRICE = 999_999_999;
export const EXTRA_COST_MAX_WARRANTY_DAYS = 3650;
export const EXTRA_COST_REASON_REQUIRED = 'Nhập lý do phát sinh để khách hàng hiểu vì sao cần thêm chi phí.';

const DIGITS = /^\d+$/;
let sequence = 0;
const nextKey = () => { sequence += 1; return `extra-${Date.now().toString(36)}-${sequence}`; };

export function blankExtraCostRow(): ExtraCostRow {
  return { key: nextKey(), description: '', quantity: '1', unitPrice: '', warrantyDays: '' };
}

export const isBlankExtraCostRow = (row: ExtraCostRow): boolean =>
  !row.serviceId && !row.description.trim() && !row.unitPrice.trim();

/** A listed-service row for an option, quantity 1. */
export function extraCostRowFromOption(option: ExtraLaborOption): ExtraCostRow {
  return {
    key: nextKey(),
    description: option.scopeVi ? `${option.serviceName} - ${option.scopeVi}` : option.serviceName,
    quantity: '1',
    unitPrice: String(option.laborPriceVnd),
    warrantyDays: String(option.warrantyDays),
    serviceId: option.serviceId,
    variantCode: option.variantCode,
    scopeVi: option.scopeVi,
  };
}

/** Adds a picked option: it takes the place of an untouched blank row, else goes last. */
export function addExtraCostOption(rows: ExtraCostRow[], option: ExtraLaborOption): ExtraCostRow[] {
  const picked = extraCostRowFromOption(option);
  const blank = rows.findIndex(isBlankExtraCostRow);
  if (blank >= 0) return rows.map((row, index) => (index === blank ? picked : row));
  return rows.length >= EXTRA_COST_MAX_ITEMS ? rows : [...rows, picked];
}

/** Rows to edit when the technician revises a request; listed lines keep their service. */
export function extraCostRowsFromRecord(record: AdditionalCostRecord): ExtraCostRow[] {
  const rows = record.items.filter(item => item.type === 'LABOR').map<ExtraCostRow>(item => ({
    key: nextKey(),
    description: item.description,
    quantity: String(item.quantity),
    unitPrice: String(item.unitPrice),
    warrantyDays: '',
    ...(item.priceSource === 'catalog' && item.serviceId
      ? { serviceId: item.serviceId, variantCode: item.variantCode ?? null, scopeVi: item.scopeSnapshot ?? null }
      : {}),
  }));
  return rows.length ? rows : [blankExtraCostRow()];
}

/** Line total for display; null while quantity or price is not a whole number (never shown as 0). */
export function extraCostRowSubtotal(row: Pick<ExtraCostRow, 'quantity' | 'unitPrice'>): number | null {
  if (!DIGITS.test(row.quantity.trim()) || !DIGITS.test(row.unitPrice.trim())) return null;
  const total = Number(row.quantity) * Number(row.unitPrice);
  return Number.isSafeInteger(total) ? total : null;
}

export function extraCostTotal(rows: ExtraCostRow[]): number | null {
  let sum = 0;
  for (const row of rows) {
    const line = extraCostRowSubtotal(row);
    if (line === null) return null;
    sum += line;
  }
  return sum;
}

export function validateExtraCostRow(row: ExtraCostRow): ExtraCostRowErrors {
  const errors: ExtraCostRowErrors = {};
  const quantity = row.quantity.trim();
  if (!DIGITS.test(quantity) || Number(quantity) < 1 || Number(quantity) > EXTRA_COST_MAX_QUANTITY) {
    errors.quantity = `Nhập số lượng từ 1 đến ${EXTRA_COST_MAX_QUANTITY}.`;
  }
  if (row.serviceId) return errors;
  if (!row.description.trim()) errors.description = 'Nhập mô tả hạng mục.';
  const price = row.unitPrice.trim();
  if (!DIGITS.test(price) || Number(price) > EXTRA_COST_MAX_UNIT_PRICE) errors.unitPrice = 'Nhập đơn giá bằng số nguyên (đ).';
  const warranty = row.warrantyDays.trim();
  if (warranty && (!DIGITS.test(warranty) || Number(warranty) > EXTRA_COST_MAX_WARRANTY_DAYS)) {
    errors.warrantyDays = `Bảo hành từ 0 đến ${EXTRA_COST_MAX_WARRANTY_DAYS} ngày, để trống nếu theo mặc định.`;
  }
  return errors;
}

export interface ExtraCostDraftCheck {
  reason: string | null;
  rows: Record<string, ExtraCostRowErrors>;
  form: string | null;
  ok: boolean;
}

/** Checks the whole draft. Blank typed rows are dropped before checking, as mobile does. */
export function checkExtraCostDraft(reason: string, rows: ExtraCostRow[]): ExtraCostDraftCheck {
  const kept = rows.filter(row => !isBlankExtraCostRow(row));
  const rowErrors: Record<string, ExtraCostRowErrors> = {};
  for (const row of kept) {
    const errors = validateExtraCostRow(row);
    if (Object.keys(errors).length) rowErrors[row.key] = errors;
  }
  const reasonError = reason.trim() ? null : EXTRA_COST_REASON_REQUIRED;
  const form = kept.length === 0 ? 'Thêm ít nhất 1 hạng mục phát sinh.'
    : kept.length > EXTRA_COST_MAX_ITEMS ? `Tối đa ${EXTRA_COST_MAX_ITEMS} hạng mục.` : null;
  return { reason: reasonError, rows: rowErrors, form, ok: !reasonError && !form && Object.keys(rowErrors).length === 0 };
}

/** Request lines. Call only after `checkExtraCostDraft(...).ok`. */
export function extraCostRowsToItems(rows: ExtraCostRow[]): ExtraCostItemPayload[] {
  return rows.filter(row => !isBlankExtraCostRow(row)).map(row => row.serviceId
    ? { description: row.description, quantity: Number(row.quantity), unitPrice: Number(row.unitPrice), serviceId: row.serviceId, variantCode: row.variantCode ?? null }
    : {
        description: row.description.trim(),
        quantity: Number(row.quantity),
        unitPrice: Number(row.unitPrice),
        warrantyDays: row.warrantyDays.trim() ? Number(row.warrantyDays) : null,
      });
}

export interface ExtraLaborGroup {
  name: string;
  options: ExtraLaborOption[];
}

/** Groups the listed services by category for the picker, filtered by a search text (accents ignored). */
export function groupExtraLaborOptions(
  options: ExtraLaborOption[],
  categoryOf: (serviceId: string) => string | null,
  search = '',
): ExtraLaborGroup[] {
  const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  const needle = fold(search.trim());
  const groups = new Map<string, ExtraLaborOption[]>();
  for (const option of options) {
    const name = categoryOf(option.serviceId) ?? 'Dịch vụ khác';
    if (needle && !fold(`${option.serviceName} ${option.scopeVi ?? ''} ${name}`).includes(needle)) continue;
    groups.set(name, [...(groups.get(name) ?? []), option]);
  }
  return [...groups.entries()].map(([name, list]) => ({ name, options: list }));
}
