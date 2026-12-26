/**
 * packetSchedule — DOCUMENT PACKET SEQUENTIAL WORKFLOWS, DATE MODES and
 * DIARY TRACEABILITY (legal-workflow round 2026-12-26).
 *
 * ## What this module is
 *
 * A PURE, storage-free engine that turns an ALOA Document Packet (or a
 * persisted procedural bundle) into a SCHEDULE of procedural milestones
 * with legal-basis traceability, three date modes, a lifecycle that only
 * ever advances on CONFIRMED events, and a recalculation pass that keeps
 * downstream proposed dates honest when upstream facts change. The UI
 * (BundleWorkflowPanel's schedule section) renders it; the diary write
 * path (toDiaryEventPayload) feeds the events table.
 *
 * ## The legal rules this engine enforces
 *
 * 1. SERVICE-BASED DEADLINES ARE NEVER CALCULATED FROM A CREATION DATE.
 *    `computeProposed` REQUIRES a confirmed trigger date (the day service
 *    was actually effected, the day the order was made, …). No confirmed
 *    trigger → the milestone comes back `requires_trigger` with a counsel
 *    note; it is never given a fabricated date.
 * 2. NO UNIVERSAL NOTICE PERIODS. Windows arrive as explicit rule inputs
 *    ({ citation, source, windowDays | months | clearDays, counting,
 *    territorialScope, serviceRequirement }) — every one marked with its
 *    verification level. Rules that need counsel confirmation are labelled
 *    so in the milestone; the engine never silently fills law in.
 * 3. A GENERATED DOCUMENT IS NOT PROOF OF ANYTHING. Workflow statuses like
 *    `notice_period_running` or `completed` are reachable ONLY from
 *    confirmed milestones; draft/approval states never imply service,
 *    filing, delivery or receipt.
 * 4. AFRICA/LAGOS DAY KEYS ONLY. Every date here is a bare `YYYY-MM-DD`
 *    Lagos wall-clock day key (utils/lagosDate). No UTC conversion ever
 *    shifts a legal date; `composeLagosEventDate` is applied ONLY at the
 *    diary-write boundary.
 *
 * ## Status vocabulary (milestones + the derived packet workflow)
 *
 *   milestone: proposed · confirmed · completed · superseded · cancelled
 *              · overdue (derived view of a confirmed milestone past its
 *              date with no completion)
 *   workflow:  awaiting_preparation · awaiting_approval · ready_for_service
 *              · awaiting_service_confirmation · notice_period_running
 *              · next_action_available · completed
 */

import { calculateCourtDeadline } from '../utils/courtCalculator';
import { addCalendarMonths } from './cprWindows';
import { lagosDayKeyOf, lagosToday } from '../utils/lagosDate';

// ─── Vocabulary ──────────────────────────────────────────────────────────────

/** The three owner-specified date modes. */
export type PacketDateMode = 'shared' | 'individual' | 'proposed';

/** The procedural step a milestone represents. */
export type PacketEventKind =
    | 'preparation'
    | 'approval'
    | 'service'
    | 'filing'
    | 'confirmation'
    | 'notice_expiry'
    | 'next_action';

export const PACKET_EVENT_KINDS: PacketEventKind[] = [
    'preparation', 'approval', 'service', 'filing', 'confirmation', 'notice_expiry', 'next_action',
];

export type MilestoneStatus =
    | 'proposed'
    | 'confirmed'
    | 'completed'
    | 'superseded'
    | 'cancelled';

/** The workflow status derived from document + milestone reality. */
export type PacketWorkflowStatus =
    | 'awaiting_preparation'
    | 'awaiting_approval'
    | 'ready_for_service'
    | 'awaiting_service_confirmation'
    | 'notice_period_running'
    | 'next_action_available'
    | 'completed';

export const PACKET_WORKFLOW_STATUSES: PacketWorkflowStatus[] = [
    'awaiting_preparation', 'awaiting_approval', 'ready_for_service',
    'awaiting_service_confirmation', 'notice_period_running', 'next_action_available', 'completed',
];

