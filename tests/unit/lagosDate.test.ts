/**
 * ROUND 54 (owner spec 2026-12-07, unified dates) — pins for the Lagos
 * timezone anchor (src/utils/lagosDate.ts). Pure module, no React.
 *
 * Africa/Lagos = WAT, UTC+01:00, fixed (no DST). The suite runs on whatever
 * timezone the host happens to be in — every assertion is written to pass in
 * ANY host timezone, which is exactly the property the module guarantees:
 * one stored instant → one Lagos day, on every device.
 */

import { describe, expect, it } from 'vitest';
import {
  composeLagosEventDate,
  formatLagosDayKeyLong,
  formatLagosDayKeyShort,
  formatLagosTime12,
  lagosDayAndTimeOf,
  lagosDayKeyOf,
  lagosTimeOf,
  lagosToday,
} from '../../src/utils/lagosDate';

describe('lagosDate — day keys of stored values', () => {
  it('passes a bare YYYY-MM-DD day key through unchanged', () => {
    expect(lagosDayKeyOf('2026-12-07')).toBe('2026-12-07');
  });

  it('resolves an ISO instant to its LAGOS day (UTC+1), not the UTC day', () => {
    // 2026-12-07T23:30:00Z is 07 Dec 23:30 UTC → 08 Dec 00:30 WAT.
    expect(lagosDayKeyOf('2026-12-07T23:30:00.000Z')).toBe('2026-12-08');
    // 2026-12-07T00:30:00Z is still 07 Dec in Lagos (01:30 WAT).
    expect(lagosDayKeyOf('2026-12-07T00:30:00.000Z')).toBe('2026-12-07');
  });

  it('returns "" for missing / malformed values — never garbage', () => {
    expect(lagosDayKeyOf(undefined)).toBe('');
    expect(lagosDayKeyOf(null)).toBe('');
    expect(lagosDayKeyOf('')).toBe('');
    expect(lagosDayKeyOf('not-a-date')).toBe('');
    expect(lagosDayKeyOf('Invalid Date')).toBe('');
  });

  it('resolves a Date INSTANT to its Lagos day (device-independent)', () => {
    // 07 Dec 23:30 UTC → 08 Dec in Lagos — regardless of the host timezone.
    expect(lagosDayKeyOf(new Date('2026-12-07T23:30:00.000Z'))).toBe('2026-12-08');
  });

  it('lagosToday is a valid day key of shape YYYY-MM-DD', () => {
    expect(lagosToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('lagosDate — Lagos wall-clock time of stored values', () => {
  it('reads the +01:00 wall clock of an ISO instant (never the UTC hour)', () => {
    // A 09:00 Lagos sitting stored as 08:00 UTC reads 09:00.
    expect(lagosTimeOf('2026-12-07T08:00:00.000Z')).toBe('09:00');
    // 23:30 UTC reads 00:30 on the NEXT Lagos day.
    expect(lagosTimeOf('2026-12-07T23:30:00.000Z')).toBe('00:30');
  });

  it('returns null for day-only / time-less values', () => {
    expect(lagosTimeOf('2026-12-07')).toBeNull();
    expect(lagosTimeOf(null)).toBeNull();
    expect(lagosTimeOf('')).toBeNull();
  });

  it('lagosDayAndTimeOf reads day and time together', () => {
    expect(lagosDayAndTimeOf('2026-12-07T08:00:00.000Z')).toEqual({
      dayKey: '2026-12-07',
      timeHHmm: '09:00',
    });
  });
});

describe('lagosDate — composeLagosEventDate (THE write-side composer)', () => {
  it('composes a timed instant anchored at +01:00 — the same instant everywhere', () => {
    const iso = composeLagosEventDate('2026-12-07', '09:00');
    expect(iso).toBe('2026-12-07T08:00:00.000Z');
    // And it round-trips back to the same Lagos day + clock.
    expect(lagosDayAndTimeOf(iso)).toEqual({ dayKey: '2026-12-07', timeHHmm: '09:00' });
  });

  it('keeps the untimed convention: a bare day key, byte-identical', () => {
    expect(composeLagosEventDate('2026-12-07', null)).toBe('2026-12-07');
    expect(composeLagosEventDate('2026-12-07', undefined)).toBe('2026-12-07');
    expect(composeLagosEventDate('2026-12-07', 'nonsense')).toBe('2026-12-07');
  });

  it('rejects an invalid day key by returning the input untouched (caller guards)', () => {
    expect(composeLagosEventDate('2026-13-45', '09:00')).toBe('2026-13-45');
    expect(composeLagosEventDate('', '09:00')).toBe('');
  });

  it('rejects malformed times by falling back to the untimed day key', () => {
    expect(composeLagosEventDate('2026-12-07', '9:00')).toBe('2026-12-07');
    expect(composeLagosEventDate('2026-12-07', '0900')).toBe('2026-12-07');
  });
});

describe('lagosDate — presentation helpers', () => {
  it('formats a day key the Nigerian way (DD/MM/YYYY)', () => {
    expect(formatLagosDayKeyShort('2026-12-07')).toBe('07/12/2026');
    expect(formatLagosDayKeyShort('garbage')).toBe('');
    expect(formatLagosDayKeyShort(undefined)).toBe('');
  });

  it('formats a day key with weekday (device-independent — pure calendar math)', () => {
    // 7 December 2026 is a Monday.
    expect(formatLagosDayKeyLong('2026-12-07')).toBe('Monday, 7 Dec 2026');
  });

  it('formats 12-hour clock labels', () => {
    expect(formatLagosTime12('09:00')).toBe('9:00 am');
    expect(formatLagosTime12('13:30')).toBe('1:30 pm');
    expect(formatLagosTime12('12:00')).toBe('12:00 pm');
    expect(formatLagosTime12('00:00')).toBe('');
    expect(formatLagosTime12(null)).toBe('');
  });
});
