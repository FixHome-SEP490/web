import { describe, expect, it } from 'vitest';
import { isOnVnDay, matchesVnDatePreset, vnDayRange, vnPresetRange, vnPresetStart } from '../src/utils/vn-date-filter';

// 2026-12-23 00:30 in Vietnam = 2026-12-22 17:30 UTC.
const now = new Date('2026-12-22T17:30:00Z');

describe('F09 date filters count Vietnam calendar days', () => {
  it('TODAY starts at 00:00 Vietnam time, not the machine day', () => {
    expect(vnPresetStart('TODAY', now)?.toISOString()).toBe('2026-12-22T17:00:00.000Z');
    expect(matchesVnDatePreset('2026-12-22T17:10:00Z', 'TODAY', now)).toBe(true);
    expect(matchesVnDatePreset('2026-12-22T16:59:00Z', 'TODAY', now)).toBe(false);
  });

  it('7 days, 30 days and this month use Vietnam day boundaries', () => {
    expect(vnPresetStart('7_DAYS', now)?.toISOString()).toBe('2026-12-15T17:00:00.000Z');
    expect(vnPresetStart('30_DAYS', now)?.toISOString()).toBe('2026-11-22T17:00:00.000Z');
    expect(vnPresetStart('THIS_MONTH', now)?.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(matchesVnDatePreset('2026-11-30T17:05:00Z', 'THIS_MONTH', now)).toBe(true);
    expect(matchesVnDatePreset('2026-11-30T16:55:00Z', 'THIS_MONTH', now)).toBe(false);
  });

  it('ALL, missing and unreadable dates pass the preset filter', () => {
    expect(matchesVnDatePreset('2020-01-01T00:00:00Z', 'ALL', now)).toBe(true);
    expect(matchesVnDatePreset(null, 'TODAY', now)).toBe(true);
    expect(matchesVnDatePreset('not-a-date', 'TODAY', now)).toBe(true);
  });

  it('a picked day matches by the Vietnam date of the timestamp', () => {
    expect(isOnVnDay('2026-12-22T18:00:00Z', '2026-12-23')).toBe(true);
    expect(isOnVnDay('2026-12-22T16:00:00Z', '2026-12-23')).toBe(false);
    expect(isOnVnDay(null, '2026-12-23')).toBe(false);
  });
});

describe('F09 · server ranges', () => {
  it('a preset sends only its lower bound; a picked day sends [00:00, next 00:00) in Vietnam time', () => {
    expect(vnPresetRange('ALL', now)).toEqual({});
    expect(vnPresetRange('TODAY', now)).toEqual({ dateFrom: '2026-12-22T17:00:00.000Z' });
    expect(vnDayRange('2026-12-23')).toEqual({ dateFrom: '2026-12-22T17:00:00.000Z', dateTo: '2026-12-23T17:00:00.000Z' });
    expect(vnDayRange('bad')).toEqual({});
  });
});