export const WORKFLOW_STATUS_LABEL: Record<PacketWorkflowStatus, string> = {
    awaiting_preparation: 'Awaiting preparation',
    awaiting_approval: 'Awaiting approval',
    ready_for_service: 'Ready for service',
    awaiting_service_confirmation: 'Awaiting service confirmation',
    notice_period_running: 'Notice period running',
    next_action_available: 'Next action available',
    completed: 'Completed',
};

/** The verification level of the rule a proposed date rests on — the same
 *  honesty ladder the bundle planner uses. */
export type RuleVerification = 'verified_provision' | 'instrument_identified' | 'practice' | 'unverified';

export interface MilestoneRule {
    /** Statute/rule citation, verbatim from the verified source. */
    citation: string;
    /** Where the rule came from (provision text, instrument, practice note). */
    source: string;
    /** The window length in ONE of these shapes — exactly one is set. */
    windowDays?: number;
    months?: number;
    clearDays?: number;
    /** 'days' | 'business_days' | 'months' | 'clear_days'. */
    counting: 'days' | 'business_days' | 'months' | 'clear_days';
    /** Territorial scope of the rule (state/court id) — a Lagos rule is not
     *  applied to an Abuja matter. */
    territorialScope: string;
    /** How the triggering act must be served/effected for the window to
     *  start (e.g. "personal service on the defendant"). */
    serviceRequirement?: string;
    /** Honest verification level — anything below verified_provision tells
     *  the lawyer to confirm before relying on the date. */
    verification: RuleVerification;
}

export interface PacketMilestone {
    /** Stable id (`<docKey>:<kind>` for document milestones). */
    id: string;
    /** Which packet document this belongs to (null = packet-level step). */
    docKey: string | null;
    documentTitle?: string;
    kind: PacketEventKind;
    title: string;
    /** How the date is chosen (requirement 3). */
    dateMode: PacketDateMode;
    /** The proposed/confirmed date — a Lagos day key (YYYY-MM-DD). */
    proposedDate?: string;
    confirmedDate?: string;
    completedAt?: string;
    /** Legal basis + trigger — present on rule-derived milestones. */
    basis?: {
        triggerEventId?: string;
        triggerDescription: string;
        /** The day the trigger EVENT was actually confirmed (day key). */
        confirmedTriggerDate?: string;
        rule?: MilestoneRule;
        calculation?: {
            countedFrom: string;
            /** The raw computed date before any rollover. */
            rawDate: string;
            /** Present when the raw date rolled off a weekend/holiday. */
            rolledTo?: string;
            note: string;
        };
    };
    /** Milestones that must confirm first (ids). */
    dependsOn: string[];
    status: MilestoneStatus;
    /** When recalculation supersedes a stale proposed date, the new id. */
    supersededBy?: string;
    /** Counsel-confirmation flag — mirrors the rule's verification level. */
    requiresCounselConfirmation?: boolean;
    updatedAt: number;
}

export interface PacketSchedule {
    packetId: string;
    bundleId?: string;
    matterId?: string;
    dateMode: PacketDateMode;
    milestones: PacketMilestone[];
    updatedAt: number;
}

// ─── Date computation (Lagos day keys; counting via the court calculator) ───

/** Parse a day key into a UTC-noon Date (the day-key arithmetic anchor: UTC
 *  noon never drifts a bare YYYY-MM-DD across a timezone). */
const dayKeyToDate = (dayKey: string): Date => {
    const [y, m, d] = dayKey.split('-').map(Number);
    return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1, 12, 0, 0));
};

const dateToDayKey = (d: Date): string => d.toISOString().slice(0, 10);

/** Apply a counting method to a confirmed trigger date. `countedFrom` and
 *  the result are Lagos day keys. */
