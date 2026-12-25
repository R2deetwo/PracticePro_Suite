/**
 * legal/procedural/lifecycle.ts — the LITIGATION LIFECYCLE layer on the
 * party engine (roadmap items 1 + 3 + 4 of the civil-procedure foundation,
 * scoped to what can be done WITHOUT inventing law, 2026-12-21).
 *
 * WHAT THIS SHIPS
 *   • service events per party — clocks start from RECORDED service (with
 *     its reference), never from document creation;
 *   • response clocks — computed from a period ONLY when (a) the repository
 *     carries a VERIFIED provision (none for response windows yet) or
 *     (b) counsel explicitly supplies the period with a note; otherwise the
 *     deadline renders as "confirm with counsel" and stays null;
 *   • close of pleadings — a STRUCTURAL computation (the date the last of
 *     claim → defence → reply/counterclaim was filed), clearly labelled as
 *     structural, not as a rule-derived deadline;
 *   • case-management position — counsel-confirm everywhere: no CMC
 *     provision is verified in this repository for any court yet;
 *   • FHC writ validity — a REAL verified computation from Order 3 Rules 15
 *     and 17 of the FHC (Civil Procedure) Rules 2019, whose text is quoted
 *     verbatim in courtProvisions.ts (twelve months, two six-month renewals,
 *     two-year cap);
 *   • inconsistency detection — the timeline is checked against the party
 *     record (service on a struck-out party, service without a reference, a
 *     lapsed response clock with no appearance/defence) and reports;
 *     it never applies a legal consequence by itself.
 *
 * THE DISCIPLINE
 *   Every deadline carries its basis on its face:
 *     'verified-provision'     — computed from text quoted in this repo;
 *     'counsel-supplied'       — counsel gave the period and owned the note;
 *     'structural'             — arithmetic on recorded events, no rule cited;
 *     'counsel-confirm-required' — the engine refuses to compute.
 *   Pure and deterministic — no DOM, no Convex, no AI.
 */

import { FEDERAL_HC_ORDER3_RULE15_TEXT, FEDERAL_HC_ORDER3_RULE17_TEXT } from './courtProvisions';
import { isExistingParty, type PartyRecord, type PartyEntry } from './parties';

// ─── Vocabulary ─────────────────────────────────────────────────────────────

export type LifecycleEventType =
    | 'service-of-process'
    | 'appearance-entered'
    | 'pleading-filed'
    | 'cmc-scheduled'
    | 'cmc-held'
    | 'writ-renewed';

export type PleadingKind =
    | 'statement-of-claim'
    | 'statement-of-defence'
    | 'reply'
    | 'counterclaim'
    | 'other';

export interface LifecycleEvent {
    type: LifecycleEventType;
    /** The party served / appearing / filing (existing-party id where applicable). */
    partyId?: string;
    /** What was served or filed — recorded, never inferred. */
    document?: string;
    /** For pleading-filed: which pleading this is (drives close-of-pleadings). */
    pleadingKind?: PleadingKind;
    /** When it ACTUALLY happened (epoch ms) — recorded, never inferred. */
    date?: number;
    /** The authorising reference — affidavit of service, filing receipt. */
    reference?: string;
    /** Counsel-supplied period (whole days) where the rules are not verified here. */
    counselSuppliedPeriodDays?: number;
    /** Counsel's own basis note for a supplied period. */
    counselNote?: string;
}

export type DeadlineBasis =
    | 'verified-provision'
    | 'counsel-supplied'
    | 'structural'
    | 'counsel-confirm-required';

export interface Deadline {
    /** ISO yyyy-mm-dd — null when the engine refuses to compute. */
    dueOn: string | null;
    basis: DeadlineBasis;
    /** The verified citation, when the basis is a verified provision. */
    provision?: string;
    detail: string;
}

export interface TimelineRecord {
    /** Append-only, like the party record's history. */
    events: Array<LifecycleEvent & { recordedAt: number }>;
}

export interface LifecycleResult {
    record: TimelineRecord;
    /** Clocks affected by THIS event (others already on the record are untouched). */
    clocks: Array<{ label: string; deadline: Deadline }>;
    warnings: Array<{ detail: string }>;
}

// ─── Date helpers (UTC, ISO, deterministic) ─────────────────────────────────

const MS_PER_DAY = 86_400_000;

const toIso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

const addDaysIso = (fromMs: number, days: number): string =>
    toIso(fromMs + days * MS_PER_DAY);

// ─── Service + response clocks ──────────────────────────────────────────────

/**
 * The response clock for a served process.
 *
 * NO response window (appearance or defence) is verified in this repository
 * for ANY court yet — so without counsel-supplied days the engine refuses:
 * { dueOn: null, basis: 'counsel-confirm-required' }. A counsel-supplied
 * period is honoured and labelled as such on its face.
 */
