/**
 * nigeriaLocations + locationSearch — the seeded Nigerian location directory
 * and its ranked search layer.
 *
 * Verifies the COD-AB-derived structure (37 admin1 units, 774 admin2 units
 * split into 768 LGAs + 6 FCT Area Councils, 20 Lagos LGAs + 37 LCDAs kept
 * separate) and the search contract frontend components code against:
 * ranking (exact > prefix > substring over name AND aliases), alias lookups
 * in both directions, stateKey filtering and parent-context labels.
 */
import { describe, it, expect } from 'vitest';
import {
  NIGERIA_STATES,
  ALL_ADMIN_AREAS,
  LAGOS_LCDAS,
  validateNigeriaDirectory,
} from '../../src/data/nigeriaLocations';
import {
  normalizeLocationText,
  searchSeededDirectory,
  findAdminArea,
  findPotentialDuplicates,
  entryLabel,
} from '../../src/utils/locationSearch';

describe('validateNigeriaDirectory', () => {
  it('returns the constitutional counts and does not throw', () => {
    expect(() => validateNigeriaDirectory()).not.toThrow();
    expect(validateNigeriaDirectory()).toEqual({
      stateCount: 37,
      lgaCount: 768,
      areaCouncilCount: 6,
      lagosLgaCount: 20,
      lagosLcdaCount: 37,
    });
  });
});

describe('generated COD-AB data shape', () => {
  it('flattens exactly 774 admin2 units', () => {
    expect(ALL_ADMIN_AREAS.length).toBe(774);
  });

  it('marks exactly one admin1 unit as the FCT', () => {
    const fctStates = NIGERIA_STATES.filter(s => s.isFct);
    expect(fctStates.length).toBe(1);
    expect(fctStates[0]?.key).toBe('FCT');
    expect(fctStates[0]?.name).toBe('Federal Capital Territory');
    expect(fctStates[0]?.name).not.toContain('State');
  });

  it('classifies every FCT unit as an area_council, never an lga', () => {
    for (const area of ALL_ADMIN_AREAS.filter(a => a.stateKey === 'FCT')) {
      expect(area.kind).toBe('area_council');
      expect(area.kind).not.toBe('lga');
    }
    expect(NIGERIA_STATES.find(s => s.isFct)?.areas.every(a => a.kind === 'area_council')).toBe(true);
    expect(NIGERIA_STATES.find(s => s.isFct)?.areas.length).toBe(6);
  });

  it('never places an area_council inside a non-FCT state', () => {
    for (const state of NIGERIA_STATES.filter(s => !s.isFct)) {
      expect(state.areas.some(a => a.kind === 'area_council')).toBe(false);
    }
  });

  it('keeps the 37 Lagos LCDAs out of the Lagos LGA list', () => {
    expect(LAGOS_LCDAS.length).toBe(37);
    const lagosAreaNames = NIGERIA_STATES.find(s => s.key === 'Lagos')?.areas.map(a => a.name) ?? [];
    expect(lagosAreaNames.length).toBe(20);
    for (const lcda of LAGOS_LCDAS) {
      expect(lagosAreaNames).not.toContain(lcda);
    }
  });
});

describe('normalizeLocationText', () => {
  it('lowercases, trims, strips punctuation and collapses whitespace', () => {
    expect(normalizeLocationText('  Ikeja,   GRA! ')).toBe('ikeja gra');
    expect(normalizeLocationText('Eti-Osa')).toBe('eti osa');
    expect(normalizeLocationText('Ikoyi/Obalende')).toBe('ikoyi obalende');
    expect(normalizeLocationText("Iru,   Victoria Island")).toBe('iru victoria island');
    expect(normalizeLocationText('Lekki Phase 1')).toBe('lekki phase 1');
  });
});