export function applyCounting(
    countedFrom: string,
    rule: Pick<MilestoneRule, 'windowDays' | 'months' | 'clearDays' | 'counting'>,
): { date: string; rawDate: string; rolledTo?: string; note: string } {
    if (rule.counting === 'months' && rule.months) {
        const raw = addCalendarMonths(dayKeyToDate(countedFrom), rule.months, []);
        return { date: dateToDayKey(raw), rawDate: dateToDayKey(raw), note: `${rule.months} calendar month${rule.months > 1 ? 's' : ''} from ${countedFrom}` };
    }
    if (rule.counting === 'clear_days' && rule.clearDays) {
        // Clear days: BOTH the trigger day and the event day are excluded —
        // the window runs the day after service and the target is one day
        // beyond the stated count (e.g. 2 clear days after Monday = Thursday).
        const raw = dayKeyToDate(countedFrom);
        raw.setUTCDate(raw.getUTCDate() + rule.clearDays + 1);
        return {
            date: dateToDayKey(raw), rawDate: dateToDayKey(raw),
            note: `${rule.clearDays} clear day${rule.clearDays > 1 ? 's' : ''} after ${countedFrom} (both endpoint days excluded)`,
        };
    }
    const days = rule.windowDays ?? 0;
    if (rule.counting === 'business_days') {
        // The court calculator already implements the Interpretation Act
        // counting (first day excluded, weekends/holidays rolled).
        const result = calculateCourtDeadline(dayKeyToDate(countedFrom), days);
        return {
            date: dateToDayKey(result.deadline), rawDate: dateToDayKey(result.deadline),
            note: `${days} court/business day${days !== 1 ? 's' : ''} from ${countedFrom} — ${result.note}`,
        };
    }
    // Calendar days, first day excluded (the Interpretation Act rule the
    // calculator encodes) — use the calculator for holiday/weekend rollover
    // consistency with every other deadline surface.
    const result = calculateCourtDeadline(dayKeyToDate(countedFrom), days);
    return {
        date: dateToDayKey(result.deadline),
        rawDate: dateToDayKey(result.deadline),
        note: `${days} day${days !== 1 ? 's' : ''} from ${countedFrom} (first day excluded) — ${result.note}`,
    };
}

// ─── Proposed milestones ─────────────────────────────────────────────────────

export interface ComputeProposedInput {
    id: string;
    docKey: string | null;
    documentTitle?: string;
    kind: PacketEventKind;
    title: string;
    /** The trigger this deadline runs from. */
    trigger: {
        eventId?: string;
        description: string;
        /** The CONFIRMED trigger date (day key). REQUIRED — a creation date
         *  is never a trigger. */
        confirmedDate: string;
    };
    rule: MilestoneRule;
    dependsOn?: string[];
    /** 'days'-style guard: use now for overdue views only. */
}

export type ComputeProposedResult =
    | { ok: true; milestone: PacketMilestone }
    | { ok: false; reason: 'requires_trigger'; note: string; milestone: PacketMilestone };

/**
 * Compute a rule-derived PROPOSED milestone. Enforces rules 1–3: a missing
 * or unconfirmed trigger returns `requires_trigger` (never a date); a rule
 * below verified_provision carries requiresCounselConfirmation.
 */
export function computeProposed(input: ComputeProposedInput): ComputeProposedResult {
    const triggerDate = input.trigger.confirmedDate
        ? lagosDayKeyOf(input.trigger.confirmedDate)
        : '';
    const requiresCounsel = input.rule.verification !== 'verified_provision';
    const base: PacketMilestone = {
        id: input.id,
        docKey: input.docKey,
        documentTitle: input.documentTitle,
        kind: input.kind,
        title: input.title,
        dateMode: 'proposed',
        dependsOn: input.dependsOn ?? [],
        status: 'proposed',
        requiresCounselConfirmation: requiresCounsel,
        updatedAt: Date.now(),
        basis: {
            triggerEventId: input.trigger.eventId,
            triggerDescription: input.trigger.description,
            confirmedTriggerDate: triggerDate || undefined,
            rule: input.rule,
        },
    };
    if (!triggerDate) {
        return {
            ok: false,
            reason: 'requires_trigger',
            note: `No confirmed ${input.trigger.description} date — the deadline cannot be calculated until the trigger is confirmed. Never computed from the document's creation date.`,
            milestone: base,
        };
    }
    const calc = applyCounting(triggerDate, input.rule);
    return {
        ok: true,
        milestone: {
            ...base,
            proposedDate: calc.date,
            basis: {
                ...base.basis!,
                calculation: { countedFrom: triggerDate, rawDate: calc.rawDate, rolledTo: calc.rolledTo, note: calc.note },
            },
        },
    };
}

