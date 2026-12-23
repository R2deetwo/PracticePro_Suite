/**
 * Shared monetary-input helpers (2026-12-23, Part B).
 *
 * Pins the exact parse/format contract behind MoneyInput: every displayed
 * grouping case from the brief, blank vs zero, decimal limits, paste strings
 * carrying currency symbols/commas, negative opt-in, and the kobo conversion
 * that must never drift.
 *
 * Run: npx vitest run tests/unit/moneyInput.test.ts
 */
import { describe, it, expect } from 'vitest';
import {
  formatMoneyText,
  formatMoneyValue,
  moneyTextToKobo,
  parseMoneyValue,
  sanitizeMoneyInput,
  stripMoneyFormatting,
} from '../../src/utils/moneyInput';

describe('sanitizeMoneyInput — grouping while typing', () => {
  it.each([
    ['1000', '1,000', 1000],
    ['15000', '15,000', 15000],
    ['250000', '250,000', 250000],
    ['1250000', '1,250,000', 1250000],
    ['2500000.50', '2,500,000.50', 2500000.5],
    ['0', '0', 0],
    ['0.00', '0.00', 0],
  ])('formats %s as %s (value %s)', (raw, text, value) => {
    const result = sanitizeMoneyInput(raw);
    expect(result.text).toBe(text);
    expect(result.value).toBe(value);
  });

  it('keeps a blank field blank — never coerces it to zero', () => {
    expect(sanitizeMoneyInput('')).toEqual({ text: '', value: null });
    expect(sanitizeMoneyInput('   ')).toEqual({ text: '', value: null });
    expect(parseMoneyValue('')).toBeNull();
  });

  it('distinguishes zero from blank', () => {
    const zero = sanitizeMoneyInput('0');
    expect(zero.value).toBe(0);
    expect(zero.text).toBe('0');
    expect(sanitizeMoneyInput('').value).toBeNull();
  });

  it('does not force two decimal places on a whole amount', () => {
    expect(sanitizeMoneyInput('15000').text).toBe('15,000');
    expect(sanitizeMoneyInput('250000').text).toBe('250,000');
  });

  it('preserves a trailing decimal point while typing', () => {
    expect(sanitizeMoneyInput('1.').text).toBe('1.');
    expect(sanitizeMoneyInput('1.5').text).toBe('1.5');
    expect(sanitizeMoneyInput('1.50').text).toBe('1.50');
  });

  it('rejects precision beyond the field contract instead of truncating it', () => {
    const result = sanitizeMoneyInput('1.234');
    expect(result.error).toMatch(/at most 2 decimal/);
    expect(result.value).toBeNull();
    expect(result.text).toBe('');
  });

  it('enforces whole-amount fields without silently rounding', () => {
    expect(sanitizeMoneyInput('1500', { decimals: 0 }).text).toBe('1,500');
    expect(sanitizeMoneyInput('1.5', { decimals: 0 }).error).toMatch(/whole amounts only/);
    expect(sanitizeMoneyInput('1.0', { decimals: 0 }).error).toMatch(/whole amounts only/);
  });

  it('strips negatives unless the field opts in', () => {
    expect(sanitizeMoneyInput('-1500').text).toBe('1,500');
    expect(sanitizeMoneyInput('-1500').value).toBe(1500);
    expect(sanitizeMoneyInput('-1500', { allowNegative: true }).text).toBe('-1,500');
    expect(sanitizeMoneyInput('-1500', { allowNegative: true }).value).toBe(-1500);
    // A minus typed mid-string is not a negative sign.
    expect(sanitizeMoneyInput('15-00', { allowNegative: true }).text).toBe('1,500');
  });

  it('ignores currency symbols, NGN labels and grouping commas', () => {
    expect(sanitizeMoneyInput('₦1,250,000.50')).toEqual({
      text: '1,250,000.50',
      value: 1250000.5,
    });
    expect(sanitizeMoneyInput('NGN 1 250 000.50').text).toBe('1,250,000.50');
    expect(sanitizeMoneyInput('NGN 2,500,000.50').value).toBe(2500000.5);
  });

  it('keeps only one decimal point and a single leading minus', () => {
    expect(sanitizeMoneyInput('1.2.3').text).toBe('1.23');
    expect(sanitizeMoneyInput('--1500', { allowNegative: true }).text).toBe('-1,500');
  });
});

describe('formatMoneyText', () => {
  it.each([
    [1000, '1,000'],
    [15000, '15,000'],
    [250000, '250,000'],
    [1250000, '1,250,000'],
    [2500000.5, '2,500,000.5'],
    [0, '0'],
  ])('formats %s as %s', (value, text) => {
    expect(formatMoneyText(value)).toBe(text);
  });

  it('returns blank for null/undefined/empty', () => {
    expect(formatMoneyText(null)).toBe('');
    expect(formatMoneyText(undefined)).toBe('');
    expect(formatMoneyText('')).toBe('');
  });

  it('keeps a typed decimal tail exactly', () => {
    expect(formatMoneyText('1250000.50')).toBe('1,250,000.50');
    expect(formatMoneyText('1,250,000.5')).toBe('1,250,000.5');
    expect(formatMoneyText('1.')).toBe('1.');
  });

  it('does not group a minus or lose the sign', () => {
    expect(formatMoneyText(-1250000)).toBe('-1,250,000');
  });
});

describe('exact kobo conversion', () => {
  it.each([
    ['1,250.00', 125000],
    ['250,000.50', 25000050],
    ['2,500,000.50', 250000050],
    ['0.30', 30],
    ['0.10', 10],
  ])('converts %s to exactly %s kobo', (text, kobo) => {
    expect(moneyTextToKobo(text)).toBe(kobo);
  });

  it('is null for blank input (blank is not zero)', () => {
    expect(moneyTextToKobo('')).toBeNull();
    expect(moneyTextToKobo(null)).toBeNull();
    expect(moneyTextToKobo('0')).toBe(0);
  });

  it('handles negative amounts exactly', () => {
    expect(moneyTextToKobo('-250,000.50')).toBe(-25000050);
  });
});

describe('stripMoneyFormatting', () => {
  it('removes symbols, commas and spaces', () => {
    expect(stripMoneyFormatting('₦1,250,000.50')).toBe('1250000.50');
    expect(stripMoneyFormatting('NGN 1 250 000')).toBe('1250000');
    expect(stripMoneyFormatting('(1,500)')).toBe('-1500');
  });

  it('keeps a single leading minus', () => {
    expect(stripMoneyFormatting('-1,500.25')).toBe('-1500.25');
  });
});

describe('formatMoneyValue', () => {
  it('pads to the requested precision for read-only display', () => {
    expect(formatMoneyValue(1250000, 2)).toBe('1,250,000.00');
    expect(formatMoneyValue(2500000.5, 2)).toBe('2,500,000.50');
    expect(formatMoneyValue(15000, 0)).toBe('15,000');
    expect(formatMoneyValue(null, 2)).toBe('');
  });
});
