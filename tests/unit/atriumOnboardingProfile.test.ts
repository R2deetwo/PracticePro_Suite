/**
 * atriumOnboardingProfile.test.ts — the Atrium onboarding profile util
 * (owner brief 2026-12-23, "simplify Atrium onboarding").
 *
 * Pins:
 *  1. the FULL option vocabulary (9 relationships, 8 capacities, 6 ranges);
 *  2. the strict normalizers (unknown/garbage → null, never a guess);
 *  3. the capacity follow-up rule (every relationship except a direct owner);
 *  4. buildAtriumOnboardingProfile: owner drops capacity entirely, empty
 *     values dropped, coverageStates filtered + sliced to 12, capturedAt set;
 *  5. the source-level truth contract: the profile is a stored PREFERENCE —
 *     it is NOT proof of ownership and it NEVER grants property or financial
 *     permissions (the verbatim file comment must never be lost).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PROPERTY_RELATIONSHIP_OPTIONS,
  CAPACITY_OPTIONS,
  PORTFOLIO_SIZE_RANGES,
  normalizeRelationship,
  normalizePortfolioSize,
  needsCapacityFollowUp,
  buildAtriumOnboardingProfile,
  type PropertyRelationship,
} from '../../src/utils/atriumOnboardingProfile';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

// ─── 1. The full option vocabulary ──────────────────────────────────────────

describe('option vocabulary — the complete Atrium onboarding question set', () => {
  it('exposes exactly the 9 owner-brief relationship options', () => {
    expect(PROPERTY_RELATIONSHIP_OPTIONS.map(o => o.value)).toEqual([
      'owner',
      'manages_for_others',
      'property_company',
      'estate_surveyor',
      'facility_manager',
      'letting_agent',
      'developer',
      'family_representative',
      'other',
    ]);
    expect(PROPERTY_RELATIONSHIP_OPTIONS).toHaveLength(9);
    // Every option carries a human label AND a hint (the wizard grid uses both).
    for (const opt of PROPERTY_RELATIONSHIP_OPTIONS) {
      expect(opt.label.length).toBeGreaterThan(0);
      expect(opt.hint.length).toBeGreaterThan(0);
    }
    expect(PROPERTY_RELATIONSHIP_OPTIONS[0]).toEqual({ value: 'owner', label: 'I own the properties', hint: 'Owner or landlord' });
    expect(PROPERTY_RELATIONSHIP_OPTIONS[1].label).toBe('I manage properties for other owners');
  });

  it('exposes exactly the 8 capacity follow-up options with human labels', () => {
    expect(CAPACITY_OPTIONS.map(c => c.value)).toEqual([
      'property_manager',
      'estate_surveyor',
      'facility_manager',
      'letting_agent',
      'developer',
      'company_employee',
      'family_representative',
      'other',
    ]);
    expect(CAPACITY_OPTIONS).toHaveLength(8);
    for (const c of CAPACITY_OPTIONS) {
      expect(c.label.length).toBeGreaterThan(0);
      expect(c.label).not.toBe(c.value); // human label, not the raw key
    }
  });

  it('exposes exactly the 6 portfolio-size ranges (skippable)', () => {
    expect(PORTFOLIO_SIZE_RANGES.map(r => r.value)).toEqual(['1-5', '6-20', '21-50', '51-200', '200+', 'skip']);
    expect(PORTFOLIO_SIZE_RANGES).toHaveLength(6);
    expect(PORTFOLIO_SIZE_RANGES[0].label).toBe('1–5 units');
    expect(PORTFOLIO_SIZE_RANGES[4]).toEqual({ value: '200+', label: 'More than 200 units' });
    expect(PORTFOLIO_SIZE_RANGES[5]).toEqual({ value: 'skip', label: 'Prefer not to say' });
  });
});

// ─── 2. Normalizers: unknown → null, never a guess ──────────────────────────

describe('normalizeRelationship — strict vocabulary gate', () => {
  it('accepts every vocabulary value (owner round-trips)', () => {
    expect(normalizeRelationship('owner')).toBe('owner');
    for (const opt of PROPERTY_RELATIONSHIP_OPTIONS) {
      expect(normalizeRelationship(opt.value)).toBe(opt.value);
    }
  });

  it('rejects plausible-but-unknown strings as null', () => {
    expect(normalizeRelationship('ceo')).toBeNull();
    expect(normalizeRelationship('Owner')).toBeNull(); // case-sensitive vocabulary
    expect(normalizeRelationship('')).toBeNull();
    expect(normalizeRelationship('landlord')).toBeNull();
  });

  it('rejects non-strings as null (corrupted storage never throws)', () => {
    expect(normalizeRelationship(null)).toBeNull();
    expect(normalizeRelationship(undefined)).toBeNull();
    expect(normalizeRelationship(42)).toBeNull();
    expect(normalizeRelationship({})).toBeNull();
    expect(normalizeRelationship(['owner'])).toBeNull();
    expect(normalizeRelationship(true)).toBeNull();
  });
});

describe('normalizePortfolioSize — must be one of the range values', () => {
  it('accepts every range value', () => {
    for (const r of PORTFOLIO_SIZE_RANGES) {
      expect(normalizePortfolioSize(r.value)).toBe(r.value);
    }
    expect(normalizePortfolioSize('6-20')).toBe('6-20');
  });

  it('rejects exact unit counts and garbage as null', () => {
    expect(normalizePortfolioSize('5000')).toBeNull();
    expect(normalizePortfolioSize('40')).toBeNull(); // the old exact input is gone
    expect(normalizePortfolioSize('')).toBeNull();
    expect(normalizePortfolioSize(null)).toBeNull();
    expect(normalizePortfolioSize(undefined)).toBeNull();
    expect(normalizePortfolioSize(40)).toBeNull();
    expect(normalizePortfolioSize({ value: '6-20' })).toBeNull();
  });
});

// ─── 3. Capacity follow-up rule ─────────────────────────────────────────────

describe('needsCapacityFollowUp — everyone except a direct owner', () => {
  it('owner → false (an owner answers for themselves)', () => {
    expect(needsCapacityFollowUp('owner')).toBe(false);
  });

  it('EVERY other relationship option → true', () => {
    for (const opt of PROPERTY_RELATIONSHIP_OPTIONS) {
      if (opt.value === 'owner') continue;
      expect(needsCapacityFollowUp(opt.value as PropertyRelationship)).toBe(true);
    }
  });

  it('null (question skipped/unanswered) → false', () => {
    expect(needsCapacityFollowUp(null)).toBe(false);
  });
});

// ─── 4. buildAtriumOnboardingProfile ────────────────────────────────────────

describe('buildAtriumOnboardingProfile — the stored preference blob', () => {
  it('an OWNER drops the capacity key ENTIRELY (not just empty)', () => {
    const profile = buildAtriumOnboardingProfile({ relationship: 'owner', capacity: 'property_manager', portfolioSize: '6-20', coverageStates: ['Lagos'] });
    expect('capacity' in profile).toBe(false);
    expect(profile.capacity).toBeUndefined();
    expect(profile.relationship).toBe('owner');
    expect(profile.portfolioSize).toBe('6-20');
    expect(profile.coverageStates).toEqual(['Lagos']);
  });

  it('a NON-OWNER keeps the capacity', () => {
    const profile = buildAtriumOnboardingProfile({ relationship: 'manages_for_others', capacity: 'property_manager', coverageStates: [] });
    expect(profile.capacity).toBe('property_manager');
    expect(profile.relationship).toBe('manages_for_others');
  });

  it('drops EMPTY capacity and portfolioSize (whitespace-only included)', () => {
    const profile = buildAtriumOnboardingProfile({ relationship: 'facility_manager', capacity: '   ', portfolioSize: '', coverageStates: null });
    expect('capacity' in profile).toBe(false);
    expect('portfolioSize' in profile).toBe(false);
    expect(profile.coverageStates).toEqual([]);
  });

  it('filters coverageStates to non-empty strings and slices to 12', () => {
    const states = [
      'Lagos', '', 'Rivers', '   ', 'Ogun', 'FCT', 'Oyo', 'Kano',
      'Enugu', 'Kaduna', 'Abia', 'Delta', 'Edo', 'Plateau', 'Akwa Ibom',
    ]; // 15 entries, 2 blank → 13 non-empty → sliced to 12
    const profile = buildAtriumOnboardingProfile({ relationship: 'owner', coverageStates: states });
    expect(profile.coverageStates).toHaveLength(12);
    expect(profile.coverageStates).not.toContain('');
    expect(profile.coverageStates[0]).toBe('Lagos');
    expect(profile.coverageStates).not.toContain('Akwa Ibom'); // the 13th is cut
  });

  it('handles null/undefined/non-array coverageStates as empty', () => {
    expect(buildAtriumOnboardingProfile({ relationship: 'owner', coverageStates: null }).coverageStates).toEqual([]);
    expect(buildAtriumOnboardingProfile({ relationship: 'owner' }).coverageStates).toEqual([]);
    expect(buildAtriumOnboardingProfile({ relationship: 'owner', coverageStates: 'Lagos' as any }).coverageStates).toEqual([]);
  });

  it('capturedAt is a number (Date.now() at capture time)', () => {
    const before = Date.now();
    const profile = buildAtriumOnboardingProfile({ relationship: 'letting_agent', capacity: 'letting_agent' });
    const after = Date.now();
    expect(typeof profile.capturedAt).toBe('number');
    expect(profile.capturedAt).toBeGreaterThanOrEqual(before);
    expect(profile.capturedAt).toBeLessThanOrEqual(after);
  });
});

// ─── 5. Source-level truth contract ─────────────────────────────────────────

describe('the profile is a preference — the truth comment can never be lost', () => {
  it('the util carries the verbatim owner-brief disclaimer', () => {
    const src = read('src/utils/atriumOnboardingProfile.ts');
    expect(src).toContain('It is NOT proof of ownership and it NEVER grants property or financial permissions.');
  });
});
