/**
 * Structured Nigerian address contract (2026-12-23, Part A).
 *
 * Pins the seven-line storage contract that the New/Edit Contact form now
 * uses: every structured address round-trips exactly, legacy free text is
 * never mistaken for structured data (and so is never silently rewritten),
 * and the State → LGA dependency resolves against the 774-area directory
 * (768 constitutional LGAs + the 6 FCT Area Councils).
 *
 * Run: npx vitest run tests/unit/nigeriaAddress.test.ts
 */
import { describe, it, expect } from 'vitest';
import {
  ADDRESS_LINE_COUNT,
  DEFAULT_COUNTRY,
  NIGERIAN_STATE_OPTIONS,
  addressDisplayLines,
  formatAddressDisplay,
  hasStructuredAddressFields,
  isLgaOfState,
  isStructuredAddress,
  lgasForState,
  parseStructuredAddress,
  resolveNigerianState,
  serializeStructuredAddress,
} from '../../src/utils/nigeriaAddress';
import { NIGERIA_STATES, TOTAL_ADMIN_AREA_COUNT } from '../../src/data/nigeriaLocations';

describe('Nigeria states and LGAs dataset', () => {
  it('carries the official 37 states + FCT and 774 admin areas', () => {
    expect(NIGERIA_STATES).toHaveLength(37);
    expect(NIGERIA_STATES.reduce((sum, s) => sum + s.areas.length, 0)).toBe(TOTAL_ADMIN_AREA_COUNT);
    expect(TOTAL_ADMIN_AREA_COUNT).toBe(774);
    // Official per-state counts (a sample of the allocation, not all 37).
    expect(NIGERIA_STATES.find(s => s.key === 'Lagos')?.areas).toHaveLength(20);
    expect(NIGERIA_STATES.find(s => s.key === 'Kano')?.areas).toHaveLength(44);
    expect(NIGERIA_STATES.find(s => s.key === 'FCT')?.areas).toHaveLength(6);
    expect(NIGERIA_STATES.find(s => s.key === 'Bayelsa')?.areas).toHaveLength(8);
  });

  it('exposes FCT first and every state as a dropdown option', () => {
    expect(NIGERIAN_STATE_OPTIONS[0]).toEqual({
      value: 'FCT',
      label: 'Federal Capital Territory (Abuja)',
    });
    expect(NIGERIAN_STATE_OPTIONS).toHaveLength(37);
    expect(new Set(NIGERIAN_STATE_OPTIONS.map(o => o.value)).size).toBe(37);
  });

  it('resolves state spellings users and legacy records actually carry', () => {
    expect(resolveNigerianState('Lagos')?.key).toBe('Lagos');
    expect(resolveNigerianState('Lagos State')?.key).toBe('Lagos');
    expect(resolveNigerianState('lagos')?.key).toBe('Lagos');
    expect(resolveNigerianState('Abuja')?.key).toBe('FCT');
    expect(resolveNigerianState('FCT')?.key).toBe('FCT');
    expect(resolveNigerianState('Nassarawa')?.key).toBe('Nasarawa');
    expect(resolveNigerianState('Not A State')).toBeNull();
  });

  it('filters LGAs by state and validates membership', () => {
    const lagos = lgasForState('Lagos State');
    expect(lagos).toContain('Ikeja');
    expect(lagos).toContain('Alimosho');
    expect(lagos).not.toContain('Abak'); // Akwa Ibom LGA
    expect(isLgaOfState('Lagos', 'Ikeja')).toBe(true);
    expect(isLgaOfState('Lagos', 'Abak')).toBe(false);
    expect(lgasForState('')).toEqual([]);
    expect(isLgaOfState('', 'Ikeja')).toBe(false);
  });
});

