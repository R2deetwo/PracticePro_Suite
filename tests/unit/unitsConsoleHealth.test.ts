/**
 * unitsConsoleHealth.test.ts — the Unit Health rubric (UNITS_PAGE_REDESIGN §3.2)
 * plus the Phase 2 pins of the Atrium/Komplete brief (§7–§8, docs/audits/
 * ATRIUM_KOMPLETE_Properties_Units_Discovery_and_Implementation_Plan.md).
 *
 * deriveUnitHealth is the pure derivation behind the health dot, the
 * attention work queue, the filters and the default attention-first sort.
 * These tests pin the rubric: Action > Watch > OK; vacant/listed carry no
 * health; every trigger maps to the right level + a human reason; the FIVE
 * status dimensions stay separate (occupied + expired lease ≠ vacant);
 * every action-level unit names its primary issue; the work queue counts
 * affected units vs outstanding issues separately, severity-ordered.
 *
 * The BASE fixture is a healthy, freshly-let unit (lease started days ago,
 * monthly cadence, no elapsed billing cycles, active ledger row) — each
 * test then flips exactly one input.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    deriveUnitHealth,
    arrearsTokens,
    compareUnitsByAttention,
    matchesAttentionCategory,
    buildAttentionQueue,
    ATTENTION_SEVERITY_ORDER,
} from '../../src/components/details/units/useUnitHealth';
import type { Property } from '../../src/types';

// Month-boundary-proof fixtures (2026-12-01 flake): the "fresh, complete"
// baseline must always describe the CURRENT month — a hard-coded November
// lease turns one-cycle-behind (watch) the moment the calendar rolls over.
const TODAY = new Date();
const Y = TODAY.getFullYear();
const M = TODAY.getMonth();
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const MONTH_START = iso(new Date(Y, M, 1));
const MONTH_END = iso(new Date(Y, M + 1, 0));
const NEXT_YEAR_SAME_MONTH_END = iso(new Date(Y + 1, M + 1, 0));

const baseProperty = { id: 'p1', address: 'No. 20 Westsyde Drive, Ogombo, Ajah' } as unknown as Property;
const ACTIVE_LEDGER = { resolved: true, active: { tenantName: 'Mr. Chigozie' }, total: 1 };

/** Stored scPeriods DEMAND rows — one unpaid entry per elapsed month, as the
 *  payment drawer writes them (status 'outstanding', per-period amount).
 *  Phase 3 (brief §9c): only a RECORDED demand can be overdue, so every
 *  "SC arrears" fixture must carry its ledger. */
const demandLedger = (startY: number, startM: number, months: number, amount: number) =>
    Array.from({ length: months }, (_, i) => ({
        index: i + 1,
        dueDate: iso(new Date(startY, startM + i, 1)),
        status: 'outstanding',
        amount,
    }));

/** Fresh, complete unit whose first rent cycle is already settled → the OK baseline. */
const mkUnit = (overrides: Record<string, any> = {}): Property => ({
    id: 'u1',
    status: 'Occupied',
    rentalDetails: {
        unitName: 'Unit 1',
        tenantName: 'Mr. Chigozie',
        tenantPhone: '08031234567',
        rentAmount: 250_000,
        rentFrequency: 'Monthly',
        leaseStart: MONTH_START,
        leaseEnd: NEXT_YEAR_SAME_MONTH_END,
        serviceChargeAmount: 0, // no SC stream on the baseline unit
    },
    rentPaymentHistory: [
        { amount: 250_000, paidDate: iso(new Date(Y, M, 2)), status: 'paid', periodStart: MONTH_START, periodEnd: MONTH_END },
    ],
    ...overrides,
} as unknown as Property);

const healthy = (unit: Property, over: Partial<Parameters<typeof deriveUnitHealth>[0]> = {}) =>
    deriveUnitHealth({ unit, property: baseProperty, includeRent: true, tenancyStatus: ACTIVE_LEDGER, tickets: [], ...over });

