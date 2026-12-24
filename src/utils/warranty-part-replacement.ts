import type { PartReplacementView, StaffWarrantyClaim } from '../api/warranty-claims.api';

export type OldPartDisposition = 'customer_kept' | 'technician_took';

/**
 * The parts whose replacement can be recorded now, as on the app: those named faulty at the conclusion, or every installed
 * part when the conclusion names none. Only after the conclusion and while the claim is open.
 */
export function replaceableParts(claim: Pick<StaffWarrantyClaim, 'status' | 'visit' | 'originalPartRecords'>) {
  if (!['inspected', 'in_progress', 'awaiting_customer'].includes(claim.status)) return [];
  const installed = (claim.originalPartRecords ?? []).filter((part) => part.status === 'installed');
  const faulty = claim.visit?.faultyPartIds ?? [];
  return faulty.length ? installed.filter((part) => faulty.includes(part.id)) : installed;
}

/** What the record still lacks before it can be finished; the server applies the same rule (`computeMissing`). */
export function replacementMissing(
  record: Pick<PartReplacementView, 'photos'>,
  form: { noOldPart: boolean; noOldPartReason: string; disposition: OldPartDisposition | null; serial: string; noSerial: boolean },
  needsReceipt: boolean,
  receiptAmount: string,
): string[] {
  const out: string[] = [];
  if (form.noOldPart) {
    if (!form.noOldPartReason.trim()) out.push('lý do không có linh kiện cũ');
  } else {
    if (!record.photos.partOld.length) out.push('ảnh linh kiện cũ đã tháo');
    if (!form.disposition) out.push('ai giữ linh kiện cũ');
  }
  if (!record.photos.partNew.length) out.push('ảnh linh kiện mới');
  if (!form.noSerial && !form.serial.trim()) out.push('số serial');
  if (!record.photos.partInstalled.length) out.push('ảnh đã lắp kèm tem');
  if (needsReceipt) {
    if (!record.photos.partReceipt.length) out.push('ảnh hóa đơn mua linh kiện');
    if (!(Number(receiptAmount) > 0)) out.push('số tiền trên hóa đơn');
  }
  return out;
}