describe('structured address serialization', () => {
  const full = {
    street: '12 Marina Road',
    area: 'Ikoyi',
    city: 'Lagos',
    state: 'Lagos',
    lga: 'Ikeja',
    postalCode: '100001',
    country: 'Nigeria',
  };

  it('round-trips every field exactly through the seven-line contract', () => {
    const stored = serializeStructuredAddress(full);
    expect(stored.split('\n')).toHaveLength(ADDRESS_LINE_COUNT);
    expect(parseStructuredAddress(stored)).toEqual(full);
    expect(isStructuredAddress(stored)).toBe(true);
  });

  it('keeps blank field positions so partial addresses round-trip', () => {
    const stored = serializeStructuredAddress({
      street: 'Plot 10, Block A',
      city: 'Lagos',
      state: 'Lagos',
      lga: 'Ikeja',
      country: DEFAULT_COUNTRY,
    });
    const parsed = parseStructuredAddress(stored);
    expect(parsed).toEqual({
      street: 'Plot 10, Block A',
      area: '',
      city: 'Lagos',
      state: 'Lagos',
      lga: 'Ikeja',
      postalCode: '',
      country: 'Nigeria',
    });
  });

  it('returns an empty string for an entirely blank address', () => {
    expect(serializeStructuredAddress({})).toBe('');
    expect(serializeStructuredAddress({ street: '   ', city: '' })).toBe('');
  });

  it('refuses to treat legacy free text as structured', () => {
    expect(parseStructuredAddress('12 Marina Road, Ikoyi, Lagos')).toBeNull();
    expect(parseStructuredAddress('')).toBeNull();
    expect(parseStructuredAddress(undefined)).toBeNull();
    expect(isStructuredAddress('Plot 10, Block A\nLagos\nNigeria')).toBe(false);
  });

  it('refuses a wrong line count, an unknown state, or an LGA from another state', () => {
    expect(parseStructuredAddress('a\nb\nc\nd\ne\nf')).toBeNull();
    expect(
      parseStructuredAddress('a\nb\nc\nAtlantis\nIkeja\n100001\nNigeria')
    ).toBeNull();
    expect(
      parseStructuredAddress('a\nb\nc\nLagos\nAbak\n100001\nNigeria')
    ).toBeNull();
    // An LGA without a state cannot be validated.
    expect(parseStructuredAddress('a\nb\nc\n\nIkeja\n100001\nNigeria')).toBeNull();
  });

  it('canonicalises state/LGA aliases so the dropdowns match on reopen', () => {
    const parsed = parseStructuredAddress(
      serializeStructuredAddress({
        street: '12 Marina Road',
        city: 'Lagos',
        state: 'Lagos State',
        lga: 'ikeja',
        country: 'Nigeria',
      })
    );
    expect(parsed?.state).toBe('Lagos');
    expect(parsed?.lga).toBe('Ikeja');
  });

  it('normalises whitespace inside fields without losing content', () => {
    const parsed = parseStructuredAddress(
      serializeStructuredAddress({ ...full, street: '  12   Marina\nRoad  ' })
    );
    expect(parsed?.street).toBe('12 Marina Road');
  });
});

describe('address presentation helpers', () => {
  const stored = serializeStructuredAddress({
    street: '12 Marina Road',
    area: 'Ikoyi',
    city: 'Lagos',
    state: 'Lagos',
    lga: 'Ikeja',
    postalCode: '100001',
    country: 'Nigeria',
  });

  it('joins non-empty parts for one-line surfaces', () => {
    expect(formatAddressDisplay(stored)).toBe(
      '12 Marina Road, Ikoyi, Lagos, Ikeja, Lagos, 100001, Nigeria'
    );
  });

  it('renders a clean postal block for pre-line surfaces (no blank lines)', () => {
    const partial = serializeStructuredAddress({
      street: '12 Marina Road',
      city: 'Lagos',
      state: 'Lagos',
      lga: 'Ikeja',
      country: 'Nigeria',
    });
    expect(addressDisplayLines(partial)).toBe('12 Marina Road\nLagos\nIkeja\nLagos\nNigeria');
  });

  it('returns legacy text unchanged and trims it', () => {
    expect(addressDisplayLines('  12 Marina Road, Ikoyi  ')).toBe(
      '12 Marina Road, Ikoyi'
    );
    expect(formatAddressDisplay('12 Marina Road, Ikoyi')).toBe(
      '12 Marina Road, Ikoyi'
    );
  });

  it('detects whether any structured field has content', () => {
    expect(hasStructuredAddressFields({ street: '', city: '' })).toBe(false);
    expect(hasStructuredAddressFields({ street: '12 Marina Road' })).toBe(true);
  });
});
