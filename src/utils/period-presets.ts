// Period presets for the admin finance pages and their exports (PO 23/12/2026), Vietnam calendar days.
import { addDaysToKey, parseDayKey, vnDayKey } from './vn-time';

export type PeriodPreset = 'TODAY' | '7_DAYS' | '30_DAYS' | 'THIS_MONTH' | 'LAST_MONTH' | 'THIS_YEAR';

export const PERIOD_OPTIONS: { value: PeriodPreset; label: string }[] = [
  { value: 'TODAY', label: 'Hôm nay' },
  { value: '7_DAYS', label: '7 ngày qua' },
  { value: '30_DAYS', label: '30 ngày qua' },
  { value: 'THIS_MONTH', label: 'Tháng này' },
  { value: 'LAST_MONTH', label: 'Tháng trước' },
  { value: 'THIS_YEAR', label: 'Năm nay' },
];

const pad2 = (n: number) => String(n).padStart(2, '0');
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** From and to (both included) of a preset; this month and this year stop at today. */
export function periodBounds(preset: PeriodPreset, todayKey = vnDayKey()): { from: string; to: string } {
  const { year, month } = parseDayKey(todayKey)!;
  switch (preset) {
    case 'TODAY': return { from: todayKey, to: todayKey };
    case '7_DAYS': return { from: addDaysToKey(todayKey, -6), to: todayKey };
    case '30_DAYS': return { from: addDaysToKey(todayKey, -29), to: todayKey };
    case 'THIS_MONTH': return { from: `${year}-${pad2(month)}-01`, to: todayKey };
    case 'LAST_MONTH': {
      const y = month === 1 ? year - 1 : year;
      const m = month === 1 ? 12 : month - 1;
      return { from: `${y}-${pad2(m)}-01`, to: `${y}-${pad2(m)}-${pad2(lastDay(y, m))}` };
    }
    case 'THIS_YEAR': return { from: `${year}-01-01`, to: todayKey };
  }
}

/** "01/12/2026 – 23/12/2026", or one day. */
export function periodLabel(from: string, to: string): string {
  const show = (key: string) => key.split('-').reverse().join('/');
  return from === to ? show(from) : `${show(from)} – ${show(to)}`;
}