describe('searchSeededDirectory', () => {
  it('finds Victoria Island (Eti-Osa, Lagos) for "victoria island"', () => {
    const results = searchSeededDirectory('victoria island');
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]).toMatchObject({
      name: 'Victoria Island',
      kind: 'locality',
      areaName: 'Eti-Osa',
      stateKey: 'Lagos',
      stateName: 'Lagos State',
      source: 'locality-seed',
    });
    expect(results[0]?.id).toBe('seed:Lagos:Victoria Island');
  });

  it('resolves the "vi" alias to Victoria Island', () => {
    const results = searchSeededDirectory('vi');
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]?.name).toBe('Victoria Island');
    expect(results[0]?.stateKey).toBe('Lagos');
  });

  it('resolves the canonical "victoria island" query against alias-tagged entries', () => {
    const results = searchSeededDirectory('victoria island');
    expect(results[0]?.aliases).toContain('vi');
  });

  it('finds Festac Town for "festac"', () => {
    const results = searchSeededDirectory('festac');
    expect(results[0]).toMatchObject({
      name: 'Festac Town',
      kind: 'locality',
      areaName: 'Amuwo-Odofin',
      stateKey: 'Lagos',
    });
  });

  it('finds the FCT Garki under Abuja Municipal for "garki" (and distinguishes the Jigawa LGA)', () => {
    const results = searchSeededDirectory('garki');
    const fctGarki = results.find(e => e.stateKey === 'FCT');
    expect(fctGarki).toMatchObject({
      name: 'Garki',
      kind: 'locality',
      areaName: 'Abuja Municipal',
    });
    // COD-AB also has a Garki LGA in Jigawa — both surface, clearly distinct.
    const jigawaGarki = results.find(e => e.stateKey === 'Jigawa');
    expect(jigawaGarki?.name).toBe('Garki');
    expect(jigawaGarki?.kind).toBe('lga');
    expect(jigawaGarki?.areaName).toBeUndefined();
  });

  it("expands 'ph'/'portharcourt' to Port Harcourt in both alias directions", () => {
    for (const query of ['ph', 'portharcourt']) {
      const results = searchSeededDirectory(query);
      const locality = results.find(e => e.kind === 'locality' && e.stateKey === 'Rivers');
      expect(locality?.name).toBe('Port Harcourt');
    }
  });

  it("expands 'ibadan' to the Ibadan LGAs", () => {
    const results = searchSeededDirectory('ibadan');
    for (const expected of ['Ibadan North', 'Ibadan South West', 'Ibadan North East']) {
      expect(results.some(e => e.kind === 'lga' && e.stateKey === 'Oyo' && e.name === expected)).toBe(true);
    }
  });

  it('respects the stateKey filter ("ikeja" scoped to Oyo returns no Lagos entries)', () => {
    const scoped = searchSeededDirectory('ikeja', { stateKey: 'Oyo' });
    expect(scoped.length).toBe(0);
    expect(scoped.every(e => e.stateKey !== 'Lagos')).toBe(true);

    const unscoped = searchSeededDirectory('ikeja');
    expect(unscoped.some(e => e.kind === 'lga' && e.stateKey === 'Lagos' && e.name === 'Ikeja')).toBe(true);
    expect(unscoped.some(e => e.kind === 'locality' && e.name === 'Ikeja GRA')).toBe(true);
  });

  it("surfaces the FCT state entry when searching 'FCT'", () => {
    const results = searchSeededDirectory('FCT');
    expect(results.some(e => e.kind === 'state' && e.stateKey === 'FCT' && e.name === 'Federal Capital Territory')).toBe(true);
  });

  it("returns the Yaba locality (Lagos Mainland) and the Yaba LCDA distinctly by kind", () => {
    const results = searchSeededDirectory('yaba');
    const locality = results.find(e => e.kind === 'locality');
    const lcda = results.find(e => e.kind === 'lcda');
    expect(locality).toMatchObject({ name: 'Yaba', areaName: 'Lagos Mainland', stateKey: 'Lagos' });
    expect(lcda).toMatchObject({ name: 'Yaba', stateKey: 'Lagos', source: 'lagos-lcda-list' });
    expect(lcda?.id).not.toBe(locality?.id);
    expect(lcda?.kind).not.toBe('lga');
  });

  it('makes all 37 LCDAs searchable with kind lcda (never lga)', () => {
    for (const lcda of LAGOS_LCDAS) {
      const results = searchSeededDirectory(lcda, { stateKey: 'Lagos', limit: 20 });
      const hit = results.find(e => e.kind === 'lcda' && e.name === lcda);
      expect(hit, `LCDA "${lcda}" should be searchable`).toBeDefined();
      expect(hit?.kind).toBe('lcda');
    }
  });

  it('ranks LGA/Area Council entries above localities on equal score', () => {
    const results = searchSeededDirectory('ikeja');
    const lga = results.findIndex(e => e.kind === 'lga' && e.name === 'Ikeja');
    const locality = results.findIndex(e => e.kind === 'locality' && e.name === 'Ikeja');
    expect(lga).toBeGreaterThanOrEqual(0);
    expect(locality).toBeGreaterThan(lga);
  });

  it('applies the default limit of 12 and honours an explicit limit', () => {
    expect(searchSeededDirectory('a').length).toBe(12);
    expect(searchSeededDirectory('a', { limit: 5 }).length).toBe(5);
    expect(searchSeededDirectory('a', { limit: 0 })).toEqual([]);
    expect(searchSeededDirectory('   ')).toEqual([]);
  });
});