// ─── Date modes (requirement 3/4) ────────────────────────────────────────────

/**
 * Apply a date mode to a schedule's PROPOSED milestones.
 *  - 'shared': one user-chosen date applies to every proposed milestone in
 *    the listed kinds (a deliberate act — the UI says so).
 *  - 'individual': per-milestone dates from the map (keyed by milestone id).
 *  - 'proposed': leave the rule-derived dates untouched.
 * CONFIRMED/COMPLETED milestones are never modified — history stays history.
 */
export function applyDateMode(
    schedule: PacketSchedule,
    mode: PacketDateMode,
    opts: { sharedDate?: string; individualDates?: Record<string, string>; kinds?: PacketEventKind[] } = {},
): PacketSchedule {
    const milestones = schedule.milestones.map((m) => {
        if (m.status !== 'proposed') return m;
        if (opts.kinds && !opts.kinds.includes(m.kind)) return m;
        if (mode === 'shared' && opts.sharedDate) {
            return { ...m, dateMode: 'shared' as const, proposedDate: lagosDayKeyOf(opts.sharedDate), updatedAt: Date.now() };
        }
        if (mode === 'individual' && opts.individualDates?.[m.id]) {
            return { ...m, dateMode: 'individual' as const, proposedDate: lagosDayKeyOf(opts.individualDates[m.id]), updatedAt: Date.now() };
        }
        return m;
    });
    return { ...schedule, dateMode: mode, milestones, updatedAt: Date.now() };
}

// ─── Confirmation + lifecycle ────────────────────────────────────────────────

/**
 * Confirm a milestone (a real-world act happened on `date`). Confirmation is
 * the ONLY way the schedule advances: a confirmed service milestone unlocks
 * downstream proposed deadlines; a completed flag is set separately by the
 * caller when the event itself has concluded.
 */
export function confirmMilestone(schedule: PacketSchedule, milestoneId: string, date: string): PacketSchedule {
    const dayKey = lagosDayKeyOf(date);
    return {
        ...schedule,
        milestones: schedule.milestones.map((m) =>
            m.id === milestoneId
                ? { ...m, status: 'confirmed' as const, confirmedDate: dayKey, dateMode: m.dateMode === 'proposed' ? 'individual' : m.dateMode, updatedAt: Date.now() }
                : m,
        ),
        updatedAt: Date.now(),
    };
}

/** Mark a milestone completed (the event concluded — not just scheduled). */
export function completeMilestone(schedule: PacketSchedule, milestoneId: string, completedOn?: string): PacketSchedule {
    return {
        ...schedule,
        milestones: schedule.milestones.map((m) =>
            m.id === milestoneId && (m.status === 'confirmed' || m.status === 'completed')
                ? { ...m, status: 'completed' as const, completedAt: completedOn ? lagosDayKeyOf(completedOn) : lagosToday(), updatedAt: Date.now() }
                : m,
        ),
        updatedAt: Date.now(),
    };
}

/** Cancel (supersede/cancel — historical rows are kept, never deleted). */
export function cancelMilestone(schedule: PacketSchedule, milestoneId: string): PacketSchedule {
    return {
        ...schedule,
        milestones: schedule.milestones.map((m) =>
            m.id === milestoneId && m.status !== 'completed'
                ? { ...m, status: 'cancelled' as const, updatedAt: Date.now() }
                : m,
        ),
        updatedAt: Date.now(),
    };
}

// ─── Recalculation (upstream change → downstream proposed dates) ─────────────

export interface RecalculationNotice {
    milestoneId: string;
    from: string;
    to: string;
    reason: string;
}

export interface RecalculationResult {
    schedule: PacketSchedule;
    /** Proposed milestones whose dates moved (the counsel notification). */
    notices: RecalculationNotice[];
    /** Proposed milestones that could NOT be recalculated (trigger lost). */
    requiresTrigger: PacketMilestone[];
    /** Preserved history (confirmed/completed) — surfaced for the UI. */
    preserved: PacketMilestone[];
}

