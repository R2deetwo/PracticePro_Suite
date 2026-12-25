/**
 * estateOpsCommandCentre — Command Centre Phase 2 pins (estate-ops audit
 * §7/§10, 2026-12-17).
 *
 * Two layers, per the repo's suite conventions:
 *   1. PURE logic — the overview model's bucket derivation and the cadence
 *      counting (which must reuse the workspace's OWN row-state machine, so
 *      the overview and the workspace can never disagree about a period).
 *   2. WIRING pins — the shell mounts at the 'operations' route, the
 *      orphaned MaintenanceQueue is revived as a pane with an importer, the
 *      estate dedup exists exactly ONCE, the overview query reads tables
 *      directly (never the mutation-based VMS reports), and the additive
 *      schema items land as prescribed.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  cycleItems,
  itemVisible,
  lensCounts,
  periodWindow,
  cadenceRowState,
  type CadenceDispatch,
  type CadenceProgressEntry,
} from '../../src/utils/operationsCadence';
import {
  deriveBuckets,
  derivePriorityActions,
  estateCadenceCounts,
  type OverviewQueryResult,
} from '../../src/components/atrium/estateOps/overviewModel';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

// A Wednesday, 2026-12-16 10:00 local — the week runs Mon 14 → Sun 20 Dec,
// the same pinned clock estateCadenceWorkflows.test.ts uses.
const NOW = new Date(2026, 11, 16, 10, 0, 0).getTime();
const TODAY = '2026-12-16';

const TICK = (cycle: string, itemKey: string, doneAt = NOW): CadenceProgressEntry =>
  ({ key: `${cycle}::${itemKey}`, cycle, itemKey, doneAt, doneBy: 'u1' } as CadenceProgressEntry);

const DISPATCH = (cycle: string, itemKey: string, periodStart: number, taskStatus: string): CadenceDispatch =>
  ({ key: `${cycle}::${itemKey}`, cycle, itemKey, periodStart, source: 'builtin', templateId: null, taskId: 't1', taskStatus, taskTitle: 'T' } as CadenceDispatch);

// ── 1. The Security lens (Phase 2 §7.4) ─────────────────────────────────

describe('Phase 2 §7.4 — the cso lens lands without disturbing the others', () => {
  it('the Security lens shows cso + shared duties and nothing else', () => {
    // Weekly carries fm,fm,fm,cso; quarterly carries a shared item — use
    // the real built-ins rather than inventing rows.
    const fmItem = cycleItems('weekly', 'all').find(i => i.domain === 'fm')!;
    const csoItem = cycleItems('weekly', 'all').find(i => i.domain === 'cso')!;
    const sharedItem = cycleItems('quarterly', 'all').find(i => i.domain === 'shared')!;
    expect(csoItem).toBeTruthy();
    expect(sharedItem).toBeTruthy();
    expect(itemVisible(fmItem, 'cso')).toBe(false);
    expect(itemVisible(csoItem, 'cso')).toBe(true);
    expect(itemVisible(sharedItem, 'cso')).toBe(true);
    // The PM/FM lenses are unchanged: they still see their own + shared + cso.
    expect(itemVisible(fmItem, 'fm')).toBe(true);
    expect(itemVisible(csoItem, 'fm')).toBe(true);
    expect(itemVisible(csoItem, 'pm')).toBe(true);
    expect(itemVisible(sharedItem, 'pm')).toBe(true);
  });

  it('lensCounts now reports the cso bucket and keeps all/pm/fm/shared stable', () => {
    const counts = lensCounts('all');
    expect(counts.cso).toBeGreaterThan(0);
    expect(counts.all).toBeGreaterThanOrEqual(counts.pm);
    expect(counts.all).toBeGreaterThanOrEqual(counts.fm);
    expect(counts.all).toBeGreaterThanOrEqual(counts.cso);
    expect(counts.all).toBeGreaterThanOrEqual(counts.shared);
  });
});

// ── 2. The overview model (pure) ────────────────────────────────────────

describe('estateCadenceCounts — the workspace\'s own row-state machine, summed per cycle', () => {
  const weekly = periodWindow('weekly', NOW);
  const weeklyItems = cycleItems('weekly', 'all');
  const firstKey = weeklyItems[0].title;

  it('counts done via a manual tick, active via a live dispatch, and the rest due', () => {
    const cadence = {
      templates: [],
      dispatches: [DISPATCH('weekly', weeklyItems[1].title, weekly.start, 'in_progress')],
      ticks: [TICK('weekly', firstKey)],
    };
    const counts = estateCadenceCounts(cadence, TODAY, NOW);
    expect(counts.done).toBe(1);
    expect(counts.active).toBe(1);
    // every OTHER item across ALL FOUR cycles (16 built-ins - 2) is due
    expect(counts.due).toBe(14);
    // A current period's due date is its END (weekly: Sun 20 Dec > TODAY) —
    // with aligned clocks cadence-overdue is structurally zero (the field
    // exists as the clock-skew guard, see the model header).
    expect(counts.overdue).toBe(0);
    expect(counts.dueToday).toBe(0);
  });

  it('a completed dispatch satisfies the period and never counts active or due', () => {
    const cadence = {
      templates: [],
      dispatches: [DISPATCH('weekly', firstKey, weekly.start, 'done')],
      ticks: [],
    };
    const counts = estateCadenceCounts(cadence, TODAY, NOW);
    expect(counts.done).toBe(1);
    expect(counts.active).toBe(0);
    expect(counts.due).toBe(15);
  });

  it('a current period\'s due date is always its END — cadence reads due, never structurally overdue', () => {
    // The period model: a tick clears when the period rolls over, and the
    // due date IS the period end (weekly: Sunday). While a tick is valid,
    // today can never be past the due date — so "overdue" is reserved for
    // clock skew (a device whose local date is wrong), which these counts
    // surface honestly instead of silently bucketing as upcoming.
    const lastWeekStart = weekly.start - 7 * 24 * 60 * 60 * 1000;
    const lastWeekDue = periodWindow('weekly', lastWeekStart).dueDate; // 2026-12-13
    expect(lastWeekDue < TODAY).toBe(true);
    const cadence = {
      templates: [],
      dispatches: [DISPATCH('weekly', firstKey, lastWeekStart, 'todo')],
      ticks: [],
    };
    // The last-week dispatch is OUTSIDE the current period window, so the
    // row reads plain due (16 built-ins, nothing satisfied):
    const counts = estateCadenceCounts(cadence, TODAY, NOW);
    expect(counts.due).toBe(16);
    expect(counts.overdue).toBe(0);
    expect(counts.dueToday).toBe(0);
    // But a skewed client date (today AFTER the period end) surfaces the
    // guard: the same due items read overdue, not silently upcoming.
    const skewed = estateCadenceCounts(cadence, '2026-12-31', NOW);
    expect(skewed.due).toBe(16);
    expect(skewed.overdue).toBeGreaterThan(0);
  });
});

describe('deriveBuckets — five honest buckets from the aggregation shape', () => {
  const baseOverview: OverviewQueryResult = {
    vmsEntitled: true,
    estateCommunityEntitled: true,
    firm: {
      tickets: { open: 3, in_progress: 2, resolved: 5, closed: 1, cancelled: 0, stale: 1 },
      pendingBookings: 2,
      todaysBookings: 4,
      upcomingBookings: 6,
      urgentNotices: 1,
      unreadThreads: 3,
      visitorsOnSite: 7,
      expectedVisitorsToday: 2,
    },
    estates: [
      {
        propertyId: 'e1',
        label: 'Estate One',
        tickets: { open: 0, in_progress: 0, resolved: 0, closed: 0, cancelled: 0, stale: 0 },
        cadence: { templates: [], dispatches: [], ticks: [TICK('weekly', cycleItems('weekly', 'all')[0].title)] },
        visitorsOnSite: 0,
        expectedVisitorsToday: 0,
        urgentNotices: 0,
        unreadThreads: 0,
      },
    ],
  };

  it('routes counters to the right buckets and hides zero rows', () => {
    const buckets = deriveBuckets(baseOverview, TODAY, null, NOW);
    const keys = (b: any) => b.map((i: any) => i.key);
    expect(keys(buckets.needsAttention)).toContain('tickets-open');
    expect(keys(buckets.needsAttention)).toContain('bookings-pending');
    expect(keys(buckets.needsAttention)).toContain('threads-unread');
    expect(keys(buckets.inProgress)).toContain('tickets-in-progress');
    expect(keys(buckets.inProgress)).toContain('visitors-onsite');
    expect(keys(buckets.overdue)).toContain('tickets-stale');
    expect(keys(buckets.upcoming)).toContain('bookings-today');
    expect(keys(buckets.upcoming)).toContain('visitors-expected');
    expect(keys(buckets.completed)).toContain('cadence-done');
    // no cancelled-count row anywhere — zero rows are hidden
    const allKeys = [...buckets.needsAttention, ...buckets.inProgress, ...buckets.overdue, ...buckets.upcoming, ...buckets.completed].map(i => i.key);
    expect(allKeys).not.toContain('tickets-cancelled');
  });

  it('zeroes visitor and amenity counters when the firm is not entitled', () => {
    const unentitled: OverviewQueryResult = {
      ...baseOverview,
      vmsEntitled: false,
      estateCommunityEntitled: false,
    };
    const buckets = deriveBuckets(unentitled, TODAY, null, NOW);
    expect(buckets.needsAttention.find(i => i.key === 'bookings-pending')).toBeUndefined();
    expect(buckets.inProgress.find(i => i.key === 'visitors-onsite')).toBeUndefined();
    expect(buckets.upcoming.find(i => i.key === 'bookings-today')).toBeUndefined();
    expect(buckets.upcoming.find(i => i.key === 'visitors-expected')).toBeUndefined();
  });

  it('estate scoping reads the estate\'s own ticket/thread/notice slice', () => {
    const scoped: OverviewQueryResult = {
      ...baseOverview,
      estates: [
        {
          propertyId: 'e1',
          label: 'Estate One',
          tickets: { open: 1, in_progress: 0, resolved: 0, closed: 0, cancelled: 0, stale: 0 },
          cadence: { templates: [], dispatches: [], ticks: [] },
          visitorsOnSite: 2,
          expectedVisitorsToday: 1,
          urgentNotices: 0,
          unreadThreads: 4,
        },
      ],
    } as any;
    const buckets = deriveBuckets(scoped, TODAY, 'e1', NOW);
    const open = buckets.needsAttention.find(i => i.key === 'tickets-open');
    const unread = buckets.needsAttention.find(i => i.key === 'threads-unread');
    expect(open?.count).toBe(1);
    expect(unread?.count).toBe(4);
    // firm-level pending bookings still apply (they are firm-scoped today)
    expect(buckets.needsAttention.find(i => i.key === 'bookings-pending')?.count).toBe(2);
  });

  it('priority actions order danger first, chase overdue next, cap at 8', () => {
    const buckets = deriveBuckets(baseOverview, TODAY, null, NOW);
    const actions = derivePriorityActions(buckets);
    expect(actions.length).toBeGreaterThan(0);
    expect(actions.length).toBeLessThanOrEqual(8);
    expect(actions[0].tone).toBe('danger');
    // every action carries a count and a routing target
    for (const a of actions) {
      expect(a.count).toBeGreaterThan(0);
      expect(a.target.length).toBeGreaterThan(0);
    }
  });
});

// ── 3. Wiring pins (repo convention: source contracts) ──────────────────

describe('Command Centre Phase 2 wiring', () => {
  it('the operations route mounts the Command Centre shell behind the property FeatureGuard', () => {
    const app = read('src/components/App.tsx');
    expect(app).toContain("case 'operations':");
    expect(app).toContain('<OperationalCommandCentre />');
    expect(app).toContain('lazyWithReload(() => import(\'./atrium/estateOps/OperationalCommandCentre\'))');
    // The guard is unchanged — standalone Vega still cannot mount this.
    const routeSlice = app.slice(app.indexOf("case 'operations':"), app.indexOf("case 'operations':") + 700);
    expect(routeSlice).toContain('requiredProduct="property"');
  });

  it('the orphaned MaintenanceQueue is REVIVED — it now has an importer', () => {
    const centre = read('src/components/atrium/estateOps/OperationalCommandCentre.tsx');
    expect(centre).toContain("import { MaintenanceQueue } from '../MaintenanceQueue'");
    expect(centre).toMatch(/<MaintenanceQueue\s/);
    const queue = read('src/components/atrium/MaintenanceQueue.tsx');
    expect(queue).toContain('estateFilter?: { id: string; legacyId?: string | null; label?: string } | null;');
  });

  it('the cadence workspace lives on as the Inspections pane, controlled by the shell, preserved', () => {
    const centre = read('src/components/atrium/estateOps/OperationalCommandCentre.tsx');
    expect(centre).toContain('import OperationsCadenceView from');
    expect(centre).toMatch(/<OperationsCadenceView\s+controlledEstateId=\{estateId \|\| activeEstateId \|\| undefined\}\s+hidePicker=\{true\}/);
    const view = read('src/components/atrium/OperationsCadenceView.tsx');
    expect(view).toContain('controlledEstateId?: string;');
    // The must-preserve set: ticks, templates, dispatch, contacts, model toggle
    expect(view).toContain('setCadenceItemDone');
    expect(view).toContain('saveEstateCadenceTemplate');
    expect(view).toContain('cadenceDispatch');
    expect(view).toContain('getEstateOperationalContacts');
    expect(view).toContain('saveEstateOperatingModel');
  });

  it('the estate dedup exists exactly ONCE — both old duplicates now import the shared hook', () => {
    const hook = read('src/components/atrium/estateOps/useEstates.ts');
    expect(hook).toContain('export function distinctEstates(');
    const view = read('src/components/atrium/OperationsCadenceView.tsx');
    expect(view).toContain("import { useEstates } from './estateOps/useEstates'");
    const analytics = read('src/components/reports/EstateOperationsAnalytics.tsx');
    expect(analytics).toContain("import { distinctEstates } from '../atrium/estateOps/useEstates'");
    // No local copy of the address-keyed grouping remains in either consumer.
    expect(view).not.toContain('const byKey = new Map<string, any>();');
    expect(analytics).not.toContain('function distinctEstates(');
  });

  it('the overview aggregation reads TABLES directly — never the mutation-based VMS reports', () => {
    const backend = read('convex/estateOperations.ts');
    expect(backend).toContain('export const getEstateOpsOverview = query({');
    // Direct token/notice/booking/conversation reads
    expect(backend).toContain('"visitor_tokens"');
    expect(backend).toContain('"portal_notices"');
    expect(backend).toContain('"estate_amenity_bookings"');
    expect(backend).toContain('"portal_conversations"');
    // The audit's §8.3 trap: no report-mutation CALLS anywhere in the module
    // (call-shaped pins — the doc comments may cite the mutations to explain
    // why they are NOT called).
    expect(backend).not.toContain('getSentryOnSite(');
    expect(backend).not.toContain('getSentryHistorical(');
    expect(backend).not.toContain('getGatehouseLogs(');
    expect(backend).not.toContain('reportAudit(');
    // Single-clock discipline: the server never COMPUTES period starts —
    // the client passes periodStarts/today on every call (the only
    // mentions of operationsCadence are explanatory comments).
    expect(backend).toContain('periodStarts: v.object({');
    expect(backend).not.toContain('currentPeriodStarts');
    // Client-supplied estate ids are re-asserted, never trusted.
    expect(backend).toContain('assertEstateInFirm(ctx, propertyId, firmId)');
  });

  it('the soft entitlement gates reuse the source modules\' own checks', () => {
    const vms = read('convex/visitorManagement.ts');
    expect(vms).toContain('export async function firmHasVmsEntitlementSoft');
    expect(vms).toContain('assertVmsEntitlementCore(ctx, firmId, false)');
    const ec = read('convex/estateCommunity.ts');
    expect(ec).toContain('export async function hasEstateCommunityAccess');
  });

  it('the additive schema items land exactly as the audit prescribes (§7.4/§8.2)', () => {
    const schema = read('convex/schema.ts');
    expect(schema).toContain('slaDueAt: v.optional(v.number())');
    expect(schema).toContain('.index("by_property_status", ["propertyId", "status"])');
    expect(schema).toContain('.index("by_firm_date", ["firmId", "bookingDate"])');
    // estate_amenities gained the optional estate binding
    const amenities = schema.slice(schema.indexOf('estate_amenities: defineTable'), schema.indexOf('estate_amenity_bookings: defineTable'));
    expect(amenities).toContain('propertyId: v.optional(v.string())');
  });

  it('setOperationalRole accepts the four role defaults and nothing else', () => {
    const backend = read('convex/estateOperations.ts');
    expect(backend).toContain('["pm", "fm", "cso", "estate_admin"]');
  });

  it('amenity estate bindings are enforced server-side, never trusted from the client wire', () => {
    const ec = read('convex/estateCommunity.ts');
    expect(ec).toContain('Not authorized: that estate belongs to another firm.');
    // Bookings carry the AMENITY's binding, not a caller-supplied value.
    expect(ec).toContain('propertyId: (amenity as any).propertyId ?? undefined');
  });

  it('the Security pane embeds the existing VMS panels rather than rebuilding them', () => {
    const centre = read('src/components/atrium/estateOps/OperationalCommandCentre.tsx');
    expect(centre).toContain("import { SentryReportsPanel } from '../../settings/SentryReportsPanel'");
    expect(centre).toContain("import { StaffPassesPanel } from '../../settings/StaffPassesPanel'");
    expect(existsSync(join(ROOT, 'src/components/settings/SentryReportsPanel.tsx'))).toBe(true);
    expect(existsSync(join(ROOT, 'src/components/settings/StaffPassesPanel.tsx'))).toBe(true);
  });

  it('the Communications pane is read-only — it composes nothing (no third surface)', () => {
    const pane = read('src/components/atrium/estateOps/CommunicationsPane.tsx');
    expect(pane).not.toContain('useMutation');
    expect(pane).toContain('api.portals.getAllNotices');
    expect(pane).toContain("navigateTo('messaging')");
  });
});