describe('Unit Health rubric (deriveUnitHealth)', () => {
    it('a clean occupied unit is OK with a "records complete" reason', () => {
        const h = healthy(mkUnit());
        expect(h.level).toBe('ok');
        expect(h.reasons.join(' ')).toContain('Records complete');
    });

    it('vacant and listed units carry NO health (occupancy axis only)', () => {
        for (const status of ['Vacant', 'Listed']) {
            const h = healthy(mkUnit({ status }));
            expect(h.level).toBe('none');
            expect(h.reasons).toEqual([]);
        }
    });

    it('an expired lease with the resident in place is ACTION with days overstayed', () => {
        const h = healthy(mkUnit({ rentalDetails: { unitName: 'Unit 1', tenantName: 'A', tenantPhone: '080', rentAmount: 100, rentFrequency: 'Monthly', leaseStart: '2024-01-01', leaseEnd: '2025-01-01' } }));
        expect(h.level).toBe('action');
        expect(h.daysOverstayed).toBeGreaterThan(300);
        expect(h.reasons.some(r => r.includes('overstayed'))).toBe(true);
    });

    it('overdue service-charge cycles are ACTION and produce SC arrears tokens', () => {
        // Lease ran long ago with a real monthly SC → cycles closed unpaid.
        // Phase 3 (Atrium brief §9c, 2026-12 — missing ≠ overdue): SC is a
        // DEMAND ledger, so the fixture now carries the stored scPeriods
        // demand records; a cycle with no record is "no record", not overdue.
        const h = healthy(mkUnit({ rentalDetails: { unitName: 'Unit 2', tenantName: 'B', tenantPhone: '080', rentAmount: 100, rentFrequency: 'Monthly', leaseStart: '2023-01-01', leaseEnd: '2026-06-01', serviceChargeAmount: 50_000, serviceChargeFrequency: 'Monthly', scPeriods: demandLedger(2023, 0, 24, 50_000) } }));
        expect(h.streams.sc.overdueCount).toBeGreaterThan(0);
        expect(h.level).toBe('action');
        const tokens = arrearsTokens(h.streams);
        expect(tokens.some(t => t.label.startsWith('SC ') && t.tone === 'overdue')).toBe(true);
    });

    it('occupied without tier-1 records (no tenant name or lease end) is ACTION', () => {
        const h = healthy(mkUnit({ rentalDetails: { unitName: 'Unit 3', rentAmount: 100, rentFrequency: 'Monthly', leaseStart: MONTH_START, leaseEnd: NEXT_YEAR_SAME_MONTH_END } }));
        expect(h.level).toBe('action');
        expect(h.reasons.some(r => r.includes('records incomplete'))).toBe(true);
    });

    it('a quit notice served is ACTION', () => {
        const tracker = { quitNoticeStatus: 'served', quitNoticeServedDate: Date.now() - 86_400_000, sevenDayNoticeStatus: 'none' };
        const h = healthy(mkUnit({ rentalDetails: { unitName: 'U', tenantName: 'C', tenantPhone: '080', rentAmount: 100, rentFrequency: 'Monthly', leaseStart: MONTH_START, leaseEnd: NEXT_YEAR_SAME_MONTH_END, evictionTracker: tracker } }));
        expect(h.level).toBe('action');
        expect(h.reasons.some(r => r.includes('Quit notice served'))).toBe(true);
    });

    it('a stale maintenance ticket (>24h) is ACTION; a fresh one is WATCH', () => {
        const stale = healthy(mkUnit(), { tickets: [{ status: 'open', isStale: true }] });
        expect(stale.level).toBe('action');
        const fresh = healthy(mkUnit(), { tickets: [{ status: 'open', isStale: false }] });
        expect(fresh.level).toBe('watch');
        expect(fresh.reasons.some(r => r.includes('open maintenance ticket'))).toBe(true);
    });

    it('occupied without a tenancy-ledger row is WATCH (record the resident)', () => {
        const h = healthy(mkUnit(), { tenancyStatus: { resolved: true, active: null, total: 0 } });
        expect(h.level).toBe('watch');
        expect(h.reasons.some(r => r.includes('without a tenancy ledger row'))).toBe(true);
    });

    it('the attention-first sort puts Action above Watch above OK, then most-overstayed', () => {
        const mk = (name: string, level: 'action' | 'watch' | 'ok', days = 0) => ({
            name,
            health: { level, daysOverstayed: days, streams: { rent: { overdueCount: 0 }, sc: { overdueCount: 0 }, mv: { overdueCount: 0 } } } as any,
        });
        const sorted = [mk('Unit 9', 'ok'), mk('Unit 2', 'action', 10), mk('Unit 7', 'watch'), mk('Unit 1', 'action', 40)]
            .sort(compareUnitsByAttention as any);
        expect(sorted.map(s => s.name)).toEqual(['Unit 1', 'Unit 2', 'Unit 7', 'Unit 9']);
    });
});