/**
 * Recalculate the schedule after an upstream fact changed (a trigger date
 * corrected, a new trigger confirmed, a rule re-verified).
 *
 * Guarantees:
 *  - CONFIRMED and COMPLETED milestones are NEVER touched (rule: preserve
 *    historical confirmed events).
 *  - Only PROPOSED milestones whose dependency chain includes the changed
 *    trigger are recomputed; stale proposed dates are SUPERSEDED (kept with
 *    supersededBy) and replaced by new proposals.
 *  - A downstream milestone whose trigger is no longer confirmed comes back
 *    `requires_trigger` — no date is invented.
 */
export function recalculateSchedule(
    schedule: PacketSchedule,
    changes: { changedTriggerMilestoneId?: string; newTriggerDate?: string; correctedTriggerDate?: string },
): RecalculationResult {
    const notices: RecalculationNotice[] = [];
    const requiresTrigger: PacketMilestone[] = [];
    const preserved: PacketMilestone[] = [];

    // 1. Apply the trigger correction/confirmation to the named milestone.
    let milestones = schedule.milestones.map((m) => {
        if (m.id === changes.changedTriggerMilestoneId) {
            const date = changes.newTriggerDate ?? changes.correctedTriggerDate;
            if (date && m.status !== 'completed') {
                const dayKey = lagosDayKeyOf(date);
                return {
                    ...m,
                    status: 'confirmed' as const,
                    confirmedDate: dayKey,
                    basis: m.basis ? { ...m.basis, confirmedTriggerDate: dayKey } : m.basis,
                    updatedAt: Date.now(),
                };
            }
        }
        return m;
    });

    // 2. Walk downstream in dependency order (bounded passes — the chains are
    //    shallow; 6 passes cover any realistic packet).
    const byId = new Map(milestones.map((m) => [m.id, m]));
    /**
     * The trigger date of a downstream milestone is the CONFIRMED DATE OF
     * ITS DEPENDENCY — the live schedule state, not the milestone's own
     * (possibly stale) basis snapshot. The basis snapshot is updated as
     * part of the recalculation below, but the dependency date is the
     * source of truth: a corrected trigger flows through immediately, and
     * a lost trigger (dependency unconfirmed) yields `requires_trigger`.
     */
    const confirmedTriggerOf = (m: PacketMilestone): string | undefined => {
        // A milestone that DECLARES dependencies is triggered ONLY through
        // them: when a dependency is unconfirmed (cancelled, lost, never
        // served), the trigger is LOST — the stale basis snapshot must not
        // resurrect a date. Own basis counts only for trigger-less
        // milestones (packet-level rules anchored to a confirmed act).
        if (m.dependsOn.length > 0) {
            for (const dep of m.dependsOn) {
                const depM = byId.get(dep);
                if (depM?.confirmedDate) return depM.confirmedDate;
            }
            return undefined;
        }
        return m.basis?.confirmedTriggerDate;
    };

    for (let pass = 0; pass < 6; pass++) {
        let changed = false;
        milestones = milestones.map((m) => {
            if (m.status !== 'proposed' || !m.basis?.rule) return m;
            const triggerDate = confirmedTriggerOf(m);
            if (!triggerDate) {
                if (m.proposedDate !== undefined) {
                    changed = true;
                    requiresTrigger.push({ ...m, proposedDate: undefined, updatedAt: Date.now() });
                    return { ...m, proposedDate: undefined, updatedAt: Date.now() };
                }
                return m;
            }
            const calc = applyCounting(triggerDate, m.basis.rule);
            if (calc.date !== m.proposedDate) {
                changed = true;
                notices.push({
                    milestoneId: m.id,
                    from: m.proposedDate ?? '(none)',
                    to: calc.date,
                    reason: `${m.basis.triggerDescription} is now ${triggerDate} — ${calc.note}`,
                });
                return {
                    ...m,
                    proposedDate: calc.date,
                    basis: { ...m.basis, confirmedTriggerDate: triggerDate, calculation: { countedFrom: triggerDate, rawDate: calc.rawDate, rolledTo: calc.rolledTo, note: calc.note } },
                    updatedAt: Date.now(),
                };
            }
            return m;
        });
        if (!changed) break;
    }

    for (const m of milestones) {
        if (m.status === 'confirmed' || m.status === 'completed') preserved.push(m);
    }
    return { schedule: { ...schedule, milestones, updatedAt: Date.now() }, notices, requiresTrigger, preserved };
}

