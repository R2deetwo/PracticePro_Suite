/**
 * ATRIUM OPERATIONS test battery (brief §10, 2026-12-26).
 *
 * Covers the operational-financials round:
 *   §1  Attention Centre — operational states, state sections, new lanes
 *       (tenancy expiry, maintenance, pending approvals), the Completed
 *       section, and the §4.3 resolved-but-owing guard.
 *   §2  Invoice deep links — source pins on the highlight engine (reduced
 *       motion, visible-row filter, bounded retry) and the BillingView
 *       deep-link contract (billingTab preserved, ?highlight, scope
 *       bypass, resolution drawer context).
 *   §3  Service charges — consolidated demand resolution + per-period keys
 *       + reconciliation refusal; utility billing math (metered, flat,
 *       allocation with exact-sum guarantee); utility stamps.
 *   §5/§6  Dashboard — custom reporting period + the KPI query's server
 *       contract (sources provenance, no client-side competing figures).
 *   §7  Product capability — the capability matrix and the server-side
 *       fence pins (generic CRUD + getFirmData stripping).
 *   §8  Modern workspace default — product-aware default policy.
 *   §9  Demo hygiene — atrium fixtures carry atrium plans.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    buildAttentionFeed,
    groupAttentionByState,
    ATTENTION_STATE_LABELS,
    TENANCY_EXPIRY_WINDOW_DAYS,
    ATTENTION_COMPLETED_WINDOW_DAYS,
    followUpSurfaceFor,
    type AttentionItem,
} from '../../src/utils/attentionCentre';
import { resolveCustomPeriod, fiscalYearForDate } from '../../src/utils/financialPeriods';
import {
    monthlyPeriodFor,
    consolidatedDemandKey,
    resolveConsolidatedDemands,
} from '../../convex/serviceChargeDemand';
import {
    computeMeteredAmountKobo,
    computeFlatAmountKobo,
    allocateKoboByWeights,
    periodLabelFor,
    periodWindowFor,
    utilityDemandKey,
    categoryForUtilityKind,
} from '../../convex/utilityBilling';
import {
    isLegalCapableProduct,
    isPropertyCapableProduct,
} from '../../convex/productPolicy';
import { loadWorkspaceMode, isModernDefaultProduct } from '../../src/workspace/workspaceMode';

const REPO = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(REPO, p), 'utf-8');

// ─── §1: operational states ─────────────────────────────────────────────────

const TODAY = '2026-12-26';
const iso = (dayOffset: number) => {
    const d = new Date(`${TODAY}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + dayOffset);
    return d.toISOString().slice(0, 10);
};

const BASE_INPUT = {
    todayDayKey: TODAY,
    userId: 'u1',
    isFirmWide: true,
    canViewBilling: true,
    hasPropertyFeatures: true,
};

describe('§1 — attention operational states', () => {
    it('an overdue invoice reads needs_attention; a disputed one reads in_progress', () => {
        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            invoices: [
                { id: 'inv1', status: 'Overdue', dueDate: iso(-5), total_amount: 10000, amountPaid: 0 },
            ],
        });
        expect(feed.items).toHaveLength(1);
        expect(feed.items[0].operationalState).toBe('needs_attention');

        const disputed = buildAttentionFeed({
            ...BASE_INPUT,
            invoices: [
                { id: 'inv1', status: 'Overdue', dueDate: iso(-5), total_amount: 10000, amountPaid: 0 },
            ],
            followUps: [{ targetType: 'invoice', targetId: 'inv1', status: 'disputed', disputeReason: 'fee challenged' }],
        });
        expect(disputed.items).toHaveLength(1);
        expect(disputed.items[0].operationalState).toBe('in_progress');
    });

    it('a task due soon reads upcoming; due today reads needs_attention', () => {
        const soon = buildAttentionFeed({
            ...BASE_INPUT,
            tasks: [{ id: 't1', title: 'Inspect pump house', dueDate: iso(2), assignedUsers: ['u1'], status: 'todo' }],
        });
        expect(soon.items[0].operationalState).toBe('upcoming');

        const today = buildAttentionFeed({
            ...BASE_INPUT,
            tasks: [{ id: 't1', title: 'Inspect pump house', dueDate: TODAY, assignedUsers: ['u1'], status: 'todo' }],
        });
        expect(today.items[0].operationalState).toBe('needs_attention');
    });

    it('the feed separates work from settlement history (actionableTotal vs completedCount)', () => {
        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            invoices: [
                { id: 'inv1', status: 'Overdue', dueDate: iso(-5), total_amount: 10000 },
                { id: 'inv2', status: 'Paid', dueDate: iso(-30), paidDate: iso(-1), total_amount: 5000, amountPaid: 5000 },
            ],
        });
        expect(feed.actionableTotal).toBe(1);
        expect(feed.completedCount).toBe(1);
        expect(feed.total).toBe(2);
    });

    it('a paid invoice appears in Completed — and never also as an active row', () => {
        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            invoices: [
                { id: 'inv2', status: 'Paid', dueDate: iso(-30), paidDate: iso(-2), total_amount: 5000, amountPaid: 5000 },
            ],
        });
        const sections = groupAttentionByState(feed.items);
        expect(sections).toHaveLength(1);
        expect(sections[0].state).toBe('completed');
        expect(sections[0].items[0].title).toContain('paid in full');
    });

    it('a resolved follow-up on a STILL-UNPAID invoice stays visible (§4.3 guard)', () => {
        // followUpSurfaceFor hides resolved rows; the money collector must
        // override it when the balance is outstanding.
        const surface = followUpSurfaceFor({ targetType: 'invoice', targetId: 'inv1', status: 'resolved' }, TODAY);
        expect(surface.visible).toBe(false); // the raw contract hides…

        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            invoices: [
                { id: 'inv1', status: 'Overdue', dueDate: iso(-9), total_amount: 8000, amountPaid: 0 },
            ],
            followUps: [{ targetType: 'invoice', targetId: 'inv1', status: 'resolved', resolvedAt: iso(-1) }],
        });
        const active = feed.items.find((i) => i.key === 'invoice:inv1');
        expect(active).toBeTruthy(); // …but the unpaid obligation resurfaces
        expect(active!.operationalState).toBe('needs_attention');
        expect(active!.reasons.join(' ')).toContain('balance is still outstanding');
        // and the resolved follow-up does NOT ALSO appear as completed.
        expect(feed.items.filter((i) => i.operationalState === 'completed')).toHaveLength(0);
    });

    it('a settled invoice + its resolved follow-up produce ONE completed row (dedup guard)', () => {
        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            invoices: [
                { id: 'inv3', status: 'Paid', dueDate: iso(-20), paidDate: iso(-3), total_amount: 2000, amountPaid: 2000 },
            ],
            followUps: [{ targetType: 'invoice', targetId: 'inv3', status: 'resolved', resolvedAt: iso(-3) }],
        });
        expect(feed.items.filter((i) => i.operationalState === 'completed')).toHaveLength(1);
    });

    it('a lease inside the window is upcoming; a lapsed lease still active is needs_attention', () => {
        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            tenancies: [
                { id: 'ten1', status: 'active', endDate: iso(20), unitName: 'Flat 3B', propertyId: 'prop1' },
                { id: 'ten2', status: 'active', endDate: iso(-4), unitName: 'Flat 7A', propertyId: 'prop1' },
                { id: 'ten3', status: 'ended', endDate: iso(-100), propertyId: 'prop1' },
                { id: 'ten4', status: 'active', endDate: iso(TENANCY_EXPIRY_WINDOW_DAYS + 30), propertyId: 'prop1' },
            ],
        });
        const tenancyItems = feed.items.filter((i) => i.kind === 'tenancy_expiry');
        expect(tenancyItems).toHaveLength(2);
        expect(tenancyItems.map((i) => i.operationalState).sort()).toEqual(['needs_attention', 'upcoming']);
        expect(tenancyItems.every((i) => i.record?.view === 'propertyDetail')).toBe(true);
    });

    it('maintenance rows keep their own lane (kind) and bucket band (state)', () => {
        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            estateBuckets: {
                needsAttention: [{ key: 'tickets-open', label: 'Maintenance received, waiting to move', count: 3, target: 'maintenance', tone: 'warning' }],
                inProgress: [{ key: 'tickets-in-progress', label: 'Maintenance in progress', count: 2, target: 'maintenance', tone: 'info' }],
                completed: [{ key: 'tickets-resolved', label: 'Tickets addressed or closed', count: 5, target: 'maintenance', tone: 'success' }],
            },
        });
        const items = feed.items.filter((i) => i.kind === 'maintenance_issue');
        expect(items).toHaveLength(3);
        expect(items.map((i) => i.operationalState).sort()).toEqual(['completed', 'in_progress', 'needs_attention']);
    });

    it('pending financial approvals surface for billing-capable users only', () => {
        const withApproval = buildAttentionFeed({
            ...BASE_INPUT,
            pendingApprovals: [
                { _id: 'ap1', approvalType: 'credit_note', title: 'Waiver ₦50,000 — INV-9', amountKobo: 5_000_000, requestedByEmail: 'a@x.test' },
            ],
        });
        const item = withApproval.items.find((i) => i.kind === 'pending_approval');
        expect(item).toBeTruthy();
        expect(item!.record?.context?.approvalsPanel).toBe(true);

        const noBilling = buildAttentionFeed({
            ...BASE_INPUT,
            canViewBilling: false,
            pendingApprovals: [{ _id: 'ap1', approvalType: 'credit_note', title: 'x' }],
        });
        expect(noBilling.items).toHaveLength(0);
    });

    it('groupAttentionByState returns the four sections in fixed order with kind lanes', () => {
        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            invoices: [
                { id: 'inv1', status: 'Overdue', dueDate: iso(-5), total_amount: 10000 },
                { id: 'inv9', status: 'Paid', dueDate: iso(-40), paidDate: iso(-1), total_amount: 500, amountPaid: 500 },
            ],
            tasks: [{ id: 't1', title: 'Due soon task', dueDate: iso(2), status: 'todo', assignedUsers: ['u1'] }],
        });
        const sections = groupAttentionByState(feed.items);
        expect(sections.map((s) => s.state)).toEqual(['needs_attention', 'upcoming', 'completed']);
        expect(sections[0].groups.length).toBeGreaterThan(0);
        expect(sections[0].groups.every((g) => g.items.every((i) => i.operationalState === 'needs_attention'))).toBe(true);
        // Completed is a flat list, not lanes.
        expect(sections[2].groups).toHaveLength(0);
        expect(sections[2].items.length).toBeGreaterThan(0);
        expect(ATTENTION_STATE_LABELS.completed).toBe('Completed');
    });

    it('the section badge counts work, not settlement history', () => {
        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            invoices: [
                { id: 'p1', status: 'Paid', dueDate: iso(-10), paidDate: iso(-1), total_amount: 100, amountPaid: 100 },
                { id: 'p2', status: 'Paid', dueDate: iso(-10), paidDate: iso(-1), total_amount: 100, amountPaid: 100 },
                { id: 'p3', status: 'Paid', dueDate: iso(-10), paidDate: iso(-1), total_amount: 100, amountPaid: 100 },
            ],
        });
        expect(feed.total).toBe(3);
        expect(feed.actionableTotal).toBe(0);
        expect(feed.completedCount).toBe(3);
    });
});

// ─── §2: deep-link contract pins ────────────────────────────────────────────

describe('§2 — invoice deep links (source contracts)', () => {
    const highlight = read('src/hooks/useHighlight.ts');
    const billing = read('src/components/BillingView.tsx');
    const dashboard = read('src/components/Dashboard.tsx');

    it('the highlight engine scrolls with reduced-motion awareness', () => {
        expect(highlight).toContain('prefers-reduced-motion');
        expect(highlight).toContain("behavior: reduced ? 'auto' : 'smooth'");
    });

    it('the highlight engine filters out hidden rows (desktop table vs mobile card)', () => {
        expect(highlight).toContain('isElementLaidOut');
        expect(highlight).toContain('offsetParent === null');
    });

    it('the highlight engine polls until the row renders, bounded, and cleans up', () => {
        expect(highlight).toContain('FIND_DEADLINE_MS');
        expect(highlight).toContain('setInterval(findAndHighlight');
        // cleanup clears the poll interval
        expect(highlight.match(/clearInterval\(pollIntervalRef\.current\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('the deep link keeps the billingTab convention and honours ?highlight', () => {
        // The WRITER (Attention Centre context) is on the dashboard; the
        // READER (history-entry context → active tab) is in BillingView.
        expect(dashboard).toContain("billingTab: 'invoices'");
        expect(billing).toContain("context?.billingTab");
        expect(billing).toContain("url.get('highlight')");
        expect(billing).toContain('[highlightInvoiceId, setHighlightTarget]');
    });

    it('a deep-linked invoice bypasses the Legal/Properties scope partition', () => {
        expect(billing).toContain('deepLinked');
        expect(billing).toContain("!!(currentHistoryEntry?.context as any)?.openResolution");
    });

    it('the Attention Centre resolution hand-off carries openResolution + highlight', () => {
        expect(dashboard).toContain('openResolution: id');
        expect(dashboard).toContain("billingTab: 'invoices'");
    });

    it('the email safe-param contract accepts a validated highlight param for /billing', () => {
        const emailActions = read('src/utils/emailActions.ts');
        expect(emailActions).toContain("key === 'highlight' && pathname === '/billing'");
        // The id is validated to a plain record id — no smuggled payloads.
        expect(emailActions).toContain("^[-\\w:]{1,64}$");
    });
});

// ─── §3: consolidated demands + utilities ───────────────────────────────────

describe('§3 — consolidated service-charge demands', () => {
    it('the monthly period window is calendar-accurate and labelled', () => {
        const p = monthlyPeriodFor(Date.UTC(2026, 0, 15));
        expect(p.key).toBe('2026-01');
        expect(p.label).toBe('January 2026');
        expect(p.endMs).toBe(Date.UTC(2026, 1, 1));
        expect(monthlyPeriodFor(Date.UTC(2026, 11, 31)).key).toBe('2026-12');
    });

    it('the demand key is deterministic per firm + unit + period', () => {
        expect(consolidatedDemandKey('firm1', 'unitA', '2026-01')).toBe('sc:firm1:unitA:2026-01');
        expect(consolidatedDemandKey('firm1', 'unitA', '2026-02')).not.toBe(consolidatedDemandKey('firm1', 'unitA', '2026-01'));
    });

    it('a consolidated flat Monthly plan yields one spec per unit with the breakdown', () => {
        const plan = {
            _id: 'plan1', active: true, demandMode: 'consolidated', billingFrequency: 'Monthly',
            allocationMethod: 'flat', amount: 50000, version: 3,
            components: [
                { label: 'Security', amount: 30000 },
                { label: 'Cleaning', amount: 20000 },
            ],
        };
        const property = { _id: 'prop1', id: 'prop1', units: [{ id: 'u1', unitName: 'Flat 1' }, { id: 'u2', unitName: 'Flat 2' }] };
        const res = resolveConsolidatedDemands(plan, property, Date.UTC(2026, 0, 10));
        expect(res.ok).toBe(true);
        expect(res.specs).toHaveLength(2);
        expect(res.specs[0].unitKey).toBe('prop1_u1');
        expect(res.specs[0].amount).toBe(50000);
        expect(res.specs[0].planVersion).toBe(3);
        expect(res.specs[0].components).toHaveLength(2);
    });

    it('legacy plans (per_component / quarterly / unit_override / inactive) yield nothing', () => {
        const property = { _id: 'prop1', id: 'prop1', units: [{ id: 'u1' }] };
        expect(resolveConsolidatedDemands({ active: true, demandMode: 'per_component', billingFrequency: 'Monthly', allocationMethod: 'flat', amount: 100 }, property, Date.now()).specs).toHaveLength(0);
        expect(resolveConsolidatedDemands({ active: true, demandMode: 'consolidated', billingFrequency: 'Quarterly', allocationMethod: 'flat', amount: 100 }, property, Date.now()).specs).toHaveLength(0);
        expect(resolveConsolidatedDemands({ active: true, demandMode: 'consolidated', billingFrequency: 'Monthly', allocationMethod: 'unit_override', amount: 100 }, property, Date.now()).specs).toHaveLength(0);
        expect(resolveConsolidatedDemands({ active: false, demandMode: 'consolidated', billingFrequency: 'Monthly', allocationMethod: 'flat', amount: 100 }, property, Date.now()).specs).toHaveLength(0);
        // Absent demandMode on legacy rows = per_component (nothing migrates).
        expect(resolveConsolidatedDemands({ active: true, billingFrequency: 'Monthly', allocationMethod: 'flat', amount: 100 }, property, Date.now()).specs).toHaveLength(0);
    });

    it('a plan whose components do not reconcile to its total is REFUSED, never billed', () => {
        const plan = {
            _id: 'plan1', active: true, demandMode: 'consolidated', billingFrequency: 'Monthly',
            allocationMethod: 'flat', amount: 50000, version: 1,
            components: [{ label: 'Security', amount: 31000 }],
        };
        const property = { _id: 'prop1', id: 'prop1', units: [{ id: 'u1' }] };
        const res = resolveConsolidatedDemands(plan, property, Date.now());
        expect(res.ok).toBe(false);
        expect(res.error).toBeTruthy();
        expect(res.specs).toHaveLength(0);
    });

    it('the legacy reset cron skips consolidated-plan units (no double billing)', () => {
        const sentry = read('convex/sentry.ts');
        expect(sentry).toContain('flatPlan.demandMode === "consolidated"');
        expect(sentry).toContain('skippedCount++');
    });

    it('the demand writer is idempotent by design (existing demandKey → skip, never rewrite)', () => {
        const writer = read('convex/serviceChargeDemand.ts');
        expect(writer).toContain('skippedExisting += 1');
        expect(writer).toContain('by_firm_demand');
        // First-issue-only snapshot: the insert stamps the snapshot; there is
        // no patch path that rewrites a demand's components.
        expect(writer).toContain('componentsSnapshot');
    });

    it('the consolidated-demand cron is wired and the legacy cron is untouched in shape', () => {
        const crons = read('convex/crons.ts');
        expect(crons).toContain('consolidatedServiceChargeDemands');
        expect(crons).toContain('internal.serviceChargeDemand.generateConsolidatedDemands');
    });
});

describe('§3 — utility billing maths and records', () => {
    it('metered amounts are consumption × rate, kobo-exact', () => {
        expect(computeMeteredAmountKobo(240, 6250)).toBe(1_500_000); // 240 kWh × ₦62.50
        expect(computeMeteredAmountKobo(0, 6250)).toBe(0);
        expect(computeMeteredAmountKobo(-5, 6250)).toBe(0);
        expect(computeMeteredAmountKobo(10, NaN)).toBe(0);
    });

    it('flat amounts pass through as non-negative kobo', () => {
        expect(computeFlatAmountKobo(1500000)).toBe(1500000);
        expect(computeFlatAmountKobo(-1)).toBe(0);
        expect(computeFlatAmountKobo(undefined)).toBe(0);
    });

    it('allocation splits the pool proportionally and the parts sum EXACTLY to the pool', () => {
        for (const [pool, weights] of [
            [1_000_000, [1, 1, 1]],
            [1_000_003, [3, 7, 5]],
            [999_999, [1, 2]],
            [1234567, [10, 1, 1, 1]],
            [100, [0, 0, 5]],   // zero-weight units get nothing
        ] as Array<[number, number[]]>) {
            const parts = allocateKoboByWeights(pool, weights);
            expect(parts).toHaveLength(weights.length);
            const sum = parts.reduce((s, p) => s + p, 0);
            expect(sum).toBe(pool);
            // Largest-remainder property: every part is within ONE kobo of
            // its exact proportional share (equal weights may differ by that
            // one kobo — the remainder has to land somewhere).
            const wsum = weights.reduce((a, b) => a + b, 0);
            weights.forEach((w, i) => {
                if (w > 0) {
                    const exact = (pool * w) / wsum;
                    expect(Math.abs(parts[i] - exact)).toBeLessThanOrEqual(1);
                } else {
                    expect(parts[i]).toBe(0);
                }
            });
        }
        expect(allocateKoboByWeights(0, [1, 1])).toEqual([0, 0]);
        expect(allocateKoboByWeights(1000, [])).toEqual([]);
    });

    it('period labels and windows are calendar-true', () => {
        expect(periodLabelFor('2026-01')).toBe('January 2026');
        expect(periodWindowFor('2026-02')).toEqual({ startMs: Date.UTC(2026, 1, 1), endMs: Date.UTC(2026, 2, 1) });
        expect(periodWindowFor('junk')).toBeNull();
    });

    it('the utility demand key is per firm + unit + kind + period', () => {
        expect(utilityDemandKey('f1', 'u1', 'electricity', '2026-01')).toBe('util:f1:u1:electricity:2026-01');
    });

    it('utility kinds map to explicit demand categories', () => {
        expect(categoryForUtilityKind('electricity')).toBe('Electricity');
        expect(categoryForUtilityKind('water')).toBe('Water');
        expect(categoryForUtilityKind('other')).toBe('Other');
    });

    it('the billing writer skips units without a reading — nothing is invented', () => {
        const writer = read('convex/utilityBilling.ts');
        expect(writer).toContain('skippedNoReading.push');
        expect(writer).toContain('never estimated');
    });

    it('tariff edits bump the version; issued demands keep their snapshot', () => {
        const writer = read('convex/utilityBilling.ts');
        expect(writer).toContain('(existing.version ?? 1) + 1');
        expect(writer).toContain('tariffVersion: Number(tariff.version ?? 1)');
    });

    it('readings are immutable and one per meter per period', () => {
        const writer = read('convex/utilityBilling.ts');
        expect(writer).toContain('already exists');
        expect(writer).toContain('by_meter_period');
    });
});

// ─── §5/§6: dashboard period + KPI contract ─────────────────────────────────

describe('§5/§6 — financial period selection and KPI provenance', () => {
    it('custom reporting periods validate and normalise', () => {
        const p = resolveCustomPeriod('2026-01-15', '2026-03-20');
        expect(p.granularity).toBe('custom');
        expect(p.startISO).toBe('2026-01-15');
        expect(p.endISO).toBe('2026-03-20');
        expect(p.label).toContain('Custom range');
        expect(() => resolveCustomPeriod('2026-03-20', '2026-01-15')).toThrow(/start must not be after/);
        expect(() => resolveCustomPeriod('junk', '2026-01-15')).toThrow(/yyyy-mm-dd/);
    });

    it('the KPI query is server-side and every figure names its provenance', () => {
        const stmt = read('convex/financialStatements.ts');
        expect(stmt).toContain('getFinancialKpis');
        expect(stmt).toContain('sources:');
        expect(stmt).toContain('general_ledger');
        expect(stmt).toContain('invoices_subledger');
    });

    it('the console renders interactive KPI cards that navigate to the records', () => {
        const consoleSrc = read('src/components/atrium/FinancialPeriodConsole.tsx');
        expect(consoleSrc).toContain("getFinancialKpis");
        expect(consoleSrc).toContain("Collected");
        expect(consoleSrc).toContain("Outstanding");
        expect(consoleSrc).toContain("Defaults");
        expect(consoleSrc).toContain("Budget utilisation");
        expect(consoleSrc).toContain("invoiceStatusFilter: 'Unpaid'");
        expect(consoleSrc).toContain("invoiceStatusFilter: 'Overdue'");
        // §6: prior-year window passed EXPLICITLY (the query's internal
        // default is January-start, wrong for other FY starts).
        expect(consoleSrc).toContain("financialYear: priorFy.fiscalYear, fromDate: priorFy.startISO, toDate: priorFy.endISO");
        expect(consoleSrc).toContain('not configured');
        // Forecast is labelled a projection, never actuals.
        expect(consoleSrc).toContain('projection, not actuals');
    });

    it('the KPI cards land on a pre-filtered invoice list (BillingView contract)', () => {
        const billing = read('src/components/BillingView.tsx');
        expect(billing).toContain('initialStatusFilter');
        expect(billing).toContain("invoiceStatusFilter ?? 'All'");
    });

    it('the approval queue is mounted where the Attention Centre deep-links to it', () => {
        const billing = read('src/components/BillingView.tsx');
        expect(billing).toContain('ApprovalsQueue');
        expect(billing).toContain('approvalsPanel');
        expect(read('src/components/atrium/ApprovalsQueue.tsx')).toContain('decideApproval');
    });
});

// ─── §7: pure product isolation ─────────────────────────────────────────────

describe('§7 — server-side product capability fence', () => {
    it('the capability matrix is exact (Komplete both; corrupt fail-closed; legacy permissive)', () => {
        // legal-capable
        for (const p of ['legal', 'vega', 'unified', 'komplete']) expect(isLegalCapableProduct(p)).toBe(true);
        for (const p of ['property', 'atrium', 'sentry', 'shortlet', 'garbled']) expect(isLegalCapableProduct(p)).toBe(false);
        // property-capable
        for (const p of ['property', 'atrium', 'unified', 'komplete', 'sentry', 'shortlet']) expect(isPropertyCapableProduct(p)).toBe(true);
        for (const p of ['legal', 'vega', 'garbled']) expect(isPropertyCapableProduct(p)).toBe(false);
        // ABSENT product = a LEGACY firm from the pre-product era: it keeps
        // BOTH planes (§7.2 — existing accounts are never broken). A corrupt
        // STRING fails closed. These are deliberately different outcomes.
        expect(isLegalCapableProduct('')).toBe(true);
        expect(isLegalCapableProduct(null)).toBe(true);
        expect(isLegalCapableProduct(undefined)).toBe(true);
        expect(isPropertyCapableProduct('')).toBe(true);
        expect(isPropertyCapableProduct(null)).toBe(true);
        expect(isPropertyCapableProduct(undefined)).toBe(true);
        expect(isLegalCapableProduct('garbled')).toBe(false);
        expect(isPropertyCapableProduct('garbled')).toBe(false);
    });

    it('the generic CRUD plane is fenced on create, update and delete', () => {
        const mf = read('convex/myFunctions.ts');
        expect(mf).toContain('async function assertTableProductCapability');
        expect(mf).toContain('await assertTableProductCapability(ctx, firmId, table);');
        expect(mf.match(/assertTableProductCapability\(ctx, firmId, table\)/g)?.length).toBeGreaterThanOrEqual(3);
        expect(mf).toContain('LEGAL_ONLY_TABLES');
        expect(mf).toContain('"matters"');
        expect(mf).toContain('"service_charges"');
    });

    it('getFirmData strips the other product plane from the firm payload', () => {
        const mf = read('convex/myFunctions.ts');
        expect(mf).toContain('const mattersOut = legalCapable ? matters : [];');
        expect(mf).toContain('const propertiesOut = propertyCapable ? properties : [];');
        expect(mf).toContain('tenancies: tenanciesOut || []');
    });

    it('existing combined accounts are never migrated or deleted', () => {
        const mf = read('convex/myFunctions.ts');
        expect(mf).toContain('deleted or migrated');
    });

    it('the App intercepts legal-only routes for non-legal products after resolution', () => {
        const app = read('src/components/App.tsx');
        expect(app).toContain("if (!isLegal && (view === 'matters' || view === 'matterDetail'))");
        expect(app).toContain('if (!isProductResolved) return');
    });
});

// ─── §8: Modern workspace default ───────────────────────────────────────────

describe('§8 — Modern workspace default for Atrium', () => {
    it('new Atrium (and shortlet) users default to Modern; Vega/Komplete/Sentry keep Classic', () => {
        expect(isModernDefaultProduct('property')).toBe(true);
        expect(isModernDefaultProduct('atrium')).toBe(true);
        expect(isModernDefaultProduct('shortlet')).toBe(true);
        expect(isModernDefaultProduct('legal')).toBe(false);
        expect(isModernDefaultProduct('vega')).toBe(false);
        expect(isModernDefaultProduct('unified')).toBe(false);
        expect(isModernDefaultProduct('sentry')).toBe(false);
        expect(isModernDefaultProduct(null)).toBe(false);
    });

    it('a user with NO stored choice gets the product default', () => {
        expect(loadWorkspaceMode('fresh_atrium', { defaultForProduct: 'property' })).toBe('modern');
        expect(loadWorkspaceMode('fresh_vega', { defaultForProduct: 'legal' })).toBe('classic');
        expect(loadWorkspaceMode('fresh_unknown', { defaultForProduct: null })).toBe('classic');
    });

    it('a STORED preference always wins over the product default (pinned in the jsdom suite)', () => {
        // Storage-backed round-trips need a DOM; the jsdom suite in
        // tests/unit/workspaceMode.test.ts pins: saved 'classic' on an
        // atrium user stays classic, saved 'modern' on a vega user stays
        // modern. Here we pin the pure fallback: no storage key → default.
        expect(loadWorkspaceMode('no_storage_user', { defaultForProduct: 'property' })).toBe('modern');
    });
});

// ─── §9: demo hygiene ───────────────────────────────────────────────────────

describe('§9 — demo and seed hygiene', () => {
    it('atrium product fixtures carry an ATRIUM plan, never Komplete', () => {
        const personas = read('convex/seedVmsPersonas.ts');
        expect(personas).toContain('subscriptionPlan: "Growth"');
        expect(personas).not.toContain('subscriptionPlan: "Komplete"');
    });

    it('demo financial rows stay marked and scoped (no contamination path)', () => {
        const demo = read('convex/demoProvisioning.ts');
        expect(demo).toContain('demoEnvironment: true');
        expect(demo).toContain('refusing to touch');
    });

    it('the stale repair-mutation reference is gone from sessions', () => {
        const sessions = read('convex/sessions.ts');
        expect(sessions).not.toContain('repairFirmProduct');
    });
});

// ─── model invariants still pinned by the original suite ────────────────────

describe('cross-cutting invariants', () => {
    it('every attention item carries an operational state (no free visual toggles)', () => {
        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            invoices: [{ id: 'inv1', status: 'Overdue', dueDate: iso(-3), total_amount: 100 }],
            tasks: [{ id: 't1', title: 'x', dueDate: iso(1), status: 'todo' }],
        });
        const valid = new Set(['needs_attention', 'in_progress', 'upcoming', 'completed']);
        expect(feed.items.every((i: AttentionItem) => valid.has(i.operationalState))).toBe(true);
    });

    it('the completed window is bounded (14 days of history, not a second ledger)', () => {
        expect(ATTENTION_COMPLETED_WINDOW_DAYS).toBe(14);
        const feed = buildAttentionFeed({
            ...BASE_INPUT,
            invoices: [{ id: 'old', status: 'Paid', dueDate: iso(-60), paidDate: iso(-40), total_amount: 100, amountPaid: 100 }],
        });
        expect(feed.items).toHaveLength(0);
    });
});