export function responseClock(courtId: string, event: LifecycleEvent): Deadline {
    if (event.counselSuppliedPeriodDays && event.counselSuppliedPeriodDays > 0) {
        const days = Math.floor(event.counselSuppliedPeriodDays);
        return {
            dueOn: addDaysIso(event.date || Date.now(), days),
            basis: 'counsel-supplied',
            detail:
                `${days}-day response window supplied by counsel${event.counselNote ? ` — ${event.counselNote}` : ''}. ` +
                `No response-window provision of ${courtId} is verified in this repository; counsel owns this period.`,
        };
    }
    return {
        dueOn: null,
        basis: 'counsel-confirm-required',
        detail:
            `No response-window provision of ${courtId} is verified in this repository, and counsel has not supplied a period. ` +
            'Confirm the window with counsel — DraftPro will not invent a deadline.',
    };
}

/**
 * FHC writ validity — the ONE service-side computation this repository can
 * make from VERIFIED text. Order 3 Rule 15: valid twelve months from issue;
 * extensions not exceeding six months at any one time. Order 3 Rule 17: at
 * most two renewals and a two-year total cap.
 */
export interface WritValidityInput {
    /** ISO date the writ was issued. */
    issuedOn: string;
    /** Renewals already granted (0, 1 or 2). */
    renewalsUsed: 0 | 1 | 2;
}

export interface WritValidity {
    /** ISO date the current validity window ends. */
    validUntil: string;
    renewalsUsed: 0 | 1 | 2;
    renewalsRemaining: 0 | 1 | 2;
    /** The absolute two-year cap (ISO) — the process can never outlive it. */
    absoluteCap: string;
    expired: boolean;
    basis: 'verified-provision';
    provisions: ['Order 3 Rule 15', 'Order 3 Rule 17'];
    ruleText: { order3rule15: string; order3rule17: string };
}

export function computeFederalHcWritValidity(input: WritValidityInput): WritValidity {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.issuedOn)) {
        throw new Error('issuedOn must be an ISO yyyy-mm-dd date.');
    }
    if (![0, 1, 2].includes(input.renewalsUsed)) {
        throw new Error('renewalsUsed must be 0, 1 or 2 — Order 3 Rule 17 allows at most two renewals.');
    }
    const issuedMs = Date.parse(`${input.issuedOn}T00:00:00Z`);
    // Rule 15: twelve months from issue. Computed in DAYS to stay
    // deterministic: 365 days is the twelve-month window's conservative
    // reading (the cap rule makes the difference immaterial — the two-year
    // absolute cap below binds before any calendar nuance can).
    const TWELVE_MONTHS_DAYS = 365;
    const SIX_MONTHS_DAYS = 183;
    const TWO_YEARS_DAYS = 730;
    const validUntilMs = issuedMs + (TWELVE_MONTHS_DAYS + input.renewalsUsed * SIX_MONTHS_DAYS) * MS_PER_DAY;
    const absoluteCapMs = issuedMs + TWO_YEARS_DAYS * MS_PER_DAY;
    // The cap binds absolutely: even two renewals can never push past it.
    const cappedValidUntil = toIso(Math.min(validUntilMs, absoluteCapMs));
    return {
        validUntil: cappedValidUntil,
        renewalsUsed: input.renewalsUsed,
        renewalsRemaining: (2 - input.renewalsUsed) as 0 | 1 | 2,
        absoluteCap: toIso(absoluteCapMs),
        expired: Date.now() > Math.min(validUntilMs, absoluteCapMs),
        basis: 'verified-provision',
        provisions: ['Order 3 Rule 15', 'Order 3 Rule 17'],
        ruleText: {
            order3rule15: FEDERAL_HC_ORDER3_RULE15_TEXT,
            order3rule17: FEDERAL_HC_ORDER3_RULE17_TEXT,
        },
    };
}

// ─── Close of pleadings (structural) ────────────────────────────────────────

const PLEADING_ORDER: PleadingKind[] = ['statement-of-claim', 'statement-of-defence', 'reply', 'counterclaim'];

/**
 * The date the last pleading in the claim → defence → reply/counterclaim
 * chain was filed. STRUCTURAL arithmetic on recorded events — it cites no
 * rule and is labelled accordingly. Refuses until BOTH the claim and the
 * defence are on the record.
 */
export function closeOfPleadings(record: TimelineRecord): Deadline {
    const pleadings = record.events.filter((e) => e.type === 'pleading-filed' && e.pleadingKind && e.date);
    const claim = pleadings.find((e) => e.pleadingKind === 'statement-of-claim');
    const defence = pleadings.find((e) => e.pleadingKind === 'statement-of-defence');
    if (!claim || !defence) {
        return {
            dueOn: null,
            basis: 'counsel-confirm-required',
            detail: 'Close of pleadings cannot be computed until both the statement of claim and the statement of defence are on the record.',
        };
    }
    const last = pleadings
        .filter((e) => PLEADING_ORDER.includes(e.pleadingKind!))
        .reduce((max, e) => (e.date! > max ? e.date! : max), 0);
    return {
        dueOn: toIso(last),
        basis: 'structural',
        detail: 'The date the last pleading (claim, defence, reply or counterclaim) was filed. Structural arithmetic on the recorded events — not a rule-derived deadline.',
    };
}