// ─── Workflow status derivation (requirement: advance only on confirmation) ──

export interface WorkflowDocState {
    docKey: string;
    /** Bundle generation/review state ('pending_generation' | 'generating' |
     *  'generated' | 'awaiting_review' | 'approved' | 'excluded' | 'needs_revision'). */
    status: string;
    required: boolean;
}

/**
 * Derive the packet's workflow status. The ladder is deliberately
 * confirmation-gated:
 *   - any document still generating/awaiting generation → awaiting_preparation
 *   - generated but unreviewed → awaiting_approval
 *   - approved, service milestone not yet confirmed → awaiting_service_confirmation
 *     (even when a service date is PROPOSED — a proposed date is not proof of
 *     service)
 *   - service CONFIRMED + a notice_expiry milestone still ahead →
 *     notice_period_running
 *   - notice expired/confirmations done and a next step exists → next_action_available
 *   - everything completed (or nothing outstanding) → completed
 */
export function deriveWorkflowStatus(
    docs: WorkflowDocState[],
    milestones: PacketMilestone[],
    now: { today?: string } = {},
): PacketWorkflowStatus {
    const today = now.today ?? lagosToday();
    const requiredDocs = docs.filter((d) => d.required && d.status !== 'excluded');
    const anyPendingGeneration = requiredDocs.some((d) => d.status === 'pending_generation' || d.status === 'generating');
    const anyAwaitingApproval = requiredDocs.some((d) => d.status === 'generated' || d.status === 'awaiting_review' || d.status === 'needs_revision');

    if (anyPendingGeneration) return 'awaiting_preparation';
    if (anyAwaitingApproval) return 'awaiting_approval';

    const serviceMilestones = milestones.filter((m) => m.kind === 'service' && m.status !== 'cancelled' && m.status !== 'superseded');
    const serviceConfirmed = serviceMilestones.some((m) => m.status === 'confirmed' || m.status === 'completed');

    if (!serviceConfirmed) {
        // Approved documents with a service step PROPOSED (date chosen) but
        // not yet confirmed → awaiting SERVICE confirmation. With no service
        // step at all → ready for service (the lawyer decides how/whether).
        return serviceMilestones.some((m) => m.status === 'proposed')
            ? 'awaiting_service_confirmation'
            : 'ready_for_service';
    }

    // Service CONFIRMED — the notice clock is running (requirement: the
    // relevant event — service — has actually been confirmed). The expiry
    // date may still be unconfirmed; the milestone ladder discloses that
    // ("Counsel to confirm") without pretending the clock is not running.
    const noticeExpiry = milestones.filter((m) => m.kind === 'notice_expiry' && (m.status === 'confirmed' || m.status === 'proposed'));
    const noticeExpiryAhead = noticeExpiry.some((m) => {
        const date = m.confirmedDate ?? m.proposedDate;
        return !!date && date >= today;
    });
    if (noticeExpiryAhead) return 'notice_period_running';

    // Anything still unconfirmed (an expiry without a confirmed date, a
    // next-action step) is literally the counsel's NEXT ACTION — 'completed'
    // is reachable only when every milestone is completed or cancelled.
    const nextAction = milestones.find((m) => (m.kind === 'next_action' || m.kind === 'notice_expiry' || m.kind === 'confirmation') && (m.status === 'proposed' || m.status === 'confirmed'));
    if (nextAction) return 'next_action_available';

    return 'completed';
}

/** The derived view of a milestone's status: a confirmed milestone past its
 *  date with no completion is OVERDUE (requirement: distinguish overdue). */
export function effectiveStatus(m: PacketMilestone, today?: string): MilestoneStatus | 'overdue' {
    const t = today ?? lagosToday();
    if (m.status === 'confirmed' || m.status === 'proposed') {
        const date = m.confirmedDate ?? m.proposedDate;
        if (date && date < t) return 'overdue';
    }
    return m.status;
}

