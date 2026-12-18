/**
 * rentManagementScope — property-management scope + rent-collection config
 * (2026-12-18 implementation round).
 *
 * Covers the two owner directives:
 *   1. "Recognise that not every estate manages rent" — Full / Estate-only /
 *      Mixed arrangements decide which rent functionality exists, without a
 *      compulsory rent figure.
 *   2. "Correct the annual rent billing anomaly" — the statement raised one
 *      rent line per CALENDAR MONTH with the annual amount (the reported
 *      ₦2,800,000), and the tenancy guard never checked date overlap.
 *
 * The pure helpers live in src/utils/rentManagement.ts; the server keeps a
 * local copy of the same three rules in convex/tenancyLifecycle.ts (Convex
 * bundles separately). These tests pin BOTH copies to the same truth and
 * exercise the pure math directly.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    RENT_MODE_FULL,
    RENT_MODE_ESTATE_ONLY,
    RENT_MODE_MIXED,
    RENT_COLLECTION_MODES,
    resolveRentManagement,
    rentManagedFor,
    rentPeriodWindows,
    periodsOverlap,
    monthsForFrequency,
} from '../../src/utils/rentManagement';
import { validatePropertyForm } from '../../src/utils/propertyFormValidation';

const ROOT = join(process.cwd());
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const SERVER = 'convex/tenancyLifecycle.ts';
const CLIENT = 'src/utils/rentManagement.ts';
const AUTOMATION = 'convex/automationEngine.ts';
const BILL_QUERY = 'convex/tenancyLifecycle.ts';

const DAY_MS = 86_400_000;
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

// ── 1. The three arrangements ────────────────────────────────────────────────

describe('rent management scope: the three arrangements', () => {
    it('exposes exactly the three legitimate arrangements', () => {
        expect(RENT_COLLECTION_MODES).toEqual([
            'Full (Collect Rent)',
            'Management Only (No Rent)',
            'Mixed (Varies by Unit)',
        ]);
    });

    it('Full management collects rent for every unit', () => {
        const d = resolveRentManagement(
            { rentCollectionMode: RENT_MODE_FULL },
            { rentalDetails: { rentManagement: 'not_managed' } }, // override IGNORED outside mixed
        );
        expect(d).toMatchObject({ managed: true, scope: 'full', unitOverride: null });
        expect(rentManagedFor({ rentCollectionMode: RENT_MODE_FULL }, {})).toBe(true);
    });

    it('Estate-only management never collects rent — no rent workflow at all', () => {
        const d = resolveRentManagement(
            { rentCollectionMode: RENT_MODE_ESTATE_ONLY },
            { rentalDetails: { rentManagement: 'managed' } }, // override IGNORED outside mixed
        );
        expect(d).toMatchObject({ managed: false, scope: 'estate_only' });
    });

    it('Mixed management decides per unit — default NOT managed (rent is never billed unless somebody said so)', () => {
        const property = { rentCollectionMode: RENT_MODE_MIXED };
        expect(resolveRentManagement(property, {}).managed).toBe(false);
        expect(resolveRentManagement(property, { rentalDetails: {} }).managed).toBe(false);
        expect(
            resolveRentManagement(property, { rentalDetails: { rentManagement: 'not_managed' } }).managed,
        ).toBe(false);
        expect(
            resolveRentManagement(property, { rentalDetails: { rentManagement: 'managed' } }).managed,
        ).toBe(true);
    });

    it('an unknown/absent mode falls back to Full (legacy rows keep working)', () => {
        expect(rentManagedFor({}, {})).toBe(true);
        expect(rentManagedFor({ rentCollectionMode: 'something-else' }, {})).toBe(true);
    });

    it('frequency → months per billing period (Bi-Annually never falls into the annual branch)', () => {
        expect(monthsForFrequency('Monthly')).toBe(1);
        expect(monthsForFrequency('Quarterly')).toBe(3);
        expect(monthsForFrequency('Bi-Annually')).toBe(6);
        expect(monthsForFrequency('Annually')).toBe(12);
        expect(monthsForFrequency(undefined)).toBe(12);
    });
});

// ── 2. The billing-period windows (the ₦2,800,000 fix) ──────────────────────

describe('rent billing periods: one charge per billing period', () => {
    // The reported field case: No. 20 Westsyde Drive, 27 Oct 2025 → 26 Oct 2026,
    // ₦1,400,000 annually. A Nov–Dec statement window used to show TWO annual
    // charges (₦2,800,000).
    const lease = {
        leaseStart: '2025-10-27',
        leaseEnd: '2026-10-26',
        rentAmount: 1_400_000,
        rentFrequency: 'Annually',
    };

    it('an annual lease raises ONE charge per ANNUAL period — never per calendar month', () => {
        const windows = rentPeriodWindows({
            ...lease,
            fromMs: dayMs('2025-11-01'),
            toMs: dayMs('2025-12-31'),
        });
        expect(windows).toHaveLength(1);
        expect(windows[0].amount).toBe(1_400_000);
        expect(windows[0].label).toBe('27 Oct 2025 → 26 Oct 2026');
    });

    it('the next annual charge belongs to the NEXT annual period (a renewal, not a duplicate)', () => {
        const windows = rentPeriodWindows({
            ...lease,
            fromMs: dayMs('2026-10-27'),
            toMs: dayMs('2026-11-30'),
        });
        expect(windows).toHaveLength(0); // the lease ended 26 Oct 2026 — no invented period
        const renewed = rentPeriodWindows({
            leaseStart: '2026-10-27',
            leaseEnd: '2027-10-26',
            rentAmount: 1_400_000,
            rentFrequency: 'Annually',
            fromMs: dayMs('2026-10-27'),
            toMs: dayMs('2027-10-26'),
        });
        expect(renewed).toHaveLength(1);
        expect(renewed[0].startMs).toBe(dayMs('2026-10-27'));
    });

    it('monthly billing generates one window per month', () => {
        const windows = rentPeriodWindows({
            leaseStart: '2026-01-15',
            rentAmount: 120_000,
            rentFrequency: 'Monthly',
            fromMs: dayMs('2026-01-01'),
            toMs: dayMs('2026-03-31'),
        });
        expect(windows).toHaveLength(3);
        expect(windows.map(w => w.label)).toEqual(['Jan 2026', 'Feb 2026', 'Mar 2026']);
        expect(windows.every(w => w.amount === 120_000)).toBe(true);
    });

    it('quarterly and half-yearly billing generate one window per quarter / half-year', () => {
        const quarter = rentPeriodWindows({
            leaseStart: '2026-01-01',
            rentAmount: 300_000,
            rentFrequency: 'Quarterly',
            fromMs: dayMs('2026-01-01'),
            toMs: dayMs('2026-12-31'),
        });
        expect(quarter).toHaveLength(4);
        const half = rentPeriodWindows({
            leaseStart: '2026-01-01',
            rentAmount: 600_000,
            rentFrequency: 'Bi-Annually',
            fromMs: dayMs('2026-01-01'),
            toMs: dayMs('2026-12-31'),
        });
        expect(half).toHaveLength(2);
    });

    it('windows never extend past the lease end (clamped, not invented)', () => {
        const windows = rentPeriodWindows({
            leaseStart: '2026-03-20',
            leaseEnd: '2026-04-10',
            rentAmount: 50_000,
            rentFrequency: 'Monthly',
            fromMs: dayMs('2026-03-01'),
            toMs: dayMs('2026-06-30'),
        });
        expect(windows).toHaveLength(1);
        expect(windows[0].endMs).toBe(dayMs('2026-04-10'));
    });

    it('a term-less row or a zero amount raises NO rent (rent is never invented)', () => {
        expect(rentPeriodWindows({ leaseStart: '', rentAmount: 1_400_000, fromMs: 0, toMs: 1 })).toEqual([]);
        expect(rentPeriodWindows({ leaseStart: '2026-01-01', rentAmount: 0, fromMs: 0, toMs: 1 })).toEqual([]);
    });
});

// ── 3. Tenancy overlap guard ────────────────────────────────────────────────

describe('tenancy integrity: inclusive date-range overlap', () => {
    it('rejects the inclusive overlap the spec defines', () => {
        expect(periodsOverlap(
            dayMs('2025-10-27'), dayMs('2026-10-26'),
            dayMs('2026-10-26'), dayMs('2027-10-26'),
        )).toBe(true); // shared boundary day = overlap
    });

    it('allows back-to-back tenancies (previous ended before the new start)', () => {
        expect(periodsOverlap(
            dayMs('2025-10-27'), dayMs('2026-10-26'),
            dayMs('2026-10-27'), dayMs('2027-10-26'),
        )).toBe(false);
    });

    it('treats an open-ended period as overlapping anything after its start', () => {
        expect(periodsOverlap(
            dayMs('2025-10-27'), null,
            dayMs('2099-01-01'), null,
        )).toBe(true);
        expect(periodsOverlap(
            dayMs('2025-10-27'), null,
            dayMs('2025-01-01'), dayMs('2025-09-30'),
        )).toBe(false);
    });
});

// ── 4. Server mirror pinning (the rules the mutations enforce) ──────────────

describe('server mirror: the mutations enforce the same scope and integrity rules', () => {
    const server = read(SERVER);

    it('allocateTenant makes rent terms OPTIONAL and scope-gated', () => {
        expect(server).toMatch(/rentAmount: v\.optional\(v\.number\(\)\)/);
        expect(server).toContain('Rent amount is required: this firm collects rent for this unit.');
        expect(server).toContain('rentManaged: rentScope.managed');
    });

    it('the server carries the SAME three-arrangement rules as the client module', () => {
        expect(server).toContain('"Management Only (No Rent)"');
        expect(server).toContain('"Mixed (Varies by Unit)"');
        // The client copy
        const client = read(CLIENT);
        expect(client).toContain("'Management Only (No Rent)'");
        expect(client).toContain("'Mixed (Varies by Unit)'");
        // Mixed default: a unit with NO override is NOT managed.
        expect(server).toMatch(/managed: override === "managed"/);
        expect(client).toMatch(/managed: override === 'managed'/);
    });

    it('every tenancy write path runs the overlap guard', () => {
        // allocate + record-existing + renewal (excluding its own row) + transfer target + backfill
        expect(server).toContain('await assertNoOverlappingTenancy(ctx, firmId, unitKey, start, end)');
        expect(server).toContain('await assertNoOverlappingTenancy(ctx, firmId, unitKey, snap.leaseStart');
        expect(server).toContain('assertNoOverlappingTenancy(ctx, firmId, String(t.unitKey || ""), start, end, t._id)');
        expect(server).toContain('await assertNoOverlappingTenancy(ctx, firmId, targetKey, start, end)');
        expect(server).toContain('hasOverlappingTenancy(ctx, firmId, unitKey, startDay');
    });

    it('the guard lives in the MUTATION transaction with a clear conflict error', () => {
        expect(server).toContain('This lease period overlaps an existing tenancy for this unit');
        expect(server).toContain('withIndex("by_firm_unit_key"');
    });

    it('renewals keep the signed snapshot and drop rent when the scope says estate-only', () => {
        expect(server).toContain('const renewRentAmount = renewScope.managed ? rentAmount : null;');
        expect(server).toContain('rentManaged: renewScope.managed');
        expect(server).toContain('rentManaged: transferScope.managed');
    });

    it('the schema snapshots rentManaged on the tenancy row', () => {
        const schema = read('convex/schema.ts');
        expect(schema).toContain('rentManaged: v.optional(v.boolean())');
    });
});

// ── 5. The statement: rent only where managed, one line per period ──────────

describe('resident statement: frequency-correct, scope-gated rent lines', () => {
    const bill = read(BILL_QUERY);

    it('the per-calendar-month rent loop is GONE', () => {
        expect(bill).not.toContain('per calendar month in the window');
        expect(bill).not.toMatch(/setMonth\(d\.getMonth\(\) \+ 1\)/);
    });

    it('rent lines come from the billing-period windows', () => {
        expect(bill).toContain('rentPeriodWindowsFor({');
        expect(bill).toContain('`Rent — ${w.label}`');
    });

    it('the statement reports the rent scope so the UI can suppress the section', () => {
        expect(bill).toContain('rentManaged,');
        expect(bill).toContain('rentScope,');
    });

    it('the rent-collection automations skip units outside the rent scope', () => {
        const automation = read(AUTOMATION);
        expect(automation).toContain('Management Only (No Rent)');
        expect(automation).toContain('Mixed (Varies by Unit)');
        expect(automation).toMatch(/if \(estateOnly \|\| \(mixed && !mixedManaged\)\) continue;/);
    });
});

// ── 6. Form validation honours the per-unit responsibility ──────────────────

describe('property form validation: rent only required where actually managed', () => {
    const baseArgs = {
        address: 'No. 20 Westsyde Drive',
        units: [
            { unitName: 'Unit A', rentAmount: 0 },
            { unitName: 'Unit B', rentAmount: 0 },
        ],
        rentCollecting: true,
        isTenanted: true,
    } as any;

    it('full management still requires rent on every tenanted unit', () => {
        const { unitErrors } = validatePropertyForm(baseArgs);
        expect(unitErrors[0]?.rentAmount).toBeTruthy();
        expect(unitErrors[1]?.rentAmount).toBeTruthy();
    });

    it('mixed management requires rent ONLY where the unit is rent-managed', () => {
        const { unitErrors } = validatePropertyForm({
            ...baseArgs,
            rentManagedByUnit: [true, false],
        });
        expect(unitErrors[0]?.rentAmount).toBeTruthy();
        expect(unitErrors[1]?.rentAmount).toBeFalsy();
    });

    it('estate-only management requires no rent at all', () => {
        const { unitErrors } = validatePropertyForm({ ...baseArgs, rentCollecting: false });
        expect(unitErrors[0]?.rentAmount).toBeFalsy();
    });
});

// ── 7. The reconciler: duplicates are ended, never deleted ──────────────────

describe('duplicate-tenancy reconciler: safe by construction', () => {
    const recon = read('convex/tenancyReconciliation.ts');

    it('marks duplicates duplicate_reconciled (audit trail, no deletion)', () => {
        expect(recon).toContain('"duplicate_reconciled"');
        expect(recon).toContain('findDuplicateActiveTenancies');
        expect(recon).toContain('dryRun: v.optional(v.boolean())');
        expect(recon).toContain('const dryRun = args.dryRun !== false;');
        // The reconciler NEVER deletes: no ctx.db.delete anywhere in the module.
        expect(recon).not.toMatch(/ctx\.db\.delete/);
    });

    it('different-resident overlaps are conflicts, never auto-fixed', () => {
        expect(recon).toContain('conflict');
        expect(recon).toContain('sameResident');
    });
});