// ── Phase 2 (brief §7) — the five status dimensions ────────────────────────

describe('Phase 2 — the five status dimensions stay separate (brief §7)', () => {
    it('an occupied unit with an expired lease is NOT vacant: occupancy stays occupied, tenancy goes expired', () => {
        const h = healthy(mkUnit({ rentalDetails: { unitName: 'Unit 1', tenantName: 'A', tenantPhone: '080', rentAmount: 100, rentFrequency: 'Monthly', leaseStart: '2024-01-01', leaseEnd: '2025-01-01' } }));
        expect(h.dimensions.occupancy).toBe('occupied');
        expect(h.dimensions.tenancy).toBe('expired');
        expect(h.level).toBe('action');
        expect(h.daysOverstayed).toBeGreaterThan(300);
        // The primary issue names it — never a generic ACTION.
        expect(h.primary?.category).toBe('expired');
        expect(h.primary?.label).toContain('Lease expired');
        expect(h.primary?.verb).toBe('Review tenancy');
        expect(h.primary?.short).toBe('LEASE EXPIRED');
    });

    it('occupied WITHOUT a tenancy-ledger row renders "Tenancy record missing" (amber watch), never red', () => {
        const h = healthy(mkUnit(), { tenancyStatus: { resolved: true, active: null, total: 0 } });
        expect(h.dimensions.tenancy).toBe('not_recorded');
        expect(h.dimensions.records).toBe('incomplete');
        expect(h.level).toBe('watch'); // amber — missing information, not a breach
        expect(h.primary?.category).toBe('unrecorded');
        expect(h.primary?.label).toBe('Tenancy record missing');
        expect(h.primary?.verb).toBe('Record tenancy');
    });

    it('financial "unverified" (occupied, no configured stream) is amber watch, never a confirmed debt', () => {
        const h = healthy(mkUnit({ rentalDetails: { unitName: 'Unit 9', tenantName: 'D', tenantPhone: '080', rentAmount: 0, rentFrequency: 'Monthly', leaseStart: MONTH_START, leaseEnd: NEXT_YEAR_SAME_MONTH_END, serviceChargeAmount: 0 } }));
        expect(h.dimensions.financial).toBe('unverified');
        expect(h.level).toBe('watch');
        expect(h.primary?.short).toBe('NEEDS INFO');
    });

    /** A pure-arrears unit: SC cycles overdue on a LIVE lease (started two
     *  years ago, runs one more — ~67% elapsed, so tenancy stays 'active')
     *  with the rent stream absent (Management-Only property) — so the
     *  primary issue is arrears, not the tenancy that severity puts above.
     *  Phase 3 (brief §9c, 2026-12): the SC ledger carries a stored demand
     *  entry per elapsed month — only a RECORDED demand can be overdue. */
    const mkArrearsUnit = () => healthy(
        mkUnit({ rentalDetails: { unitName: 'Unit 2', tenantName: 'B', tenantPhone: '080', rentAmount: 0, rentFrequency: 'Monthly', leaseStart: iso(new Date(Y - 2, M, 1)), leaseEnd: iso(new Date(Y + 1, M, 1)), serviceChargeAmount: 50_000, serviceChargeFrequency: 'Monthly', scPeriods: demandLedger(Y - 2, M, 24, 50_000) } }),
        { includeRent: false }
    );

    it('financial "advance" — a future pre-paid cycle reads as paid ahead, clear level', () => {
        const nextMonthStart = iso(new Date(Y, M + 1, 1));
        const nextMonthEnd = iso(new Date(Y, M + 2, 0));
        const h = healthy(mkUnit({
            rentPaymentHistory: [
                { amount: 250_000, paidDate: iso(new Date(Y, M, 2)), status: 'paid', periodStart: MONTH_START, periodEnd: MONTH_END },
                { amount: 250_000, paidDate: iso(new Date(Y, M, 2)), status: 'paid', periodStart: nextMonthStart, periodEnd: nextMonthEnd },
            ],
        }));
        expect(h.dimensions.financial).toBe('advance');
        expect(h.level).toBe('ok');
        expect(h.primary).toBeNull();
    });

    it('the maintenance dimension separates stale (attention) from open (in_progress) from none (normal)', () => {
        expect(healthy(mkUnit(), { tickets: [{ status: 'open', isStale: true }] }).dimensions.maintenance).toBe('attention');
        expect(healthy(mkUnit(), { tickets: [{ status: 'open', isStale: false }] }).dimensions.maintenance).toBe('in_progress');
        expect(healthy(mkUnit()).dimensions.maintenance).toBe('normal');
    });

    it('EVERY action-level unit carries a specific primary issue (label + verb + badge-safe short)', () => {
        const expired = healthy(mkUnit({ rentalDetails: { unitName: 'U', tenantName: 'A', tenantPhone: '080', rentAmount: 100, rentFrequency: 'Monthly', leaseStart: '2024-01-01', leaseEnd: '2025-01-01' } }));
        const arrears = mkArrearsUnit();
        const stale = healthy(mkUnit(), { tickets: [{ status: 'open', isStale: true }] });
        const tier1 = healthy(mkUnit({ rentalDetails: { unitName: 'U', rentAmount: 100, rentFrequency: 'Monthly', leaseStart: MONTH_START, leaseEnd: NEXT_YEAR_SAME_MONTH_END } }));
        const evicted = healthy(mkUnit({ rentalDetails: { unitName: 'U', tenantName: 'C', tenantPhone: '080', rentAmount: 100, rentFrequency: 'Monthly', leaseStart: MONTH_START, leaseEnd: NEXT_YEAR_SAME_MONTH_END, evictionTracker: { quitNoticeStatus: 'served', quitNoticeServedDate: Date.now() - 86_400_000, sevenDayNoticeStatus: 'none' } } }));
        for (const [name, h] of [['expired', expired], ['arrears', arrears], ['stale', stale], ['tier1', tier1], ['eviction', evicted]] as const) {
            expect(h.level, name).toBe('action');
            expect(h.primary, name).not.toBeNull();
            expect(h.primary!.short.length, name).toBeGreaterThan(3);
            expect(h.primary!.label.length, name).toBeGreaterThan(3);
            expect(h.primary!.verb.length, name).toBeGreaterThan(3);
            expect(h.primary!.short, name).not.toBe('ACTION');
        }
    });

    it('arrears primary names the stream and carries the "View arrears" verb', () => {
        const h = mkArrearsUnit();
        expect(h.dimensions.financial).toBe('in_arrears');
        expect(h.dimensions.tenancy).toBe('active'); // lease still live — pure money problem
        expect(h.primary?.category).toBe('arrears');
        expect(h.primary?.short).toBe('SC OVERDUE');
        expect(h.primary?.label).toContain('Service charge overdue');
        expect(h.primary?.verb).toBe('View arrears');
    });
});

