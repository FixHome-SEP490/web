import { addDaysToKey, vnDayKey, vnKeyAndClockToDate } from './vn-time';

export type VnDatePreset = 'ALL' | 'TODAY' | '7_DAYS' | '30_DAYS' | 'THIS_MONTH';

/** Start instant of a preset window counted on Vietnam calendar days, null for ALL. */
export function vnPresetStart(preset: VnDatePreset, now: Date = new Date()): Date | null {
  const today = vnDayKey(now);
  if (preset === 'TODAY') return vnKeyAndClockToDate(today, 0, 0);
  if (preset === '7_DAYS') return vnKeyAndClockToDate(addDaysToKey(today, -7), 0, 0);
  if (preset === '30_DAYS') return vnKeyAndClockToDate(addDaysToKey(today, -30), 0, 0);
  if (preset === 'THIS_MONTH') return vnKeyAndClockToDate(`${today.slice(0, 8)}01`, 0, 0);
  return null;
}

/** True when the timestamp falls inside the preset window (Vietnam days). Unknown dates pass. */
export function matchesVnDatePreset(value: string | null | undefined, preset: VnDatePreset, now: Date = new Date()): boolean {
  if (!value || preset === 'ALL') return true;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return true;
  const start = vnPresetStart(preset, now);
  return start ? d.getTime() >= start.getTime() : true;
}

/** True when the timestamp is on the given 'yyyy-MM-dd' day in Vietnam. */
export function isOnVnDay(value: string | null | undefined, dayKey: string): boolean {
  if (!value) return false;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return false;
  return vnDayKey(d) === dayKey;
}
