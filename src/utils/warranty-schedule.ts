import { SLOT_LABELS, type BookingSlot } from './booking-session';

/** "2026-12-01" → "01/12/2026" (a calendar day has no timezone, so it is never parsed as a date). */
export function formatDayKey(key: string): string {
  const [year, month, day] = key.split('-');
  return year && month && day ? `${day}/${month}/${year}` : key;
}

/** "13:00 - 18:00, 01/12/2026" for the session a customer chose; empty on claims made before sessions existed. */
export function chosenSessionLabel(claim: { preferredDate?: string | null; preferredSlot?: BookingSlot | null }): string {
  return claim.preferredDate && claim.preferredSlot ? `${SLOT_LABELS[claim.preferredSlot]}, ${formatDayKey(claim.preferredDate)}` : '';
}
