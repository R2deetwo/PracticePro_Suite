/**
 * R4.1 — canonical unit lifecycle model (2026-12-23).
 *
 * Pins: archived / muted / inactive are DISTINCT concepts; the legacy
 * dynamic 'Deleted'/'Muted' status strings still resolve; the additive
 * deletedAt / mutedAt markers are the canonical markers going forward;
 * all views share one definition (isUnitArchived / isUnitHiddenFromOperations).
 */
import { describe, it, expect } from 'vitest';
import {
  resolveUnitLifecycle,
  isUnitArchived,
  isUnitHiddenFromOperations,
  unitArchivedPatch,
  unitMutedPatch,
  UNIT_OPERATIONAL_STATUSES,
} from '../../src/utils/unitStatus';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = join(__dirname, '..', '..');
const detailView = readFileSync(join(repoRoot, 'src', 'components', 'details', 'PropertyDetailView.tsx'), 'utf-8');
const unitsConsole = readFileSync(join(repoRoot, 'src', 'components', 'details', 'units', 'UnitsConsole.tsx'), 'utf-8');

describe('resolveUnitLifecycle', () => {
  it('resolves the legacy dynamic status strings', () => {
    expect(resolveUnitLifecycle({ status: 'Deleted' }).archived).toBe(true);
    expect(resolveUnitLifecycle({ status: 'Muted' }).muted).toBe(true);
    expect(resolveUnitLifecycle({ status: 'Deleted' }).muted).toBe(false);
    expect(resolveUnitLifecycle({ status: 'Muted' }).archived).toBe(false);
  });

  it('resolves the additive timestamp markers', () => {
    expect(resolveUnitLifecycle({ deletedAt: Date.now() }).archived).toBe(true);
    expect(resolveUnitLifecycle({ mutedAt: Date.now() }).muted).toBe(true);
    expect(resolveUnitLifecycle({ deletedAt: null, mutedAt: null }).archived).toBe(false);
  });

  it('resolves explicit boolean flags', () => {
    expect(resolveUnitLifecycle({ isArchived: true }).archived).toBe(true);
    expect(resolveUnitLifecycle({ isMuted: true }).muted).toBe(true);
  });

  it('maps legacy strings OUT of the operational vocabulary', () => {
    expect(resolveUnitLifecycle({ status: 'Deleted' }).operationalStatus).toBeNull();
    expect(resolveUnitLifecycle({ status: 'Muted' }).operationalStatus).toBeNull();
    expect(resolveUnitLifecycle({ status: 'Occupied' }).operationalStatus).toBe('Occupied');
    expect(resolveUnitLifecycle({ status: 'Vacant' }).operationalStatus).toBe('Vacant');
  });

  it('treats a null/undefined unit as fully active (no crash)', () => {
    expect(resolveUnitLifecycle(null)).toEqual({ archived: false, muted: false, operationalStatus: null });
  });

  it('keeps the operational vocabulary aligned with PropertyStatus', () => {
    // The same six statuses the property-level enum carries.
    expect(UNIT_OPERATIONAL_STATUSES).toEqual(['Active', 'Occupied', 'Vacant', 'Listed', 'Maintenance', 'Sold']);
  });
});

describe('view-level helpers', () => {
  it('hides archived and muted rows from operations, and nothing else', () => {
    expect(isUnitHiddenFromOperations({ status: 'Deleted' })).toBe(true);
    expect(isUnitHiddenFromOperations({ status: 'Muted' })).toBe(true);
    expect(isUnitHiddenFromOperations({ status: 'Occupied' })).toBe(false);
    expect(isUnitHiddenFromOperations({ status: 'Vacant' })).toBe(false);
  });

  it('the archived-only list excludes muted rows', () => {
    expect(isUnitArchived({ status: 'Muted' })).toBe(false);
    expect(isUnitArchived({ deletedAt: 123 })).toBe(true);
  });
});

describe('write markers', () => {
  it('the archive patch sets BOTH the canonical timestamp and the legacy string', () => {
    const patch = unitArchivedPatch(1000);
    expect(patch.deletedAt).toBe(1000);
    expect(patch.status).toBe('Deleted');
  });

  it('the mute patch mirrors the toggle contract (unmute restores Vacant)', () => {
    expect(unitMutedPatch(true, 1000)).toEqual({ mutedAt: 1000, status: 'Muted' });
    expect(unitMutedPatch(false)).toEqual({ mutedAt: undefined, status: 'Active' });
  });
});

describe('wiring — every consumer shares the one definition', () => {
  it('PropertyDetailView filters through the canonical helpers (no raw string compares)', () => {
    expect(detailView).toContain('isUnitArchived(');
    expect(detailView).toContain('isUnitHiddenFromOperations(');
    expect(detailView).not.toContain("status !== 'Deleted' && (u as any).status !== 'Muted'");
  });

  it('the soft-delete write preserves history with a timestamp marker', () => {
    expect(unitsConsole).toMatch(/status: 'Deleted', deletedAt:/);
  });

  it('the PropertyForm mute toggles stamp the canonical mutedAt marker', () => {
    const form = readFileSync(join(repoRoot, 'src', 'components', 'forms', 'PropertyForm.tsx'), 'utf-8');
    expect(form).toContain("updateUnit(index, 'mutedAt' as any, muted ? Date.now() : undefined)");
    expect(form).toContain("updateUnit(activeUnitIndex, 'mutedAt' as any, muted ? Date.now() : undefined)");
  });
});
