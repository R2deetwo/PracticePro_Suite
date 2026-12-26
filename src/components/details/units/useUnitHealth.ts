/**
 * useUnitHealth.ts — the Unit Health engine (UNITS_PAGE_REDESIGN.md §3.2).
 * ─────────────────────────────────────────────────────────────────────────
 * ONE pure derivation per unit that answers the two questions the old card
 * answered with fifteen overlapping signals:
 *
 *   Occupancy  — what the unit IS   (unit.status: Occupied/Vacant/Listed/Maintenance)
 *   Health     — how it's GOING     (● OK · ◐ Watch · ● Action · — none)
 *
 * Everything it consumes is ALREADY computed per card today — getUnitDisplay,
 * the serviceChargeTimeline engine, the shared tenancy-status feed, tickets
 * and the eviction tracker. This file adds no query, no mutation, no schema
 * change: it summarizes client-side, once, centrally.
 *
 * Level rubric (Action > Watch > OK; vacant/listed = 'none'):
 *   ACTION  — lease ended with resident in place · any stream (RENT/SC/MV)
 *             overdue · eviction in flight (quit served / 7-day due) ·
 *             occupied without tier-1 records (tenant name or lease end) ·
 *             stale maintenance ticket (>24h)
 *   WATCH   — current cycle due on any stream · lease ≥75% elapsed (≥50%
 *             softer) · tier-2 records missing (phone or rent amount) ·
 *             occupied without a tenancy-ledger row · open (non-stale) ticket
 *   OK      — occupied, streams clear, records complete, no flags
 *
 * Phase 2 of the Atrium/Komplete brief (docs/audits/ATRIUM_KOMPLETE_
 * Properties_Units_Discovery_and_Implementation_Plan.md, brief §7–§8):
 * a unit is not simply Occupied/Vacant — it has FIVE separate status
 * dimensions (occupancy · tenancy · financial · records · maintenance),
 * all DERIVED here from existing records (no new state fields), plus the
 * ONE primary issue with its matching action verb that replaces the old
 * generic "ACTION" badge, and the attention work-queue builder that
 * counts affected units vs outstanding issues SEPARATELY (§8).
 */
import { Property } from '../../../types';
import { getUnitDisplay } from '../../../utils/propertyPayload';
import {
    serviceChargeTimeline,
    buildRentTimeline,
    buildTimeline,
    summarizeTimeline,
    type TimelineSummary,
} from '../../../utils/leaseTimeline';
import { getEvictionTracker, type EvictionTracker } from './evictionTracker';
import { blockGroupLabel } from '../../../utils/unitTypology';
import type { TenancyStatusEntry } from '../TenancyLifecyclePanel';

export type UnitHealthLevel = 'action' | 'watch' | 'ok' | 'none';

// ── The five status dimensions (brief §7) ───────────────────────────────────
// Occupied + expired lease is NOT vacant: physical occupancy, contractual
// tenancy state, whether a ledger row exists, the money story, record
// completeness and maintenance are separate axes. Every value is derived
// from records that already exist (brief §7: "Do not create duplicate state
// fields if equivalent information can be derived reliably").
export type OccupancyDim = 'occupied' | 'vacant' | 'listed' | 'maintenance' | 'other';
export type TenancyDim = 'active' | 'expiring' | 'expired' | 'not_recorded';
export type FinancialDim = 'up_to_date' | 'due' | 'in_arrears' | 'advance' | 'unverified';
export type RecordsDim = 'complete' | 'incomplete';
export type MaintenanceDim = 'normal' | 'attention' | 'in_progress';

export interface UnitDimensions {
    /** Physical occupancy — unit.status, never inferred from lease expiry. */
    occupancy: OccupancyDim;
    /** Ledger-backed tenancy state (the tenancies ledger is canonical). */
    tenancy: TenancyDim;
    /** Money story across the SC/RENT/MV timelines. */
    financial: FinancialDim;
    /** Tier-1/tier-2 record completeness (occupied units only). */
    records: RecordsDim;
    /** Maintenance tickets: none / open / stale-attention. */
    maintenance: MaintenanceDim;
}

