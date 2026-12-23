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

/** F09: the server range of a preset (lower bound only, inclusive), as ISO instants; empty for ALL. */
export function vnPresetRange(preset: VnDatePreset, now: Date = new Date()): { dateFrom?: string } {
  const start = vnPresetStart(preset, now);
  return start ? { dateFrom: start.toISOString() } : {};
}

/** F09: the server range of one Vietnam day 'yyyy-MM-dd' ([00:00, next 00:00)); empty for a bad key. */
export function vnDayRange(dayKey: string): { dateFrom?: string; dateTo?: string } {
  const from = vnKeyAndClockToDate(dayKey, 0, 0);
  if (Number.isNaN(from.getTime())) return {};
  return { dateFrom: from.toISOString(), dateTo: vnKeyAndClockToDate(addDaysToKey(dayKey, 1), 0, 0).toISOString() };
}