// ── Phase 2 (brief §8) — the attention work queue ───────────────────────────

describe('Phase 2 — the attention work queue (brief §8)', () => {
    // Hand-computed fixture (the brief's acceptance criteria):
    //   U1 expired lease + SC arrears        → 2 issues (expired, arrears)
    //   U2 occupied, no ledger row           → 2 issues (unrecorded, incomplete)
    //   U3 fresh open ticket                 → 1 issue  (tickets)
    //   U4 clean                             → 0 issues
    //   affectedUnits = 3 · outstandingIssues = 5 (U1:2 + U2:2 + U3:1)
    const expiredUnit = mkUnit({ id: 'u-exp', rentalDetails: { unitName: 'Unit 1', tenantName: 'A', tenantPhone: '080', rentAmount: 100, rentFrequency: 'Monthly', leaseStart: '2024-01-01', leaseEnd: '2025-01-01' } });
    const unrecordedUnit = mkUnit({ id: 'u-unrec', rentalDetails: { unitName: 'Unit 2', tenantName: 'B', tenantPhone: '080', rentAmount: 100, rentFrequency: 'Monthly', leaseStart: MONTH_START, leaseEnd: NEXT_YEAR_SAME_MONTH_END } });
    const ticketedUnit = mkUnit({ id: 'u-ticket' });
    const cleanUnit = mkUnit({ id: 'u-clean' });
    const fixture = [
        { unit: expiredUnit, health: deriveUnitHealth({ unit: expiredUnit, property: baseProperty, includeRent: true, tenancyStatus: ACTIVE_LEDGER, tickets: [] }) },
        { unit: unrecordedUnit, health: deriveUnitHealth({ unit: unrecordedUnit, property: baseProperty, includeRent: true, tenancyStatus: { resolved: true, active: null, total: 0 }, tickets: [] }) },
        { unit: ticketedUnit, health: deriveUnitHealth({ unit: ticketedUnit, property: baseProperty, includeRent: true, tenancyStatus: ACTIVE_LEDGER, tickets: [{ status: 'open', isStale: false }] }) },
        { unit: cleanUnit, health: deriveUnitHealth({ unit: cleanUnit, property: baseProperty, includeRent: true, tenancyStatus: ACTIVE_LEDGER, tickets: [] }) },
    ];
    const healths = fixture.map(f => f.health);

    it('affected units (3) and outstanding issues (5) are counted SEPARATELY', () => {
        const q = buildAttentionQueue(healths);
        expect(q.affectedUnits).toBe(3);
        expect(q.outstandingIssues).toBe(5);
    });

    it('per-category counts match the hand-computed fixture', () => {
        const q = buildAttentionQueue(healths);
        const byKey = Object.fromEntries(q.categories.map(c => [c.key, c.count]));
        expect(byKey).toEqual({ expired: 1, arrears: 1, tickets: 1, unrecorded: 1, incomplete: 1 });
    });

    it('category chips filter to exactly the right units', () => {
        const [expired, unrecorded, ticketed, clean] = healths;
        expect(matchesAttentionCategory(expired, 'expired')).toBe(true);
        expect(matchesAttentionCategory(expired, 'arrears')).toBe(true);
        expect(matchesAttentionCategory(expired, 'tickets')).toBe(false);
        expect(matchesAttentionCategory(unrecorded, 'unrecorded')).toBe(true);
        expect(matchesAttentionCategory(unrecorded, 'incomplete')).toBe(true);
        expect(matchesAttentionCategory(unrecorded, 'expired')).toBe(false);
        expect(matchesAttentionCategory(ticketed, 'tickets')).toBe(true);
        expect(matchesAttentionCategory(ticketed, 'arrears')).toBe(false);
        expect(matchesAttentionCategory(clean, 'expired')).toBe(false);
        expect(matchesAttentionCategory(clean, 'unrecorded')).toBe(false);
    });

    it('chips are severity-ordered, NOT count-ordered', () => {
        // Three ticketed units, one expired-only unit (rent stream absent —
        // no co-occurring arrears): expired still comes first.
        const manyTickets = Array.from({ length: 3 }, (_, i) => {
            const u = mkUnit({ id: `u-t${i}` });
            return deriveUnitHealth({ unit: u, property: baseProperty, includeRent: true, tenancyStatus: ACTIVE_LEDGER, tickets: [{ status: 'open', isStale: false }] });
        });
        const expiredOnlyUnit = mkUnit({ id: 'u-exp-only', rentalDetails: { unitName: 'Unit 1', tenantName: 'A', tenantPhone: '080', rentAmount: 0, rentFrequency: 'Monthly', leaseStart: '2024-01-01', leaseEnd: '2025-01-01', serviceChargeAmount: 0 } });
        const oneExpired = deriveUnitHealth({ unit: expiredOnlyUnit, property: baseProperty, includeRent: false, tenancyStatus: ACTIVE_LEDGER, tickets: [] });
        expect(matchesAttentionCategory(oneExpired, 'expired')).toBe(true);
        expect(matchesAttentionCategory(oneExpired, 'arrears')).toBe(false);
        const q = buildAttentionQueue([oneExpired, ...manyTickets]);
        expect(q.categories[0].key).toBe('expired');
        expect(q.categories[1].key).toBe('tickets');
        expect(q.categories[1].count).toBe(3);
        // And the order follows the severity table, never the raw counts.
        const keys = q.categories.map(c => c.key);
        expect(keys).toEqual([...keys].sort((a, b) => ATTENTION_SEVERITY_ORDER.indexOf(a) - ATTENTION_SEVERITY_ORDER.indexOf(b)));
    });

    it('vacant units never enter the occupied-only categories (unrecorded/expiring/expired)', () => {
        const vacant = mkUnit({ status: 'Vacant' });
        const h = deriveUnitHealth({ unit: vacant, property: baseProperty, includeRent: true, tenancyStatus: undefined, tickets: [] });
        expect(h.dimensions.occupancy).toBe('vacant');
        expect(matchesAttentionCategory(h, 'unrecorded')).toBe(false);
        expect(matchesAttentionCategory(h, 'expiring')).toBe(false);
        expect(matchesAttentionCategory(h, 'expired')).toBe(false);
        expect(matchesAttentionCategory(h, 'incomplete')).toBe(false);
        // …but a vacant unit can still carry a ticket or an eviction.
        const vacantTicketed = mkUnit({ status: 'Vacant' });
        const ht = deriveUnitHealth({ unit: vacantTicketed, property: baseProperty, includeRent: true, tenancyStatus: undefined, tickets: [{ status: 'open', isStale: false }] });
        expect(matchesAttentionCategory(ht, 'tickets')).toBe(true);
    });

    it('a watch-grade open ticket enters the queue without making the unit red', () => {
        const h = healths[2];
        expect(h.level).toBe('watch');
        expect(matchesAttentionCategory(h, 'tickets')).toBe(true);
    });
});