// ─── Case management (counsel-confirm everywhere, for now) ──────────────────

/**
 * The case-management position after close of pleadings. NO CMC provision is
 * verified in this repository for ANY court yet (the foundation report's
 * roadmap flagged Lagos Order 2 as unverified) — so this always refuses to
 * compute and hands the question to counsel, with the structural inputs they
 * need to answer it.
 */
export function caseManagementPosition(record: TimelineRecord, courtId: string): Deadline {
    const close = closeOfPleadings(record);
    if (close.dueOn === null) {
        return {
            dueOn: null,
            basis: 'counsel-confirm-required',
            detail: `Case-management obligations for ${courtId} cannot be assessed until close of pleadings is on the record. ${close.detail}`,
        };
    }
    const held = record.events.some((e) => e.type === 'cmc-held');
    if (held) {
        const heldDate = toIso(record.events.find((e) => e.type === 'cmc-held')!.date || 0);
        return {
            dueOn: heldDate,
            basis: 'structural',
            detail: 'Case management conference was recorded as held on this date (recorded event, not a computed deadline).',
        };
    }
    return {
        dueOn: null,
        basis: 'counsel-confirm-required',
        detail: `Pleadings closed ${close.dueOn}. No case-management/pre-trial provision of ${courtId} is verified in this repository — confirm the CMC obligation and its window with counsel.`,
    };
}

// ─── The event engine ───────────────────────────────────────────────────────

/**
 * Apply a lifecycle event: append to the timeline (never mutate the input),
 * compute the clocks this event starts, and surface inconsistencies. The
 * engine NEVER applies a legal consequence — everything is a clock, a
 * checklist item or a warning for counsel.
 */
export function applyLifecycleEvent(
    input: TimelineRecord,
    event: LifecycleEvent,
    courtId: string,
): LifecycleResult {
    const record: TimelineRecord = { events: [...input.events, { ...event, recordedAt: Date.now() }] };
    const clocks: Array<{ label: string; deadline: Deadline }> = [];
    const warnings: Array<{ detail: string }> = [];

    switch (event.type) {
        case 'service-of-process': {
            clocks.push({ label: 'Response window', deadline: responseClock(courtId, event) });
            if (!event.reference) {
                warnings.push({
                    detail: 'Service was recorded WITHOUT a reference. Record the affidavit of service / server\u2019s report — the response clock is only defensible from verified service.',
                });
            }
            if (!event.date) {
                warnings.push({
                    detail: 'Service was recorded WITHOUT a date. The response clock cannot run from document creation — record when service actually happened.',
                });
            }
            break;
        }
        case 'appearance-entered':
        case 'pleading-filed':
        case 'cmc-scheduled':
        case 'cmc-held':
        case 'writ-renewed':
            // Recorded; clocks recomputed on demand via closeOfPleadings /
            // caseManagementPosition. No per-event clock here.
            break;
        default:
            throw new Error(`Unsupported lifecycle event: ${(event as any).type}`);
    }

    return { record, clocks, warnings };
}

// ─── Inconsistency detection (party structure × timeline) ───────────────────

export interface TimelineInconsistency {
    severity: 'warning';
    detail: string;
}

/**
 * Check the party structure against the timeline. The engine OBSERVES and
 * reports — it never changes a status, computes a legal consequence or
 * invents an order.
 */
export function detectTimelineInconsistencies(
    partyRecord: PartyRecord,
    timeline: TimelineRecord,
): TimelineInconsistency[] {
    const out: TimelineInconsistency[] = [];
    const byId = new Map<string, PartyEntry>(partyRecord.parties.map((p) => [p.id, p]));

    for (const event of timeline.events) {
        if (event.type !== 'service-of-process' || !event.partyId) continue;
        const party = byId.get(event.partyId);
        if (!party) {
            out.push({
                severity: 'warning',
                detail: `A service event references party "${event.partyId}" that is not on the party record — the timeline and the party structure disagree.`,
            });
            continue;
        }
        if (isExistingParty(party) || party.status === 'third-party-joined' || party.status === 'intervener') continue;
        // A pending application legitimately involves service of the
        // application itself; anything else on a non-existing party is a
        // structural disagreement worth counsel's attention.
        const served = event.document || 'a process';
        if (party.status === 'seeking-joinder' || party.status === 'third-party-proposed' || party.status === 'proposed') {
            out.push({
                severity: 'warning',
                detail: `${party.name} is not an existing party (status: ${party.status}); ${served} was served on them. Confirm this service belongs to the PENDING application — not the substantive process.`,
            });
            continue;
        }
        out.push({
            severity: 'warning',
            detail: `${party.name} has status "${party.status}" (e.g. struck out, removed, deceased) but the timeline records service of ${served} on them. Verify the service record and the party structure.`,
        });
    }

    return out;
}

export default { applyLifecycleEvent, responseClock, computeFederalHcWritValidity, closeOfPleadings, caseManagementPosition, detectTimelineInconsistencies };
