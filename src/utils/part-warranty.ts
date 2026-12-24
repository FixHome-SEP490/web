import { formatDateVN } from './formatters';

/** What the technician promised for a part, for display. Null for a customer-supplied part. FixHome warrants labour only; this is evidence for disputes. */
export function partWarrantyLabel(part: { source: string; warrantyDays?: number | null }): string | null {
  if (part.source === 'customer_supplied') return null;
  if (part.warrantyDays == null) return 'Thợ chưa ghi thời hạn bảo hành';
  return part.warrantyDays > 0 ? `Thợ bảo hành ${part.warrantyDays} ngày` : 'Thợ không bảo hành';
}

/** The technician's own warranty on a part today, counted from the day it was installed (same wording as the app). */
export function partWarrantyStanding(part: { warrantyDays?: number | null; installedAt?: string | null }, now = Date.now()): { label: string; active: boolean } {
  const days = part.warrantyDays;
  if (days == null) return { label: 'Thợ chưa ghi thời hạn bảo hành', active: false };
  if (days <= 0) return { label: 'Thợ không bảo hành linh kiện này', active: false };
  const from = part.installedAt ? Date.parse(part.installedAt) : NaN;
  if (!Number.isFinite(from)) return { label: `Thợ bảo hành ${days} ngày`, active: false };
  const end = from + days * 86_400_000;
  const until = formatDateVN(new Date(end).toISOString());
  if (end <= now) return { label: `Thợ đã hết hạn bảo hành (${until})`, active: false };
  return { label: `Thợ bảo hành đến ${until} (còn ${Math.max(1, Math.ceil((end - now) / 86_400_000))} ngày)`, active: true };
}
