// NOT RUN: written with the live ETA feature; typechecked only, not executed in this change.
import { describe, expect, it } from 'vitest';
import { decodePolyline6, distanceMeters, formatDistance, formatDuration } from '../src/utils/geo-route';

describe('decodePolyline6', () => {
  it('decodes a MapTiler polyline back to the start of the route', () => {
    // Start of the Ho Chi Minh City sample route returned by MapTiler Directions (same sample as Mobile).
    const points = decodePolyline6('spwpSkhoojEmEqDjBcClG}I\\c@');
    expect(points[0].lat).toBeCloseTo(10.776858, 5);
    expect(points[0].lng).toBeCloseTo(106.70095, 5);
    expect(points.length).toBeGreaterThan(2);
  });

  it('returns nothing for an empty string', () => {
    expect(decodePolyline6('')).toEqual([]);
  });
});

describe('distance and duration text', () => {
  it('measures about 1.1 km per 0.01 degree of latitude', () => {
    expect(distanceMeters({ lat: 10, lng: 106 }, { lat: 10.01, lng: 106 })).toBeGreaterThan(1100);
    expect(distanceMeters({ lat: 10, lng: 106 }, { lat: 10.01, lng: 106 })).toBeLessThan(1120);
  });

  it('formats metres and kilometres', () => {
    expect(formatDistance(850)).toBe('850 m');
    expect(formatDistance(3)).toBe('10 m');
    expect(formatDistance(3420)).toBe('3,4 km');
  });

  it('formats minutes and hours', () => {
    expect(formatDuration(20)).toBe('dưới 1 phút');
    expect(formatDuration(12 * 60)).toBe('12 phút');
    expect(formatDuration(65 * 60)).toBe('1 giờ 5 phút');
    expect(formatDuration(120 * 60)).toBe('2 giờ');
  });
});