// ── Phase 3 (brief §9c) — missing ≠ overdue in the Units attention model ─────

describe('Phase 3 (brief §9c) — an unrecorded SC period is never an arrears claim', () => {
    /** The same live-lease SC unit as the Phase 2 arrears fixture, but with
     *  NO stored demand records — the production fleet's common shape today. */
    const mkUnrecordedScUnit = () => healthy(
        mkUnit({ rentalDetails: { unitName: 'Unit 2', tenantName: 'B', tenantPhone: '080', rentAmount: 0, rentFrequency: 'Monthly', leaseStart: iso(new Date(Y - 2, M, 1)), leaseEnd: iso(new Date(Y + 1, M, 1)), serviceChargeAmount: 50_000, serviceChargeFrequency: 'Monthly' } }),
        { includeRent: false }
    );
    /** …and WITH a stored demand entry per elapsed month — a genuine ledger. */
    const mkRecordedScUnit = () => healthy(
        mkUnit({ rentalDetails: { unitName: 'Unit 2', tenantName: 'B', tenantPhone: '080', rentAmount: 0, rentFrequency: 'Monthly', leaseStart: iso(new Date(Y - 2, M, 1)), leaseEnd: iso(new Date(Y + 1, M, 1)), serviceChargeAmount: 50_000, serviceChargeFrequency: 'Monthly', scPeriods: demandLedger(Y - 2, M, 24, 50_000) } }),
        { includeRent: false }
    );

    it('past-window SC periods with NO stored demand record: no overdue count, no arrears token, not in_arrears', () => {
        const h = mkUnrecordedScUnit();
        expect(h.streams.sc.overdueCount).toBe(0);
        expect(h.streams.sc.unrecordedCount).toBe(24);      // two years of "no record"
        expect(h.dimensions.financial).not.toBe('in_arrears');
        expect(h.dimensions.financial).toBe('due');          // the current cycle is still amber-due
        expect(arrearsTokens(h.streams).some(t => t.tone === 'overdue')).toBe(false);
        expect(h.level).not.toBe('action');
        expect(h.reasons.some(r => r.includes('overdue'))).toBe(false);
    });

    it('the same unit WITH a stored demand ledger is in arrears, red, "View arrears"', () => {
        const h = mkRecordedScUnit();
        expect(h.streams.sc.overdueCount).toBeGreaterThan(0);
        expect(h.dimensions.financial).toBe('in_arrears');
        expect(h.level).toBe('action');
        expect(h.primary?.category).toBe('arrears');
        expect(h.primary?.verb).toBe('View arrears');
    });

    it('the attention queue: "arrears" is only ever fed by a recorded demand (never by missing SC records)', () => {
        const unrecorded = mkUnrecordedScUnit();
        const recorded = mkRecordedScUnit();
        expect(matchesAttentionCategory(unrecorded, 'arrears')).toBe(false);
        expect(matchesAttentionCategory(recorded, 'arrears')).toBe(true);
        const q = buildAttentionQueue([unrecorded, recorded]);
        expect(q.categories.find(c => c.key === 'arrears')?.count).toBe(1); // the recorded ledger only
    });

    it('rent is NOT softened: a past-window unpaid RENT period still makes the unit arrears (rent stays time-derived)', () => {
        const h = healthy(mkUnit({ rentPaymentHistory: [], rentalDetails: { unitName: 'Unit 7', tenantName: 'E', tenantPhone: '080', rentAmount: 100_000, rentFrequency: 'Monthly', leaseStart: iso(new Date(Y, M - 3, 1)), leaseEnd: NEXT_YEAR_SAME_MONTH_END, serviceChargeAmount: 0 } }));
        expect(h.streams.rent.overdueCount).toBe(3);
        expect(h.dimensions.financial).toBe('in_arrears');
        expect(matchesAttentionCategory(h, 'arrears')).toBe(true);
        expect(h.primary?.short).toBe('RENT OVERDUE');
    });

    it('MV is a demand ledger too: an undemanded minimum vend period is never overdue', () => {
        const base = { unitName: 'Unit 5', tenantName: 'F', tenantPhone: '080', rentAmount: 0, rentFrequency: 'Monthly', leaseStart: iso(new Date(Y, M - 3, 1)), leaseEnd: NEXT_YEAR_SAME_MONTH_END, serviceChargeAmount: 0 };
        const unrecorded = healthy(mkUnit({ rentalDetails: base, minimumVendEnabled: true, minimumVendAmount: 5000 }), { includeRent: false });
        expect(unrecorded.streams.mv.overdueCount).toBe(0);
        expect(unrecorded.streams.mv.unrecordedCount).toBe(3);
        const recorded = healthy(mkUnit({
            rentalDetails: { ...base, mvPeriods: demandLedger(Y, M - 3, 3, 5000) },
            minimumVendEnabled: true, minimumVendAmount: 5000,
        }), { includeRent: false });
        expect(recorded.streams.mv.overdueCount).toBe(3);
        expect(recorded.dimensions.financial).toBe('in_arrears');
    });
});