describe('findAdminArea', () => {
  it("resolves ('Lagos', 'Eti-Osa') case-insensitively", () => {
    const area = findAdminArea('lagos', 'ETI-OSA');
    expect(area).toBeDefined();
    expect(area?.name).toBe('Eti-Osa');
    expect(area?.stateKey).toBe('Lagos');
    expect(area?.kind).toBe('lga');
    expect(findAdminArea('Lagos', 'Eti-Osa')).toEqual(area);
  });

  it('resolves FCT area councils', () => {
    const area = findAdminArea('FCT', 'abuja municipal');
    expect(area).toBeDefined();
    expect(area?.kind).toBe('area_council');
    expect(area?.pcode).toBe('NGA.015.002');
  });

  it('returns undefined for unknown areas', () => {
    expect(findAdminArea('Lagos', 'Not A Real LGA')).toBeUndefined();
    expect(findAdminArea('Nowhere', 'Ikeja')).toBeUndefined();
  });
});

describe('findPotentialDuplicates', () => {
  it("includes Ikeja (LGA and locality) plus the 'Ikeja GRA' prefix match", () => {
    const dups = findPotentialDuplicates('ikeja');
    expect(dups.some(e => e.kind === 'lga' && e.stateKey === 'Lagos' && e.name === 'Ikeja')).toBe(true);
    expect(dups.some(e => e.kind === 'locality' && e.stateKey === 'Lagos' && e.name === 'Ikeja')).toBe(true);
    expect(dups.some(e => e.name === 'Ikeja GRA')).toBe(true);
  });

  it('scopes to a state when stateKey is given', () => {
    const lagos = findPotentialDuplicates('ikeja', 'Lagos');
    expect(lagos.length).toBeGreaterThan(0);
    expect(lagos.every(e => e.stateKey === 'Lagos')).toBe(true);
    expect(findPotentialDuplicates('ikeja', 'Oyo')).toEqual([]);
  });
});

describe('entryLabel', () => {
  it("labels a locality with parent context: 'Victoria Island — Eti-Osa, Lagos'", () => {
    const vi = searchSeededDirectory('victoria island')[0];
    expect(vi).toBeDefined();
    expect(entryLabel(vi!)).toBe('Victoria Island — Eti-Osa, Lagos');
  });

  it('labels the FCT state entry without a parent', () => {
    const fct = searchSeededDirectory('FCT').find(e => e.kind === 'state');
    expect(fct).toBeDefined();
    expect(entryLabel(fct!)).toBe('Federal Capital Territory');
  });

  it('labels an LGA with its state', () => {
    const etiOsa = searchSeededDirectory('eti osa').find(e => e.kind === 'lga');
    expect(etiOsa).toBeDefined();
    expect(entryLabel(etiOsa!)).toBe('Eti-Osa, Lagos');
  });
});