// ── Attention work queue (brief §8) ───────────────────────────────────────
/** Data-supported attention categories. "Inspection overdue" is deliberately
 *  absent — inspections live in the cadence system with no per-unit feed in
 *  the Units console yet (brief §8: "only where supported by actual data"). */
export type AttentionCategory =
    | 'eviction'      // quit notice served / 7-day notice due — statutory countdown
    | 'expired'       // lease ended with the resident in place
    | 'arrears'       // CONFIRMED overdue billing cycles (never mere missing data)
    | 'tickets'       // open (incl. stale) maintenance tickets
    | 'expiring'      // lease past 75% of its term — notice window compressed
    | 'unrecorded'    // occupied without a tenancy-ledger row
    | 'incomplete';   // tier-1/tier-2 records missing

/** Severity order for the work queue — NOT count order (brief §8). Red is
 *  reserved for the first three (confirmed overdue/expired/serious); the
 *  amber tail is missing-information, never classified as a breach. */
export const ATTENTION_SEVERITY_ORDER: AttentionCategory[] = [
    'eviction', 'expired', 'arrears', 'tickets', 'expiring', 'unrecorded', 'incomplete',
];

/** The ONE most urgent issue on a unit — replaces the generic ACTION badge.
 *  `label` explains the issue, `verb` is the action that answers it, and the
 *  two MUST stay paired (brief §7: "The action button must correspond to the
 *  displayed issue"). */
export interface PrimaryIssue {
    category: AttentionCategory | 'records' | 'due';
    /** Badge-safe short label (rendered uppercase by the badge). */
    short: string;
    /** Full human issue line — "Lease expired · 65 days". */
    label: string;
    /** Matching action verb — "Review tenancy". */
    verb: string;
}

export interface StreamHealth {
    rent: TimelineSummary;
    sc: TimelineSummary;
    mv: TimelineSummary;
}

export interface UnitHealth {
    level: UnitHealthLevel;
    /** Human-readable reasons, most severe first — feeds the dot tooltip,
     *  the attention bar and the Watch/Grid views. Empty when 'none'. */
    reasons: string[];
    /** Days past lease end with the resident still in place (0 otherwise). */
    daysOverstayed: number;
    /** Term progress 0..1 (null when dates are missing). */
    termProgress: number | null;
    streams: StreamHealth;
    eviction: EvictionTracker;
    /** The five separate status dimensions (brief §7) — derived, no new state. */
    dimensions: UnitDimensions;
    /** The single most urgent issue + its action verb; null when OK/none.
     *  Action-level units ALWAYS carry one (pinned in tests). */
    primary: PrimaryIssue | null;
}