// ── Phase 2 — render contracts (source pins, the repo's established style) ──

describe('Phase 2 — render contracts (source-contract pins)', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const repoRoot = existsSync(resolvePath(here, '../../convex/myFunctions.ts')) ? resolvePath(here, '../..') : process.cwd();
    const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');
    const phase2Files = [
        'src/components/details/units/useUnitHealth.ts',
        'src/components/details/units/UnitHealthBadge.tsx',
        'src/components/details/units/statusClasses.ts',
        'src/components/details/units/UnitRow.tsx',
        'src/components/details/units/UnitsCardsView.tsx',
        'src/components/details/units/UnitsAttentionBar.tsx',
        'src/components/details/units/UnitsConsole.tsx',
        'src/components/details/units/UnitsToolbar.tsx',
    ].map(read);

    it('the health badge names the primary issue — no generic ACTION label (brief §7)', () => {
        const badge = read('src/components/details/units/UnitHealthBadge.tsx');
        expect(badge).toContain('health.primary\n        ? health.primary.short');
        expect(badge).toContain("health.level === 'action' || health.level === 'watch'");
    });

    it('UnitRow renders occupancy chip AND tenancy badge as two separate badges', () => {
        const row = read('src/components/details/units/UnitRow.tsx');
        expect(row).toContain('TENANCY_CLASS[tenancy]');
        expect(row).toContain('TENANCY_LABEL[tenancy]');
        expect(row).toContain('health.dimensions.tenancy');
        // the distinct financial cues exist beside the arrears tokens
        expect(row).toContain("health.dimensions.financial === 'unverified'");
        expect(row).toContain("health.dimensions.financial === 'advance'");
    });

    it('the attention bar counts affected units vs outstanding issues separately, chips severity-ordered', () => {
        const bar = read('src/components/details/units/UnitsAttentionBar.tsx');
        expect(bar).toContain('queue.affectedUnits');
        expect(bar).toContain('queue.outstandingIssues');
        expect(bar).toContain('a unit can carry more than one');
        expect(bar).toContain('queue.categories.map'); // render order = severity order from the engine
        expect(bar).toContain('aria-pressed={active}');
        expect(bar).toContain('onSelectCategory(key)');
    });

    it('the cards action button verbs match the displayed issue (brief §7)', () => {
        const cards = read('src/components/details/units/UnitsCardsView.tsx');
        for (const verb of ['Collect rent', 'View arrears', 'Review tenancy', 'Complete unit record', 'Record tenancy', 'Open maintenance request', 'Review legal file', 'Record payment']) {
            expect(cards).toContain(verb);
        }
        expect(cards).toContain('p.category'); // the verb switch is driven by the engine's primary
    });

    it('the console wires the queue: same predicate for chips and filters, deep-link intact', () => {
        const uc = read('src/components/details/units/UnitsConsole.tsx');
        expect(uc).toContain('buildAttentionQueue(entries.map(e => e.health))');
        expect(uc).toContain('matchesAttentionCategory(e.health, cat)');
        expect(uc).toContain('selectAttentionCategory');
        // 2026-12-27 (Atrium remediation §6): the FILTER predicate moved into
        // the shared unitMatchesFilters (one rule for rendering AND the
        // post-create visibility check) — the queue categories still filter
        // through the same ATTENTION_SEVERITY_ORDER logic, now inside the
        // shared predicate, and the console delegates to it.
        expect(uc).toContain('unitMatchesFilters(e, activeFilters');
        const health = read('src/components/details/units/useUnitHealth.ts');
        expect(health).toContain('ATTENTION_SEVERITY_ORDER.includes(f as AttentionCategory)');
        expect(health).toContain('export function unitMatchesFilters');
        expect(health).toContain('export function minimalFiltersForVisibility');
    });

    it('no gray-* tokens and no deprecated-radius growth in the Phase 2 files (gates hold)', () => {
        for (const src of phase2Files) {
            expect(src).not.toMatch(/\bgray-\d{2,3}\b/);
        }
        const bar = read('src/components/details/units/UnitsAttentionBar.tsx');
        // Assembled so the linter's no-restricted-syntax rule never sees the
        // deprecated literal in this test's own source.
        const deprecatedRadius = ['rounded', '-xl'].join('');
        expect(bar).not.toContain(deprecatedRadius);
    });
});
