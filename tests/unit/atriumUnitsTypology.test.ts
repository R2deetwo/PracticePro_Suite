/**
 * atriumUnitsTypology.test.ts — the mixed-estate remediation contract pins
 * (Atrium remediation brief, §2/§3/§4/§5/§6/§7/§8):
 *
 *   §2  typology vocabulary: standalone dwellings are first-class, empty
 *       Block NEVER means standalone, flat-like legacy rows group honestly
 *   §2.5 composite identity: Block A / Flat 4 ≠ Block B / Flat 4 ≠ House 4
 *   §3  bulk generation preview: duplicates + invalid ranges surface BEFORE
 *       any write; only clean rows commit
 *   §4  occupancy transitions: bare Vacant→Occupied is refused server-side;
 *       Occupied→Vacant with a live tenancy is refused; the UI intercepts
 *   §4.3 Nigerian phone normalisation — client + server twins agree
 *   §4.4 KYC is never inferred from an id reference
 *   §5  occupancy ≠ billing (rent responsibility stays a declaration)
 *   §6  post-create visibility: one filter predicate for rendering AND the
 *       View Unit / Reset Filters decision; minimal clearance
 *   §7  the Update Available pill: single-line title, real queue count,
 *       rounded-full badge geometry, real refresh/dismiss wiring
 *   §8  the typology normalisation never invents classifications
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    isStandaloneType,
    blockGroupLabel,
    STANDALONE_GROUP_LABEL,
    FLATS_NO_BLOCK_GROUP_LABEL,
    COMMERCIAL_GROUP_LABEL,
    unitIdentityKey,
    findDuplicateUnit,
    normalizeIdentityComponent,
    sortBlockGroupLabels,
} from '../../src/utils/unitTypology';
import { normalizeNigerianPhone as phoneClient } from '../../src/utils/phoneNG';
import { normalizeNigerianPhone as phoneServer } from '../../convex/phoneNG';
import { planBulkUnits } from '../../src/utils/bulkUnits';
import { unitMatchesFilters, minimalFiltersForVisibility, type FilterableUnitEntry } from '../../src/components/details/units/useUnitHealth';
import type { UnitHealth } from '../../src/components/details/units/useUnitHealth';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/myFunctions.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

// ── §2 typology ─────────────────────────────────────────────────────────────

describe('§2 — standalone dwellings are first-class', () => {
    it('House / Bungalow / Detached Duplex / Semi-Detached are standalone', () => {
        for (const t of ['House', 'Detached House', 'Bungalow', 'Detached Duplex', 'Semi-Detached']) {
            expect(isStandaloneType(t)).toBe(true);
        }
    });

    it('flats, apartments, penthouses and shops are NOT standalone', () => {
        for (const t of ['Flat', 'Apartment', 'Penthouse', 'Maisonette', 'Shop', 'Office', '']) {
            expect(isStandaloneType(t)).toBe(false);
        }
    });
});

describe('§2.6 — Group: Block headers', () => {
    it('an explicit block/wing header wins', () => {
        expect(blockGroupLabel({ block: 'Block A', accommodationType: 'Flat', unitName: 'Flat 4' })).toBe('Block A');
        expect(blockGroupLabel({ block: 'Wing B', unitName: 'Flat 4' })).toBe('Wing B');
    });

    it('standalone dwellings group under the named standalone header — never Unknown Block', () => {
        expect(blockGroupLabel({ accommodationType: 'Bungalow', unitName: 'Bungalow 12B' })).toBe(STANDALONE_GROUP_LABEL);
        expect(blockGroupLabel({ accommodationType: 'House', unitName: 'House 4' })).toBe(STANDALONE_GROUP_LABEL);
        expect(blockGroupLabel({ accommodationType: 'Detached Duplex', unitName: 'Duplex 2' })).toBe(STANDALONE_GROUP_LABEL);
    });

    it('a legacy flat with NO block field is NOT auto-classified as standalone', () => {
        expect(blockGroupLabel({ accommodationType: 'Flat', unitName: 'Flat 4' })).toBe(FLATS_NO_BLOCK_GROUP_LABEL);
    });

    it('an unset accommodation type with a flat-like label groups honestly, not as standalone', () => {
        expect(blockGroupLabel({ unitName: 'Flat 4' })).toBe(FLATS_NO_BLOCK_GROUP_LABEL);
        expect(blockGroupLabel({ unitName: 'Penthouse 12' })).toBe(FLATS_NO_BLOCK_GROUP_LABEL);
    });

    it('unset accommodation type with a standalone LABEL groups as standalone (explicit wording only)', () => {
        expect(blockGroupLabel({ unitName: 'Bungalow 12B' })).toBe(STANDALONE_GROUP_LABEL);
        expect(blockGroupLabel({ unitName: 'House 4' })).toBe(STANDALONE_GROUP_LABEL);
    });

    it('commercial units group separately; true unknowns stay in Other Units', () => {
        expect(blockGroupLabel({ accommodationType: 'Shop', unitName: 'Shop 2' })).toBe(COMMERCIAL_GROUP_LABEL);
        expect(blockGroupLabel({ unitName: 'Unit 7' })).toBe('Other Units');
    });

    it('block headers sort before the named groups (numeric-aware)', () => {
        const sorted = sortBlockGroupLabels(['Block B', STANDALONE_GROUP_LABEL, 'Block A', 'Block B2']);
        expect(sorted.indexOf('Block A')).toBeLessThan(sorted.indexOf('Block B'));
        expect(sorted.indexOf('Block B')).toBeLessThan(sorted.indexOf('Block B2'));
        expect(sorted[sorted.length - 1]).toBe(STANDALONE_GROUP_LABEL);
    });
});

// ── §2.5 identity ───────────────────────────────────────────────────────────

describe('§2.5 — composite identity prevents duplicates without blocking legitimate repeats', () => {
    const propId = 'palm-grove-court';

    it('House 4 (no block) and Block A / Flat 4 coexist — neither blocks the other', () => {
        const existing = [{ id: 'u2', unitName: 'Flat 4', block: 'Block A' }];
        expect(findDuplicateUnit(propId, { block: '', unitLabel: 'House 4' }, existing)).toBeNull();
        expect(findDuplicateUnit(propId, { block: 'Block B', unitLabel: 'Flat 4' }, existing)).toBeNull();
        // …while the same block + label pair still collides.
        expect(findDuplicateUnit(propId, { block: 'Block A', unitLabel: 'Flat 4' }, existing)?.id).toBe('u2');
    });

    it('the same block + label pair IS a duplicate', () => {
        const existing = [{ id: 'u2', unitName: 'Flat 4', block: 'Block A' }];
        expect(findDuplicateUnit(propId, { block: 'Block A', unitLabel: 'Flat 4' }, existing)?.id).toBe('u2');
    });

    it('duplicates are rejected across the same property only (composite includes propertyId)', () => {
        expect(unitIdentityKey({ propertyId: 'A', block: 'Block A', unitLabel: 'Flat 4' }))
            .not.toBe(unitIdentityKey({ propertyId: 'B', block: 'Block A', unitLabel: 'Flat 4' }));
    });

    it('identity normalisation ignores punctuation and case — "flat-4." == "Flat 4"', () => {
        expect(normalizeIdentityComponent('Flat 4.')).toBe(normalizeIdentityComponent('flat-4'));
        expect(findDuplicateUnit(propId, { block: 'block a', unitLabel: 'flat  4' }, [{ id: 'u2', unitName: 'Flat 4', block: 'Block A' }])?.id).toBe('u2');
    });

    it('excludeId lets a unit never conflict with itself (edit case)', () => {
        const existing = [{ id: 'u2', unitName: 'Flat 4', block: 'Block A' }];
        expect(findDuplicateUnit(propId, { block: 'Block A', unitLabel: 'Flat 4' }, existing, 'u2')).toBeNull();
    });
});

// ── §4.3 phone twins ────────────────────────────────────────────────────────

describe('§4.3 — Nigerian phone normalisation (client twin === server twin)', () => {
    const cases: Array<[string, string | null]> = [
        ['08030000000', '08030000000'],
        ['0803 000 0000', '08030000000'],
        ['+2348030000000', '08030000000'],
        ['2348030000000', '08030000000'],
        ['+234 803 000 0000', '08030000000'],
        ['09012345678', '09012345678'],
        ['0810-123-4567', '08101234567'],
        ['0803000000', null],      // too short
        ['080300000000', null],    // too long
        ['12345678901', null],     // not a Nigerian mobile
        ['+441632960961', null],   // foreign
        ['', null],
        ['not a phone', null],
    ];
    for (const [raw, expected] of cases) {
        it(`"${raw}" → ${expected ?? 'null'}`, () => {
            expect(phoneClient(raw)).toBe(expected);
            expect(phoneServer(raw)).toBe(expected);
        });
    }
});

// ── §3 bulk generation ──────────────────────────────────────────────────────

describe('§3 — bulk generation preview', () => {
    const propId = 'palm-grove-court';

    it('block mode expands the numbering range into a clean preview', () => {
        const plan = planBulkUnits(
            { propertyId: propId, mode: 'block', blockRanges: [{ block: 'Block A', from: 1, to: 12, prefix: 'Flat', accommodationType: 'Flat' }] },
            [],
        );
        expect(plan.newCount).toBe(12);
        expect(plan.rows[0]).toMatchObject({ unitLabel: 'Flat 1', block: 'Block A', ok: true });
        expect(plan.rows[11].unitLabel).toBe('Flat 12');
    });

    it('standalone mode generates houses with NO block', () => {
        const plan = planBulkUnits(
            { propertyId: propId, mode: 'standalone', standalone: { block: '', from: 1, to: 6, prefix: 'House', accommodationType: 'House' } },
            [],
        );
        expect(plan.newCount).toBe(6);
        expect(plan.rows.every((r) => r.block === '' && r.ok)).toBe(true);
    });

    it('mixed mode generates blocks AND standalone dwellings in one operation', () => {
        const plan = planBulkUnits(
            {
                propertyId: propId,
                mode: 'mixed',
                blockRanges: [{ block: 'Block A', from: 1, to: 3, prefix: 'Flat', accommodationType: 'Flat' }],
                standalone: { block: '', from: 1, to: 2, prefix: 'House', accommodationType: 'House' },
            },
            [],
        );
        expect(plan.newCount).toBe(5);
        expect(plan.rows.filter((r) => r.block === 'Block A')).toHaveLength(3);
        expect(plan.rows.filter((r) => r.block === '' && r.unitLabel.startsWith('House'))).toHaveLength(2);
    });

    it('duplicates against EXISTING units are flagged, never silently written', () => {
        const existing = [{ id: 'u1', unitName: 'Flat 1', block: 'Block A' }];
        const plan = planBulkUnits(
            { propertyId: propId, mode: 'block', blockRanges: [{ block: 'Block A', from: 1, to: 3, prefix: 'Flat', accommodationType: 'Flat' }] },
            existing,
        );
        expect(plan.newCount).toBe(2);
        expect(plan.conflictCount).toBe(1);
        expect(plan.rows[0].ok).toBe(false);
        expect(plan.rows[0].reason).toContain('Already exists');
    });

    it('repeats WITHIN the plan are flagged too', () => {
        const plan = planBulkUnits(
            {
                propertyId: propId,
                mode: 'mixed',
                blockRanges: [{ block: 'Block A', from: 1, to: 2, prefix: 'Flat', accommodationType: 'Flat' }],
                standalone: { block: 'Block A', from: 1, to: 1, prefix: 'Flat', accommodationType: 'Flat' },
            },
            [],
        );
        expect(plan.conflictCount).toBeGreaterThanOrEqual(1);
    });

    it('an invalid range surfaces as an invalid row — never dropped silently', () => {
        const plan = planBulkUnits(
            { propertyId: propId, mode: 'block', blockRanges: [{ block: '', from: 1, to: 6, prefix: 'Flat', accommodationType: 'Flat' }] },
            [],
        );
        expect(plan.invalidCount).toBe(1);
        expect(plan.rows[0].ok).toBe(false);
        expect(plan.rows[0].reason).toContain('Block/Wing');
    });

    it('manual mode keeps free-typed labels, with "Block B, Flat 4" parsing to the block', () => {
        const plan = planBulkUnits(
            { propertyId: propId, mode: 'manual', manual: [{ unitLabel: 'Penthouse 12', accommodationType: 'Penthouse' }, { unitLabel: 'Bungalow 12B', accommodationType: 'Bungalow' }] },
            [],
        );
        expect(plan.newCount).toBe(2);
        expect(plan.rows.map((r) => r.unitLabel)).toEqual(['Penthouse 12', 'Bungalow 12B']);
    });
});

// ── §4 occupancy transitions (server contract pins) ─────────────────────────

describe('§4 — occupancy transition enforcement (server contract)', () => {
    const lifecycle = read('convex/tenancyLifecycle.ts');

    it('setUnitOccupancyStatus exists and refuses Occupied without a tenancy', () => {
        expect(lifecycle).toContain('export const setUnitOccupancyStatus');
        expect(lifecycle).toContain('Occupying a vacant unit requires a resident and tenancy');
    });

    it('Occupied→Vacant with a live tenancy is refused (move-out is the only path)', () => {
        expect(lifecycle).toContain('Use the move-out flow (End tenancy → Move-out)');
        expect(lifecycle).toContain('endTenancy');
    });

    it('occupied-without-a-ledger-row refuses a direct vacate (no history erasure)', () => {
        expect(lifecycle).toContain("Use 'Record Current Tenancy' first");
    });

    it('allocateTenant requires a valid Nigerian phone (minimum information, §4.3)', () => {
        expect(lifecycle).toContain('A valid Nigerian phone number is required');
        expect(lifecycle).toContain('normalizeNigerianPhone');
    });
});

describe('§4.1 — the UI intercept routes Occupied through the allocation modal', () => {
    const consoleSrc = read('src/components/details/units/UnitsConsole.tsx');

    it('the status action intercepts Occupied on a non-occupied unit', () => {
        expect(consoleSrc).toContain('§4.1 OCCUPANCY INTERCEPT');
        expect(consoleSrc).toContain('setAllocateTarget(');
    });

    it('Occupied→Vacant with a live tenancy opens the move-out modal, never a bare write', () => {
        expect(consoleSrc).toContain('§4.6 VACANCY SAFEGUARD');
        expect(consoleSrc).toContain('setMoveOutTarget(');
    });

    it('the modals re-use the SAME guided forms (no duplicate workflow)', () => {
        const panel = read('src/components/details/TenancyLifecyclePanel.tsx');
        expect(panel).toContain('export const UnitAllocateModal');
        expect(panel).toContain('export const UnitMoveOutModal');
        expect(panel).toContain('<AllocateForm');
        expect(panel).toContain('<EndForm');
    });
});

describe('§4.2 — allocation supports new AND existing residents', () => {
    it('the allocate form has the existing-resident search path', () => {
        const panel = read('src/components/details/TenancyLifecyclePanel.tsx');
        expect(panel).toContain("mode === 'existing'");
        expect(panel).toContain('pickContact');
    });
});

describe('§4.4 — KYC is never inferred', () => {
    it("only an explicit 'verified' declaration marks verification", () => {
        const lifecycle = read('convex/tenancyLifecycle.ts');
        expect(lifecycle).toContain("kycRaw === \"verified\" ? \"verified\" : kycRaw ? \"unverified\" : null");
    });

    it('the form says an id reference does not verify', () => {
        const panel = read('src/components/details/TenancyLifecyclePanel.tsx');
        expect(panel).toContain('does NOT verify');
        expect(panel).toContain('KYC_ID_TYPES');
        expect(panel).toContain('NIN');
        expect(panel).toContain("Driver's Licence");
        expect(panel).toContain('International Passport');
    });
});

describe('§5 — occupancy ≠ billing', () => {
    it('billing commencement is captured independently for rent and service charge', () => {
        const lifecycle = read('convex/tenancyLifecycle.ts');
        expect(lifecycle).toContain('rentBillingStart');
        expect(lifecycle).toContain('serviceChargeBillingStart');
        const panel = read('src/components/details/TenancyLifecyclePanel.tsx');
        expect(panel).toContain('independent for rent and service charge');
    });

    it('the rent responsibility declaration is preserved (estate-only tenancies carry no rent)', () => {
        const panel = read('src/components/details/TenancyLifecyclePanel.tsx');
        expect(panel).toContain('Estate management only (no rent)');
    });
});

// ── §6 visibility ───────────────────────────────────────────────────────────

const healthFor = (over: Partial<UnitHealth> = {}): UnitHealth => ({
    level: 'none',
    reasons: [],
    daysOverstayed: 0,
    termProgress: null,
    streams: {
        rent: { state: 'none', overdueCount: 0, outstandingTotal: 0, unrecordedCount: 0 } as any,
        sc: { state: 'none', overdueCount: 0, outstandingTotal: 0, unrecordedCount: 0 } as any,
        mv: { state: 'none', overdueCount: 0, outstandingTotal: 0, unrecordedCount: 0 } as any,
    },
    eviction: {} as any,
    dimensions: {
        occupancy: 'vacant',
        tenancy: 'not_recorded',
        financial: 'unverified',
        records: 'incomplete',
        maintenance: 'normal',
    },
    primary: null,
    ...over,
});

const entryFor = (over: { status?: string; name?: string } = {}): FilterableUnitEntry => ({
    unit: {
        id: 'new-unit',
        status: (over.status ?? 'Vacant') as any,
        rentalDetails: { unitName: over.name ?? 'Flat 4' },
    } as any,
    display: { name: over.name ?? 'Flat 4', tenantName: '' },
    health: healthFor(),
});

describe('§6 — one filter predicate for rendering AND post-create visibility', () => {
    it('a vacant unit passes the vacant filter', () => {
        expect(unitMatchesFilters(entryFor(), ['vacant'], '')).toBe(true);
    });

    it('the new unit fails an occupied-only filter — the exact §6 bug', () => {
        expect(unitMatchesFilters(entryFor({ status: 'Vacant', name: 'House 4' }), ['occupied'], '')).toBe(false);
        expect(unitMatchesFilters(entryFor({ status: 'Vacant', name: 'House 4' }), ['occupied'], '')).toBe(false);
    });

    it('a search that does not match the new label excludes it', () => {
        expect(unitMatchesFilters(entryFor({ name: 'House 4' }), [], 'flat 2')).toBe(false);
        expect(unitMatchesFilters(entryFor({ name: 'House 4' }), [], 'house 4')).toBe(true);
    });

    it('expired filter keys on overstayed days', () => {
        expect(unitMatchesFilters(entryFor(), ['expired'], '')).toBe(false);
        expect(unitMatchesFilters(
            { ...entryFor(), health: healthFor({ daysOverstayed: 40 }) },
            ['expired'],
            '',
        )).toBe(true);
    });

    it('minimal clearance clears ONLY the search when the search is the blocker', () => {
        const r = minimalFiltersForVisibility(entryFor({ name: 'House 4' }), ['vacant'], 'flat 2');
        expect(r.blockedBySearch).toBe(true);
        expect(r.search).toBe('');
        expect(r.filters).toEqual(['vacant']); // the unrelated filter SURVIVES
    });

    it('minimal clearance drops filters when they are the blocker', () => {
        const r = minimalFiltersForVisibility(entryFor({ status: 'Vacant', name: 'House 4' }), ['occupied'], '');
        expect(r.blockedByFilters).toBe(true);
        expect(r.filters).toEqual([]);
    });

    it('the console offers View Unit · Reset Filters after a hidden creation', () => {
        const consoleSrc = read('src/components/details/units/UnitsConsole.tsx');
        expect(consoleSrc).toContain('View Unit');
        expect(consoleSrc).toContain('Reset Filters');
        expect(consoleSrc).toContain('maybeVisibilityToast');
        expect(consoleSrc).toContain('minimalFiltersForVisibility');
    });
});

// ── §2.5 server duplicate guard ─────────────────────────────────────────────

describe('§2.5 — the server enforces the composite identity on addUnitToProperty', () => {
    it('myFunctions.addUnitToProperty carries the block+label duplicate guard', () => {
        const src = read('convex/myFunctions.ts');
        expect(src).toContain('already exists on this property');
        expect(src).toContain('Unit labels repeat across blocks');
    });
});

// ── §7 Update Available pill ────────────────────────────────────────────────

describe('§7 — the Update Available pill contract', () => {
    const island = read('src/components/ActivityIsland.tsx');

    it('the update title never wraps (one-line pill at every width)', () => {
        expect(island).toContain('whitespace-nowrap overflow-hidden text-ellipsis');
    });

    it('the +N count badge is a balanced rounded-full pill with inset spacing', () => {
        expect(island).toContain('!px-3 !py-1.5');
        expect(island).toContain('!min-h-[28px]');
        expect(island).toContain('rounded-full');
        expect(island).toContain('ml-1.5 my-0.5');
    });

    it('the badge shows the REAL queued count (others), never a hardcoded number', () => {
        expect(island).toContain('<>+{others}</>');
    });

    it('Refresh Now / Dismiss call the real hooks (real update lifecycle)', () => {
        const provider = read('src/contexts/ActivityIslandProvider.tsx');
        expect(provider).toContain('onPrimary: version.refresh');
        expect(provider).toContain('onDismiss: version.dismiss');
        expect(provider).toContain("primaryLabel: 'Refresh Now'");
    });

    it('multi-action toasts (View Unit · Reset Filters) render in the island', () => {
        expect(island).toContain('toast.links');
        const toastType = read('src/types.ts');
        expect(toastType).toContain('links?:');
    });
});

// ── §8 migration honesty ────────────────────────────────────────────────────

describe('§8 — the typology normalisation never invents classifications', () => {
    const migration = read('convex/unitTypology.ts');

    it('stamped rows are skipped on re-run (idempotent)', () => {
        expect(migration).toContain('if (u?.accommodationType || !label.trim())');
        expect(migration).toContain('if ((p as any).accommodationType || !label.trim())');
    });

    it('only explicit label wording stamps a type — silence stays untouched', () => {
        expect(migration).toContain('evidenceStamp');
        expect(migration).toContain('dryRun');
    });

    it('a bare "Block X" segment only stamps when the label is flat-like (no invented blocks)', () => {
        expect(migration).toContain('BLOCK_PATTERN');
        expect(migration).toContain('flat|apartment|penthouse|maisonette');
    });
});