export interface UnitHealthArgs {
    unit: Property;
    /** Parent property — the service-charge resolution fallback. */
    property: Property;
    /** "Management Only (No Rent)" properties hide the RENT stream. */
    includeRent: boolean;
    tenancyStatus?: TenancyStatusEntry;
    /** Maintenance tickets linked to this unit. */
    tickets?: any[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The per-unit derivation. Pure — safe to memoize on inputs. */
export function deriveUnitHealth(args: UnitHealthArgs): UnitHealth {
    const { unit, property, includeRent, tenancyStatus, tickets = [] } = args;
    const d = getUnitDisplay(unit);
    const rental = (unit.rentalDetails || {}) as Record<string, any>;
    const uStatus = String(unit.status || 'Vacant');
    const eviction = getEvictionTracker(unit);
    const now = Date.now();

    // ── The three live billing timelines (same engine as the card strips) ──
    // Phase 3 (brief §9c, missing ≠ overdue): SC and MV are DEMAND ledgers —
    // a past-window period with no stored demand record is `unrecorded` and
    // is never counted in overdueCount/outstandingTotal, so this unit can
    // only go 'in_arrears' / enter the 'arrears' attention category on a
    // RECORDED demand that is past due. Rent stays time-derived (rule 3).
    const sc = serviceChargeTimeline({ unit, rental: unit.rentalDetails, defaultProperty: property });
    const mvEnabled = !!(unit as any).minimumVendEnabled;
    const mvAmount = Number((unit as any).minimumVendAmount || 0);
    const mvPeriods = buildTimeline({
        leaseStart: rental.leaseStart || '',
        leaseEnd: rental.leaseEnd,
        cadence: { months: 1, perPeriodAmount: mvAmount, frequency: 'Monthly', explicit: false },
        stored: rental.mvPeriods,
        requireDemandRecord: true,
    });
    const rentPeriods = includeRent
        ? buildRentTimeline({
              leaseStart: rental.leaseStart || '',
              leaseEnd: rental.leaseEnd,
              rentFrequency: rental.rentFrequency,
              rentAmount: Number(rental.rentAmount) || 0,
              payments: (unit as any).rentPaymentHistory || [],
          })
        : [];
    const streams: StreamHealth = {
        rent: summarizeTimeline(rentPeriods),
        sc: sc.summary,
        mv: summarizeTimeline(mvPeriods),
    };

    const reasons: string[] = [];
    let level: UnitHealthLevel = 'ok';

    // ── The five dimensions (brief §7) — every value DERIVED, none stored ──
    const leaseEndMs = d.leaseEnd ? new Date(d.leaseEnd).getTime() : NaN;
    const leaseExpired = !isNaN(leaseEndMs) && leaseEndMs < now;
    // CRITICAL business rule (brief §7): lease expiry NEVER flips occupancy —
    // an occupied unit with an expired lease stays occupied and is flagged on
    // the TENANCY axis instead. No auto-terminate, no auto-vacate.
    const tenancyExpired = uStatus === 'Occupied' && leaseExpired;
    const daysOverstayed = tenancyExpired ? Math.max(0, Math.floor((now - leaseEndMs) / DAY_MS)) : 0;

    const occupancy: OccupancyDim = uStatus === 'Occupied' ? 'occupied'
        : uStatus === 'Vacant' ? 'vacant'
        : uStatus === 'Listed' ? 'listed'
        : uStatus === 'Maintenance' ? 'maintenance'
        : 'other';

    // Tenancy: the ledger row is canonical; lease dates refine Active into
    // Expiring (≥75% of term) / Expired. A resolved feed with no active row
    // = not_recorded (amber — missing information, never a confirmed breach).
    const dateTenancy = (): TenancyDim =>
        leaseExpired ? 'expired'
        : d.termProgress !== null && d.termProgress >= 0.75 ? 'expiring'
        : 'active';
    const ledgerActive = !!(tenancyStatus && tenancyStatus.active);
    const tenancy: TenancyDim = ledgerActive
        ? dateTenancy()
        : tenancyStatus
            ? 'not_recorded'
            : uStatus === 'Occupied' && !isNaN(leaseEndMs)
                ? dateTenancy() // feed not loaded yet — lease dates still never lie
                : 'not_recorded';

    // Financial: "0 is a real value" — a configured stream that is clear is
    // up-to-date. An occupied unit with NO configured stream at all cannot be
    // verified from records → 'unverified' (amber), never a confirmed debt.
    const streamConfigured = rentPeriods.length > 0 || sc.periods.length > 0 || mvPeriods.length > 0;
    const anyOverdue = streams.rent.state === 'overdue' || streams.sc.state === 'overdue' || streams.mv.state === 'overdue';
    const anyDue = streams.rent.state === 'due' || streams.sc.state === 'due' || streams.mv.state === 'due';
    // Advance = money banked for a FUTURE cycle: stored advance rows (the
    // timeline appends them beyond the elapsed head) or a recorded payment
    // whose period starts after today. Money owed now still outranks it.
    const anyAdvance =
        [rentPeriods, sc.periods, mvPeriods].some(ps => ps.some(p => p.isAdvance && new Date(p.dueDate).getTime() > now)) ||
        ((unit as any).rentPaymentHistory || []).some((p: any) =>
            p?.periodStart && Number(p.amount) > 0 && new Date(p.periodStart).getTime() > now);
    const financial: FinancialDim = uStatus !== 'Occupied'
        ? 'up_to_date' // nothing is expected of a vacant unit — occupancy axis only
        : !streamConfigured ? 'unverified'
        : anyOverdue ? 'in_arrears'
        : anyDue ? 'due'
        : anyAdvance ? 'advance'
        : 'up_to_date';

    const hasTier1 = !!(d.tenantName && d.leaseEnd);
    const hasTier2 = !!((rental.tenantPhone || (unit as any).tenantPhone) && d.rentAmount > 0);
    const records: RecordsDim = uStatus !== 'Occupied' ? 'complete'
        : (!hasTier1 || !hasTier2 || (tenancyStatus ? !tenancyStatus.active : false)) ? 'incomplete'
        : 'complete';

    const openTickets = tickets.filter((t: any) => t.status === 'open' || t.status === 'in_progress');
    const staleTicket = openTickets.some((t: any) => t.isStale);
    const maintenance: MaintenanceDim = staleTicket ? 'attention' : openTickets.length > 0 ? 'in_progress' : 'normal';

    const dimensions: UnitDimensions = { occupancy, tenancy, financial, records, maintenance };

    // Vacant / Listed units carry NO health — occupancy axis only.
    if (uStatus === 'Vacant' || uStatus === 'Listed') {
        return { level: 'none', reasons: [], daysOverstayed: 0, termProgress: d.termProgress, streams, eviction, dimensions, primary: null };
    }

    const bump = (to: UnitHealthLevel, reason: string) => {
        if (to === 'action') level = 'action';
        else if (to === 'watch' && level !== 'action') level = 'watch';
        reasons.push(reason);
    };

    // ── ACTION triggers (unchanged rubric — the dimensions re-express it) ──
    if (tenancyExpired) {
        bump('action', `Lease ended ${new Date(d.leaseEnd!).toLocaleDateString('en-GB')} — ${daysOverstayed === 0 ? 'today' : `${daysOverstayed}d overstayed`}`);
    }

    for (const [key, label] of [['rent', 'Rent'], ['sc', 'Service charge'], ['mv', 'Minimum vend']] as const) {
        const s = streams[key];
        if (s.state === 'overdue' && s.overdueCount > 0) {
            bump('action', `${label} ${s.overdueCount} cycle${s.overdueCount > 1 ? 's' : ''} overdue`);
        }
    }

    const sevenDayDue = eviction.sevenDayNoticeStatus === 'due' && eviction.sevenDayNoticeDueDate != null && now >= eviction.sevenDayNoticeDueDate;
    if (eviction.quitNoticeStatus === 'served' || sevenDayDue) {
        bump('action', sevenDayDue ? '7-Day Notice due — recovery of premises' : 'Quit notice served — statutory countdown active');
    }

    if (uStatus === 'Occupied' && !hasTier1) {
        bump('action', `Missing ${!d.tenantName ? 'resident name' : 'lease end date'} — records incomplete`);
    }

    if (staleTicket) bump('action', 'Maintenance ticket pending >24h');
    else if (openTickets.length > 0) bump('watch', `${openTickets.length} open maintenance ticket${openTickets.length > 1 ? 's' : ''}`);

    // ── WATCH triggers ──
    for (const [key, label] of [['rent', 'Rent'], ['sc', 'Service charge'], ['mv', 'Minimum vend']] as const) {
        const s = streams[key];
        if (s.state === 'due') bump('watch', `${label} due this cycle`);
    }

    if (d.termProgress !== null) {
        const pct = Math.round(d.termProgress * 100);
        if (pct >= 75) bump('watch', `Tenancy ${pct}% elapsed — statutory notice window compressed`);
        else if (pct >= 50) bump('watch', `Tenancy ${pct}% elapsed — statutory notice window active`);
    }

    if (uStatus === 'Occupied' && hasTier1 && !hasTier2) {
        bump('watch', 'Missing phone or rent amount — needs info');
    }

    const informalOccupancy = uStatus === 'Occupied' || !!d.tenantName;
    if (informalOccupancy && tenancyStatus && !tenancyStatus.active) {
        bump('watch', 'Occupied without a tenancy ledger row — record the resident');
    }

    if (level === 'ok' && uStatus === 'Occupied') reasons.push('Records complete · billing clear');

    // ── The ONE primary issue (brief §7 — replaces the generic ACTION) ──
    // Priority = severity, not count: statutory first, then confirmed
    // overdue/expired, then stale work, then missing information (amber).
    const primary: PrimaryIssue | null = (() => {
        if (eviction.quitNoticeStatus === 'served' || sevenDayDue) {
            return { category: 'eviction' as const, short: 'LEGAL ACTION', label: sevenDayDue ? '7-Day Notice due — recovery of premises' : 'Quit notice served — statutory countdown active', verb: 'Review legal file' };
        }
        if (tenancyExpired) {
            return { category: 'expired' as const, short: 'LEASE EXPIRED', label: `Lease expired · ${daysOverstayed === 0 ? 'today' : `${daysOverstayed} day${daysOverstayed === 1 ? '' : 's'}`}`, verb: 'Review tenancy' };
        }
        if (financial === 'in_arrears') {
            const stream = (['rent', 'sc', 'mv'] as const).find(k => streams[k].state === 'overdue' && streams[k].overdueCount > 0)!;
            const tag = stream === 'rent' ? 'RENT' : stream === 'sc' ? 'SC' : 'MV';
            const name = stream === 'rent' ? 'Rent' : stream === 'sc' ? 'Service charge' : 'Minimum vend';
            const n = streams[stream].overdueCount;
            return { category: 'arrears' as const, short: `${tag} OVERDUE`, label: `${name} overdue · ${n} cycle${n > 1 ? 's' : ''}`, verb: 'View arrears' };
        }
        if (staleTicket) {
            return { category: 'tickets' as const, short: 'TICKET STALE', label: 'Maintenance request open · pending 24h+', verb: 'Open maintenance request' };
        }
        if (uStatus === 'Occupied' && !hasTier1) {
            return { category: 'records' as const, short: 'RECORD MISSING', label: `Unit record incomplete — missing ${!d.tenantName ? 'resident name' : 'lease end date'}`, verb: 'Complete unit record' };
        }
        if (tenancy === 'not_recorded') {
            return { category: 'unrecorded' as const, short: 'NOT RECORDED', label: 'Tenancy record missing', verb: 'Record tenancy' };
        }
        if (tenancy === 'expiring') {
            const pct = d.termProgress !== null ? Math.round(d.termProgress * 100) : null;
            return { category: 'expiring' as const, short: 'EXPIRING SOON', label: `Lease expiring${pct !== null ? ` · ${pct}% elapsed` : ''}`, verb: 'Review tenancy' };
        }
        if (openTickets.length > 0) {
            return { category: 'tickets' as const, short: 'TICKET OPEN', label: `${openTickets.length} open maintenance ticket${openTickets.length > 1 ? 's' : ''}`, verb: 'Open maintenance request' };
        }
        if (financial === 'due') {
            const stream = (['rent', 'sc', 'mv'] as const).find(k => streams[k].state === 'due')!;
            const tag = stream === 'rent' ? 'RENT' : stream === 'sc' ? 'SC' : 'MV';
            const name = stream === 'rent' ? 'Rent' : stream === 'sc' ? 'Service charge' : 'Minimum vend';
            return { category: 'due' as const, short: `${tag} DUE`, label: `${name} due this cycle`, verb: 'Record payment' };
        }
        if (uStatus === 'Occupied' && hasTier1 && !hasTier2) {
            return { category: 'records' as const, short: 'NEEDS INFO', label: 'Resident contact or rent amount missing', verb: 'Complete unit record' };
        }
        return null;
    })();

    return { level, reasons, daysOverstayed, termProgress: d.termProgress, streams, eviction, dimensions, primary };
}

// ── Attention work queue (brief §8) ──────────────────────────────────────────

/** The per-category predicate — ONE definition shared by the queue builder,
 *  the queue chips and the console filter. Derived from the same dimensions
 *  the rows render, so counts === filtered rows by construction.
 *  NOTE on 'expired': it keeps the console's established daysOverstayed > 0
 *  semantics (the EXPIRED deep-link pill shares it) so toolbar counts, chips
 *  and filtered rows always agree; a lease that ended today is already
 *  badge-red and enters the queue slice once it crosses the day boundary. */
export function matchesAttentionCategory(h: UnitHealth, cat: AttentionCategory): boolean {
    switch (cat) {
        case 'eviction':
            return h.eviction.quitNoticeStatus === 'served' ||
                (h.eviction.sevenDayNoticeStatus === 'due' && h.eviction.sevenDayNoticeDueDate != null && Date.now() >= h.eviction.sevenDayNoticeDueDate);
        case 'expired':
            return h.daysOverstayed > 0;
        case 'arrears':
            return h.streams.rent.state === 'overdue' || h.streams.sc.state === 'overdue' || h.streams.mv.state === 'overdue';
        case 'tickets':
            return h.dimensions.maintenance !== 'normal';
        case 'expiring':
            return h.dimensions.occupancy === 'occupied' && h.dimensions.tenancy === 'expiring';
        case 'unrecorded':
            return h.dimensions.occupancy === 'occupied' && h.dimensions.tenancy === 'not_recorded';
        case 'incomplete':
            return h.dimensions.records === 'incomplete';
    }
}

export interface AttentionQueue {
    /** Unique units carrying ONE OR MORE issues (brief §8 counting rule). */
    affectedUnits: number;
    /** Total issue instances across those units — a unit may appear in
     *  several categories; these are NOT mutually exclusive. */
    outstandingIssues: number;
    /** Non-empty categories in SEVERITY order (not count order). */
    categories: { key: AttentionCategory; count: number }[];
}

/** Build the work queue from the per-unit healths. Pure — testable against a
 *  hand-computed fixture (the brief's acceptance criteria). */
export function buildAttentionQueue(healths: UnitHealth[]): AttentionQueue {
    const counts = new Map<AttentionCategory, number>();
    let affectedUnits = 0;
    let outstandingIssues = 0;
    for (const h of healths) {
        const present = ATTENTION_SEVERITY_ORDER.filter(cat => matchesAttentionCategory(h, cat));
        if (present.length > 0) affectedUnits++;
        outstandingIssues += present.length;
        for (const cat of present) counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    return {
        affectedUnits,
        outstandingIssues,
        categories: ATTENTION_SEVERITY_ORDER
            .filter(key => counts.has(key))
            .map(key => ({ key, count: counts.get(key)! })),
    };
}

// ── Arrears tokens (the row's compact billing vocabulary, §3.2) ─────────────

export interface ArrearsToken {
    /** e.g. "SC 13" · "SC due" · "SC clear" */
    label: string;
    tone: 'overdue' | 'due' | 'clear';
}

/** Compact per-stream tokens: `SC 13 · MV 3` (overdue), `SC due` (amber), `clear` (green). */
export function arrearsTokens(streams: StreamHealth): ArrearsToken[] {
    const tokens: ArrearsToken[] = [];
    for (const [key, label] of [['rent', 'RENT'], ['sc', 'SC'], ['mv', 'MV']] as const) {
        const s = streams[key];
        if (s.state === 'overdue' && s.overdueCount > 0) {
            tokens.push({ label: `${label} ${s.overdueCount}`, tone: 'overdue' });
        } else if (s.state === 'due') {
            tokens.push({ label: `${label} due`, tone: 'due' });
        }
    }
    return tokens;
}

/** True when any stream carries money owed right now. */
export function hasArrears(streams: StreamHealth): boolean {
    return (streams.rent.outstandingTotal + streams.sc.outstandingTotal + streams.mv.outstandingTotal) > 0;
}

// ── Sorting (attention-first default, §3.3) ─────────────────────────────────

const LEVEL_RANK: Record<UnitHealthLevel, number> = { action: 0, watch: 1, ok: 2, none: 3 };

export function compareUnitsByAttention(
    a: { health: UnitHealth; name: string },
    b: { health: UnitHealth; name: string }
): number {
    const byLevel = LEVEL_RANK[a.health.level] - LEVEL_RANK[b.health.level];
    if (byLevel !== 0) return byLevel;
    // Most overstayed / most cycles owed first.
    const aDebt = a.health.daysOverstayed * 100 + a.health.streams.rent.overdueCount + a.health.streams.sc.overdueCount + a.health.streams.mv.overdueCount;
    const bDebt = b.health.daysOverstayed * 100 + b.health.streams.rent.overdueCount + b.health.streams.sc.overdueCount + b.health.streams.mv.overdueCount;
    if (aDebt !== bDebt) return bDebt - aDebt;
    // Natural unit-name order (numeric-aware: Unit 2 < Unit 10).
    return a.name.localeCompare(b.name, undefined, { numeric: true });
}

// ── Grouping (§3.5 — earns its place past a dozen units) ────────────────────

export type UnitGroupKey = 'none' | 'block' | 'floor' | 'type' | 'occupancy' | 'health';

export function unitGroupLabel(group: UnitGroupKey, unit: Property, health: UnitHealth): string {
    const d = getUnitDisplay(unit);
    switch (group) {
        // ATRIUM TYPOLOGY (§2.6): blocks carry their own headers, standalone
        // dwellings group under 'Standalone Houses & Bungalows' — NEVER under
        // 'Unknown Block'/'Unassigned'. Legacy records with no Block field
        // land in the honest neutral groups (see unitTypology.blockGroupLabel).
        case 'block': return blockGroupLabel(unit);
        case 'floor': return d.floor ? `Floor ${d.floor}` : 'Unassigned floor';
        case 'type': {
            const t = (unit as any).propertyType || (unit as any).unitType || 'Residential';
            return String(t);
        }
        case 'occupancy': return String(unit.status || 'Vacant');
        case 'health': return health.level === 'action' ? 'Needs action' : health.level === 'watch' ? 'Watch' : health.level === 'ok' ? 'OK' : 'No tenancy';
        default: return '';
    }
}

// ── Filter predicate (§6 — one rule for rendering AND post-create visibility)
/**
 * The EXACT predicate the console renders with, extracted so creation flows
 * can ask "would this new unit be visible right now?" without duplicating
 * the logic (the bug §6 fixes: a saved unit silently invisible because the
 * open filters exclude it).
 */
export interface FilterableUnitEntry {
    unit: Property;
    display: { name: string; tenantName?: string };
    health: UnitHealth;
}

export function unitMatchesFilters(entry: FilterableUnitEntry, activeFilters: string[], search: string): boolean {
    const s = String(entry.unit.status || 'Vacant').toLowerCase();
    if (activeFilters.length > 0) {
        const statusOk = activeFilters.every((f) => {
            if (f === 'action') return entry.health.level === 'action';
            if (f === 'watch') return entry.health.level === 'watch';
            if (f === 'expired') return entry.health.daysOverstayed > 0;
            if (ATTENTION_SEVERITY_ORDER.includes(f as AttentionCategory)) return matchesAttentionCategory(entry.health, f as AttentionCategory);
            return true; // health filters don't constrain status; status filters checked below
        });
        const hasStatusFilter = activeFilters.some((f) => ['occupied', 'vacant', 'maintenance', 'listed'].includes(f));
        const statusMatch = !hasStatusFilter || activeFilters.some((f) => f === s);
        if (!statusOk || !statusMatch) return false;
    }
    const q = search.trim().toLowerCase();
    if (q) {
        const lease = (entry.unit.rentalDetails || (entry.unit as any)) as any;
        const leaseTxt = `${lease?.leaseEnd || ''} ${lease?.leaseStart || ''} ${entry.health.daysOverstayed > 0 ? 'expired' : ''}`;
        const hay = `${entry.display.name} ${entry.display.tenantName || ''} ${(entry.unit as any).unitName || ''} ${(entry.unit as any).name || ''} ${String(entry.unit.status || '')} ${leaseTxt}`.toLowerCase();
        if (!hay.includes(q)) return false;
    }
    return true;
}

/**
 * §6 — the MINIMAL filter/search state that makes the unit visible: clear
 * only what actually excludes it (search first, then filters), so unrelated
 * filters the manager set deliberately survive the "View Unit" action.
 */
export function minimalFiltersForVisibility(
    entry: FilterableUnitEntry,
    activeFilters: string[],
    search: string
): { filters: string[]; search: string; blockedBySearch: boolean; blockedByFilters: boolean } {
    if (unitMatchesFilters(entry, activeFilters, search)) {
        return { filters: activeFilters, search, blockedBySearch: false, blockedByFilters: false };
    }
    const blockedBySearch = search.trim().length > 0 && unitMatchesFilters(entry, activeFilters, '');
    // Try search-only clearance first — the least destructive fix.
    if (blockedBySearch) return { filters: activeFilters, search: '', blockedBySearch: true, blockedByFilters: false };
    // Filters are excluding it: drop them; keep the search when it doesn't exclude.
    const blockedByFilters = true;
    const keepSearch = unitMatchesFilters(entry, [], search) ? search : '';
    return { filters: [], search: keepSearch, blockedBySearch: false, blockedByFilters };
}
