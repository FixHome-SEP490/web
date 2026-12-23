/** What the technician promised for a part, for display. Null for a customer-supplied part. FixHome warrants labour only; this is evidence for disputes. */
export function partWarrantyLabel(part: { source: string; warrantyDays?: number | null }): string | null {
  if (part.source === 'customer_supplied') return null;
  if (part.warrantyDays == null) return 'Thợ chưa ghi thời hạn bảo hành';
  return part.warrantyDays > 0 ? `Thợ bảo hành ${part.warrantyDays} ngày` : 'Thợ không bảo hành';
}