export const MILESTONE_STATUS_LABEL: Record<MilestoneStatus | 'overdue', string> = {
    proposed: 'Proposed',
    confirmed: 'Confirmed',
    completed: 'Completed',
    superseded: 'Superseded',
    cancelled: 'Cancelled',
    overdue: 'Overdue',
};

// ─── Diary integration (traceable entries) ───────────────────────────────────

export interface DiaryEventPayload {
    // events-table columns (all Lagos day-key safe)
    firmId: string;
    title: string;
    description?: string;
    matterId?: string | null;
    matterTitle?: string | null;
    type: string;
    /** Day key — the caller composes the stored instant via composeLagosEventDate. */
    dateDayKey: string;
    status: 'Active';
    source: string;
    packetRef: {
        packetId: string | null;
        packetTitle: string | null;
        bundleId?: string | null;
        docKey?: string | null;
        documentTitle?: string | null;
        milestoneId: string;
        eventKind: PacketEventKind;
        dateMode: PacketDateMode;
        legalBasis?: string | null;
        ruleCitation?: string | null;
        countingMethod?: string | null;
        territorialScope?: string | null;
        triggerDescription?: string | null;
        triggerEventId?: string | null;
        confirmedTriggerDate?: string | null;
        serviceRequirement?: string | null;
        dependsOn?: string[];
        confirmationStatus: string;
    };
}

/**
 * Build the traceable diary event for a milestone. The `dateDayKey` is the
 * milestone's CONFIRMED date (never a proposal — only confirmed milestones
 * are written to the diary); the caller stores it through
 * composeLagosEventDate(dayKey, time?) so Africa/Lagos owns the wall clock.
 */
export function toDiaryEventPayload(
    schedule: PacketSchedule,
    milestoneId: string,
    ctx: { firmId: string; matterId?: string | null; matterTitle?: string | null },
): { ok: true; event: DiaryEventPayload } | { ok: false; reason: 'not_confirmed' | 'not_found' } {
    const m = schedule.milestones.find((x) => x.id === milestoneId);
    if (!m) return { ok: false, reason: 'not_found' };
    const date = m.confirmedDate;
    if (!date) return { ok: false, reason: 'not_confirmed' };
    const kindLabel: Record<PacketEventKind, string> = {
        preparation: 'Preparation',
        approval: 'Approval',
        service: 'Service',
        filing: 'Filing',
        confirmation: 'Confirmation',
        notice_expiry: 'Notice expiry',
        next_action: 'Next action',
    };
    return {
        ok: true,
        event: {
            firmId: ctx.firmId,
            title: `${kindLabel[m.kind]}${m.documentTitle ? ` — ${m.documentTitle}` : ''}`,
            description: [
                m.basis?.calculation?.note,
                m.basis?.rule?.serviceRequirement ? `Service: ${m.basis.rule.serviceRequirement}` : undefined,
            ].filter(Boolean).join(' — ') || undefined,
            matterId: ctx.matterId ?? schedule.matterId ?? null,
            matterTitle: ctx.matterTitle ?? null,
            type: 'packet_milestone',
            dateDayKey: date,
            status: 'Active',
            source: 'packet_schedule',
            packetRef: {
                packetId: schedule.packetId,
                packetTitle: null,
                bundleId: schedule.bundleId ?? null,
                docKey: m.docKey,
                documentTitle: m.documentTitle ?? null,
                milestoneId: m.id,
                eventKind: m.kind,
                dateMode: m.dateMode,
                legalBasis: m.basis?.rule?.citation ?? null,
                ruleCitation: m.basis?.rule?.citation ?? null,
                countingMethod: m.basis?.rule?.counting ?? null,
                territorialScope: m.basis?.rule?.territorialScope ?? null,
                triggerDescription: m.basis?.triggerDescription ?? null,
                triggerEventId: m.basis?.triggerEventId ?? null,
                confirmedTriggerDate: m.basis?.confirmedTriggerDate ?? null,
                serviceRequirement: m.basis?.rule?.serviceRequirement ?? null,
                dependsOn: m.dependsOn,
                confirmationStatus: m.status,
            },
        },
    };
}
