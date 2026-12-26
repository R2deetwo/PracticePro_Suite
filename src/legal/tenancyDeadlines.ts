/**
 * tenancyDeadlines — procedural deadline computation for the recovery of
 * premises, with diary/packet traceability (owner direction, 2026-12-27).
 *
 * OWNER RULES THIS MODULE ENFORCES (each pinned by tests):
 *   · NO universal six-month or seven-day figure: the applicable period is
 *     resolved from the encoded statute, the territorial applicability, the
 *     tenancy type and the confirmed facts. Outside the encoded coverage
 *     the engine REFUSES — it never manufactures a period.
 *   · EVERY proposed deadline carries, on its face: the applicable rule,
 *     the territorial scope, the triggering event, the CONFIRMED date of
 *     that event, the counting method, the service requirements, the
 *     procedural prerequisites, and whether the result is verified or
 *     provisional.
 *   · A notice to quit and the subsequent notice of the owner's intention
 *     to recover possession are SEQUENTIAL steps — the second follows the
 *     first's expiry in the baseline Lagos sequence — and the engine never
 *     assumes every tenancy follows the same sequence or periods
 *     (deviations are surfaced as sequence warnings, never silently
 *     reconciled).
 *   · Deadlines are NEVER computed from a document creation date: the
 *     engine computes only from a CONFIRMED service date. A generated
 *     document is not proof of service or filing.
 *   · Diary integration: every computed milestone links its source packet,
 *     document, triggering event and legal rule; an upstream change
 *     recalculates the affected PROPOSED milestones (marking them
 *     superseded — history preserved) and notifies counsel; CONFIRMED and
 *     COMPLETED entries are never overwritten — actual service and filing
 *     records survive every recalculation.
 *   · All dates are Africa/Lagos day keys ('YYYY-MM-DD') — composed and
 *     compared per utils/lagosDate.ts, so no UTC projection can move a
 *     legal date.
 *
 * Verified sources encoded here (checked 2026-12-27):
 *   · Tenancy Law of Lagos State 2011 — official text, Lagos State Ministry
 *     of Justice: s. 1(3) exempted areas (see tenancyTerritory.ts); the
 *     notice ladder by tenancy cycle (see s. 13 — corpus practice guide and
 *     the encoded engine in utils/tenancyNoticePeriods.ts); the seven (7)
 *     days' notice of the owner's intention to recover possession (section
 *     reference deliberately NOT asserted — counsel verifies).
 *   · The recovery sequence and the self-help prohibition — the corpus
 *     practice guide (convex/legalCorpus.ts, lagos_tenancy_law_2011).
 */

import {
    getTenancyNoticePeriod,
    resolveTenancyPeriod,
    type TenancyNoticeToolResult,
    type TenancyPeriod,
} from '../utils/tenancyNoticePeriods';
import { lagosDayKeyOf } from '../utils/lagosDate';
import {
    activeBaselineForTenancy,
    refuseUnsupportedBasis,
} from './legislationStatus';
import {
    assessTerritorialApplicability,
    LAGOS_2011_EXEMPTION_CITATION,
    territorialRefusals,
    type TerritorialAssessment,
} from './tenancyTerritory';

// ─── Date arithmetic (Africa/Lagos day keys, drift-free) ────────────────────

const parseDayKey = (dayKey: string): { y: number; m: number; d: number } | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey || '');
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const probe = new Date(y, mo - 1, d);
    if (Number.isNaN(probe.getTime()) || probe.getMonth() !== mo - 1 || probe.getDate() !== d) return null;
    return { y, m: mo, d };
};

const formatDayKey = (y: number, m: number, d: number): string =>
    `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Add n calendar days to a day key. A locally-constructed Date encodes a
 *  calendar day, so the arithmetic is timezone-safe by construction. */
export function addCalendarDays(dayKey: string, n: number): string | null {
    const p = parseDayKey(dayKey);
    if (!p) return null;
    const date = new Date(p.y, p.m - 1, p.d + n);
    return formatDayKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/**
 * Add n calendar months to a day key, clamping the day when the target
 * month is shorter (2026-01-31 + 1 month → 2026-02-28). Month-based notice
 * periods run by the calendar, not by a 30-day approximation.
 */
export function addCalendarMonths(dayKey: string, n: number): string | null {
    const p = parseDayKey(dayKey);
    if (!p) return null;
    const total = (p.y * 12) + (p.m - 1) + n;
    const y = Math.floor(total / 12);
    const m = (total % 12) + 1;
    const lastDay = new Date(y, m, 0).getDate(); // day 0 of next month = last day of month m
    const d = Math.min(p.d, lastDay);
    return formatDayKey(y, m, d);
}

/** Compare two day keys ('YYYY-MM-DD' sorts lexicographically). */
export function compareDayKeys(a: string | null, b: string | null): number {
    const ka = a ? String(a) : '';
    const kb = b ? String(b) : '';
    if (!ka && !kb) return 0;
    if (!ka) return -1;
    if (!kb) return 1;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
}

// ─── Input ──────────────────────────────────────────────────────────────────

export type CountingMethod =
    | 'calendar_days_first_day_excluded'
    | 'calendar_months_matching_day'
    | 'stated_expiry_in_notice';

export type DeadlineStepId =
    | 'notice_to_quit_expiry'
    | 'owner_intention_serve_after'
    | 'owner_intention_expiry'
    | 'court_process_available';

export interface ServiceFactInput {
    /** The day the notice was ACTUALLY served (day key or ISO) — counsel-confirmed. */
    servedDate?: string | null;
    /** True only when counsel has confirmed service actually happened. */
    serviceConfirmed?: boolean;
    /** How service was effected (recorded by counsel). */
    serviceMethod?: string | null;
    /** The expiry date the notice itself states (day key), when known. */
    statedExpiryDate?: string | null;
}

export interface TenancyDeadlineInput {
    /** The state the premises sit in (e.g. 'Lagos'). */
    state?: string;
    /** The premises address (free text — powers the territorial check). */
    address?: string;
    /** Tenancy cycle: a TenancyPeriod, or free text resolveTenancyPeriod handles. */
    tenancyPeriod?: TenancyPeriod | string;
    /** Counsel confirmations already on the record. */
    counsel?: {
        /** Counsel confirmed an exempted-area exclusion applies to THIS tenancy. */
        territorialExclusionConfirmed?: boolean;
        /** Counsel verified the applicable notice period from the statute. */
        noticePeriodVerified?: boolean;
    };
    /** The recorded service facts. */
    facts?: {
        noticeToQuit?: ServiceFactInput;
        ownerIntentionNotice?: ServiceFactInput;
    };
}

// ─── Output ─────────────────────────────────────────────────────────────────

export interface ProposedMilestone {
    id: DeadlineStepId;
    action: string;
    applicableRule: string;
    territorialScope: string;
    triggerEvent: string;
    /** The CONFIRMED trigger day key — null when service is not confirmed. */
    triggerDate: string | null;
    countingMethod: CountingMethod | null;
    serviceRequirements: string;
    prerequisites: string[];
    /** The computed day key — null when the engine refuses to compute. */
    resultDate: string | null;
    /** True only when every input the figure rests on is verified. */
    verified: boolean;
    /** Why the figure is provisional (empty when verified). */
    provisionalReasons: string[];
    /** Present when the engine refused to compute a date for this step. */
    blockedReason?: string;
}

export interface SequenceWarning {
    message: string;
    step: DeadlineStepId;
}

export interface RecoveryOfPossessionResult {
    computed: boolean;
    territorial: TerritorialAssessment;
    /** The resolved notice period (encoded engine result) — null when blocked. */
    noticePeriod: TenancyNoticeToolResult | null;
    milestones: ProposedMilestone[];
    /** Why the engine refused to compute at all. */
    refusalReasons: string[];
    /** Everything counsel must confirm before the figures are relied on. */
    counselConfirmationsRequired: string[];
    sequenceWarnings: SequenceWarning[];
}

const SERVICE_REQUIREMENTS_TEXT =
    'Service must be effected on the tenant and CONFIRMED by counsel (date, method and proof recorded on the matter). A generated document is NOT proof of service — deadlines are never computed from a document creation date, only from a confirmed service date.';

const OWNER_INTENTION_RULE_TEXT =
    'the statutory notice of the owner\u2019s intention to recover possession (seven (7) days) under the Tenancy Law of Lagos State 2011 \u2014 section reference to be verified by counsel (never asserted from memory)';

/** The notice duration the ENCODED Lagos framework fixes, by tenancy cycle. */
function encodedDuration(period: TenancyPeriod): { kind: 'days' | 'months'; n: number; label: string } | null {
    switch (period) {
        case 'weekly':
            return { kind: 'days', n: 7, label: 'one (1) week\u2019s notice' };
        case 'monthly':
            return { kind: 'months', n: 1, label: 'one (1) month\u2019s notice' };
        case 'quarterly':
            return { kind: 'months', n: 3, label: 'three (3) months\u2019 notice' };
        case 'yearly':
            return { kind: 'months', n: 6, label: 'six (6) months\u2019 notice' };
        default:
            return null; // at-will — the payment interval must be established first
    }
}

/** Apply the encoded duration to a confirmed service day key. */
function applyDuration(dayKey: string, duration: { kind: 'days' | 'months'; n: number }): string | null {
    return duration.kind === 'days' ? addCalendarDays(dayKey, duration.n) : addCalendarMonths(dayKey, duration.n);
}

const countingLabel = (method: CountingMethod): string => {
    switch (method) {
        case 'calendar_days_first_day_excluded':
            return 'calendar days, the day of service excluded (the Interpretation Act convention the app\u2019s deadline engines apply) — counsel confirms the stated expiry meets or exceeds the statutory minimum';
        case 'calendar_months_matching_day':
            return 'calendar months from the service date, matching the day of month (clamped when the target month is shorter) — counsel confirms the stated expiry meets or exceeds the statutory minimum';
        case 'stated_expiry_in_notice':
            return 'the expiry date stated in the notice itself, validated against the statutory minimum from the confirmed service date';
    }
};

// ─── The engine ─────────────────────────────────────────────────────────────

/**
 * Compute the recovery-of-possession deadline schedule for a tenancy.
 *
 * The engine composes the BASELINE Lagos sequence — notice to quit → its
 * expiry → notice of the owner's intention to recover possession (7 days) →
 * its expiry → court process available — and never assumes the tenancy
 * follows it: deviations the recorded facts reveal are surfaced as sequence
 * warnings, and every step carries its prerequisites so counsel can confirm
 * the actual process.
 */
export function computeRecoveryOfPossessionDeadlines(input: TenancyDeadlineInput): RecoveryOfPossessionResult {
    const territorial = assessTerritorialApplicability({
        state: input.state,
        address: input.address,
        counselConfirmedExemption: input.counsel?.territorialExclusionConfirmed,
    });
    const counselConfirmationsRequired: string[] = [];
    const refusalReasons: string[] = [];
    const sequenceWarnings: SequenceWarning[] = [];

    // ── Baseline integrity: only the enacted statute may ground deadlines ──
    const baseline = activeBaselineForTenancy(input.state);
    if (baseline.record === null && baseline.blockedReason) {
        refusalReasons.push(baseline.blockedReason);
        counselConfirmationsRequired.push(baseline.counselNote);
    }
    const basisRefusal = refuseUnsupportedBasis([baseline.record]);
    if (basisRefusal) refusalReasons.push(basisRefusal);

    // ── Territorial gate ───────────────────────────────────────────────────
    const territorialRefusal = territorialRefusals(territorial);
    if (territorialRefusal) {
        refusalReasons.push(...territorialRefusal);
        counselConfirmationsRequired.push(...territorial.verificationRequired);
    }

    // ── The encoded notice period (Lagos only — everything else refuses) ──
    // A canonical TenancyPeriod passes through untouched; free text is
    // resolved by the shared normaliser (DEF-004: the CHAT-TOOL tier —
    // encoded-only, never manufacturing a period).
    const rawPeriod: TenancyPeriod | string = input.tenancyPeriod ?? '';
    const CANONICAL_PERIODS: readonly string[] = ['weekly', 'monthly', 'quarterly', 'yearly', 'at-will'];
    const period: TenancyPeriod = CANONICAL_PERIODS.includes(String(rawPeriod))
        ? (rawPeriod as TenancyPeriod)
        : resolveTenancyPeriod(typeof rawPeriod === 'string' ? rawPeriod : '');
    // DEF-004: the CHAT-TOOL tier — encoded-only. Lagos returns the encoded
    // period WITH its legal source; every other state returns "not encoded —
    // requires verification" and the engine refuses to compute a deadline.
    const noticePeriod: TenancyNoticeToolResult = getTenancyNoticePeriod(
        String(input.state || ''),
        period
    );
    const isEncoded = noticePeriod.encoded;
    if (!isEncoded) {
        refusalReasons.push(
            `No deadline computed — the notice period for ${input.state || 'this state'} is ${noticePeriod.label}. Deadlines are computed only from a verified statute; this state's Recovery of Premises law must be verified first.`
        );
        counselConfirmationsRequired.push(
            `Verify ${input.state || 'the state'}'s Recovery of Premises law from an authoritative source and record the verified notice periods before computing deadlines.`
        );
    }
    const duration = encodedDuration(period);
    if (isEncoded && !duration) {
        refusalReasons.push(
            'No deadline computed — an at-will tenancy takes "a notice appropriate to the payment interval": establish the payment interval first, then compute. The engine never picks a number for an at-will tenancy.'
        );
        counselConfirmationsRequired.push('Establish the at-will tenancy\u2019s payment interval and the notice it attracts, then confirm with counsel.');
    }

    const computed = refusalReasons.length === 0;
    const territorialScope = `${input.state || 'the state'}${territorial.area ? ` — ${territorial.area} (${territorial.applicability === 'confirmed_exclusion' ? 'confirmed exemption' : 'possible exemption flagged'})` : ' — no exempted-area match in the recorded address'} · basis: ${LAGOS_2011_EXEMPTION_CITATION}`;

    // ── Service facts ──────────────────────────────────────────────────────
    const ntq = input.facts?.noticeToQuit || {};
    const ntqServedKey = ntq.servedDate ? lagosDayKeyOf(ntq.servedDate) : '';
    const ntqServiceConfirmed = ntq.serviceConfirmed === true && !!ntqServedKey;
    const ntqStatedExpiry = ntq.statedExpiryDate ? lagosDayKeyOf(ntq.statedExpiryDate) : '';
    const owner = input.facts?.ownerIntentionNotice || {};
    const ownerServedKey = owner.servedDate ? lagosDayKeyOf(owner.servedDate) : '';
    const ownerServiceConfirmed = owner.serviceConfirmed === true && !!ownerServedKey;

    if (computed) {
        if (!ntqServiceConfirmed) {
            counselConfirmationsRequired.push(
                'Record the ACTUAL service date (and method/proof) of the notice to quit and confirm it — a deadline is never computed from a document creation date, and a generated notice is not proof of service.'
            );
        }
        if (input.counsel?.noticePeriodVerified !== true) {
            counselConfirmationsRequired.push(
                `Confirm the applicable notice period for a ${period} tenancy against the statute (${LAGOS_2011_EXEMPTION_CITATION} for applicability; the encoded ladder: weekly 1 week · monthly 1 month · quarterly 3 months · yearly 6 months).`
            );
        }
    }

    // ── Step 1 — notice to quit expiry ────────────────────────────────────
    const ntqPrerequisites = [
        'The notice must state a period that meets or exceeds the statutory minimum for the tenancy type — a notice that understates the required period is invalid and defeats the recovery action (corpus practice guide).',
    ];
    const ntqMilestone: ProposedMilestone = {
        id: 'notice_to_quit_expiry',
        action: 'Notice to quit expires (the earliest date recovery proceedings may follow)',
        applicableRule: isEncoded && duration
            ? `${noticePeriod.legalSource ?? 'Tenancy Law of Lagos State 2011'} — ${duration.label} for a ${period} tenancy (see s. 13; counsel verifies)`
            : 'Applicable period to be verified — no encoded statute',
        territorialScope,
        triggerEvent: 'Service of the notice to quit on the tenant',
        triggerDate: ntqServiceConfirmed ? ntqServedKey : null,
        countingMethod: null,
        serviceRequirements: SERVICE_REQUIREMENTS_TEXT,
        prerequisites: ntqPrerequisites,
        resultDate: null,
        verified: false,
        provisionalReasons: [],
    };

    if (!computed) {
        ntqMilestone.blockedReason = refusalReasons[0] ?? 'Computation refused.';
        ntqMilestone.provisionalReasons.push('The engine refused to compute — see refusal reasons.');
    } else if (!ntqServiceConfirmed) {
        ntqMilestone.blockedReason =
            'No confirmed service date — a deadline cannot be computed from a document creation date. Record the actual service date and method, and have counsel confirm service, before this expiry is computed.';
    } else {
        const earliest = applyDuration(ntqServedKey, duration!);
        ntqMilestone.countingMethod = ntqStatedExpiry ? 'stated_expiry_in_notice' : duration!.kind === 'days' ? 'calendar_days_first_day_excluded' : 'calendar_months_matching_day';
        if (ntqStatedExpiry) {
            ntqMilestone.resultDate = ntqStatedExpiry;
            if (earliest && compareDayKeys(ntqStatedExpiry, earliest) < 0) {
                ntqMilestone.provisionalReasons.push(
                    `The stated expiry (${ntqStatedExpiry}) is EARLIER than the statutory minimum from the confirmed service date (${earliest}, ${duration!.label}) — the notice may be invalid. Counsel must review before any step relies on this expiry.`
                );
            }
        } else {
            ntqMilestone.resultDate = earliest;
            ntqMilestone.provisionalReasons.push(
                'Computed as the earliest compliant expiry from the confirmed service date; the notice\u2019s stated expiry date should be recorded and validated against it.'
            );
        }
        if (input.counsel?.noticePeriodVerified !== true) {
            ntqMilestone.provisionalReasons.push('The applicable notice period uses the encoded statute figure; counsel has not yet verified it on the record.');
        }
        if (territorial.applicability === 'possible_exclusion') {
            ntqMilestone.provisionalReasons.push('Territorial applicability is flagged (possible exempted-area exclusion) — counsel must confirm before this date is relied on.');
        }
        ntqMilestone.verified = ntqMilestone.provisionalReasons.length === 0;
    }

    // ── Step 2 — owner-intention notice: earliest service date ────────────
    const ownerIntentionServe: ProposedMilestone = {
        id: 'owner_intention_serve_after',
        action: 'Earliest date the notice of the owner\u2019s intention to recover possession may be served',
        applicableRule: OWNER_INTENTION_RULE_TEXT,
        territorialScope,
        triggerEvent: 'Expiry of the notice to quit',
        triggerDate: ntqMilestone.resultDate,
        countingMethod: null,
        serviceRequirements: SERVICE_REQUIREMENTS_TEXT,
        prerequisites: [
            'The notice to quit must have expired first — in the baseline Lagos sequence the seven (7) days\u2019 notice of the owner\u2019s intention to recover possession follows the notice to quit (corpus practice guide).',
            'Not every tenancy follows the same sequence or periods — counsel confirms the applicable process for THIS tenancy before relying on the sequence.',
        ],
        resultDate: ntqMilestone.resultDate,
        verified: false,
        provisionalReasons: [],
    };
    if (!computed) {
        ownerIntentionServe.blockedReason = refusalReasons[0] ?? 'Computation refused.';
    } else if (!ntqMilestone.resultDate) {
        ownerIntentionServe.blockedReason = 'The notice-to-quit expiry is not computable yet (no confirmed service date) — this step\u2019s earliest date cannot be computed.';
    } else {
        ownerIntentionServe.provisionalReasons.push(...(ntqMilestone.verified ? [] : ['The underlying notice-to-quit expiry is provisional — see its reasons.']));
        ownerIntentionServe.verified = ownerIntentionServe.provisionalReasons.length === 0;
    }

    // ── Step 3 — owner-intention notice expiry ────────────────────────────
    const ownerExpiry: ProposedMilestone = {
        id: 'owner_intention_expiry',
        action: 'Notice of the owner\u2019s intention to recover possession expires (seven (7) days)',
        applicableRule: OWNER_INTENTION_RULE_TEXT,
        territorialScope,
        triggerEvent: 'Service of the notice of the owner\u2019s intention to recover possession',
        triggerDate: ownerServiceConfirmed ? ownerServedKey : null,
        countingMethod: ownerServiceConfirmed ? 'calendar_days_first_day_excluded' : null,
        serviceRequirements: SERVICE_REQUIREMENTS_TEXT,
        prerequisites: [
            'Served only after the notice to quit has expired (baseline sequence — counsel confirms for THIS tenancy).',
            'The seven (7) days figure is the encoded framework\u2019s figure for this step; counsel verifies the provision before filing anything that relies on it.',
        ],
        resultDate: null,
        verified: false,
        provisionalReasons: [],
    };
    if (!computed) {
        ownerExpiry.blockedReason = refusalReasons[0] ?? 'Computation refused.';
    } else if (!ownerServiceConfirmed) {
        ownerExpiry.blockedReason =
            'No confirmed service date for the owner\u2019s-intention notice — the 7-day window cannot be computed. Record and confirm the actual service date first; never compute from a document creation date.';
        ownerExpiry.triggerDate = null;
    } else {
        ownerExpiry.resultDate = addCalendarDays(ownerServedKey, 7);
        if (input.counsel?.noticePeriodVerified !== true) {
            ownerExpiry.provisionalReasons.push('The seven (7) days figure and its counting convention await counsel\u2019s verification on the record.');
        }
        if (territorial.applicability === 'possible_exclusion') {
            ownerExpiry.provisionalReasons.push('Territorial applicability is flagged (possible exempted-area exclusion).');
        }
        ownerExpiry.verified = ownerExpiry.provisionalReasons.length === 0;
    }

    // ── Step 4 — court process available ──────────────────────────────────
    const courtAvailable: ProposedMilestone = {
        id: 'court_process_available',
        action: 'Recovery proceedings may be issued (possession follows only from a court order)',
        applicableRule:
            'Tenancy Law of Lagos State 2011 — recovery of premises through the court; self-help ejection is unlawful (corpus practice guide, legal corpus: lagos_tenancy_law_2011)',
        territorialScope,
        triggerEvent: 'Expiry of the notice of the owner\u2019s intention to recover possession',
        triggerDate: ownerExpiry.resultDate,
        countingMethod: null,
        serviceRequirements:
            'Court processes are FILED and SERVED per the applicable court rules — filing and service are court-registry facts recorded by counsel; a generated draft is not proof of filing.',
        prerequisites: [
            'The notice to quit has expired.',
            'The notice of the owner\u2019s intention to recover possession has been served and has expired (baseline sequence — counsel confirms the process for THIS tenancy).',
            'The applicable court and its rules are verified before filing (the recovery action\u2019s forum depends on the premises and the claim).',
        ],
        resultDate: ownerExpiry.resultDate,
        verified: false,
        provisionalReasons: [],
    };
    if (!computed) {
        courtAvailable.blockedReason = refusalReasons[0] ?? 'Computation refused.';
    } else if (!ownerExpiry.resultDate) {
        courtAvailable.blockedReason = 'The owner\u2019s-intention notice expiry is not computable yet — no filing-availability date is offered (never invented).';
    } else {
        courtAvailable.provisionalReasons.push(...(ownerExpiry.verified ? [] : ['The underlying seven (7) days\u2019 expiry is provisional — see its reasons.']));
        courtAvailable.provisionalReasons.push('This date is the EARLIEST the process may issue — it is not a filing deadline; the applicable court rules govern actual timelines and must be verified.');
        courtAvailable.verified = false;
    }

    // ── Sequence honesty ───────────────────────────────────────────────────
    if (computed && ntqServiceConfirmed && ownerServiceConfirmed) {
        const ntqExpiry = ntqMilestone.resultDate;
        if (ntqExpiry && compareDayKeys(ownerServedKey, ntqExpiry) <= 0) {
            sequenceWarnings.push({
                step: 'owner_intention_expiry',
                message: `The recorded owner\u2019s-intention notice (${ownerServedKey}) was served BEFORE the notice to quit\u2019s computed expiry (${ntqExpiry}). Not every tenancy follows the same sequence or periods — verify the actual dates, the tenancy type and the applicable process; the engine does not silently reconcile the conflict.`,
            });
        }
    }

    return {
        computed,
        territorial,
        noticePeriod,
        milestones: [ntqMilestone, ownerIntentionServe, ownerExpiry, courtAvailable],
        refusalReasons,
        counselConfirmationsRequired: [...new Set(counselConfirmationsRequired)],
        sequenceWarnings,
    };
}

// ─── Diary integration ──────────────────────────────────────────────────────

export type DiaryEntryStatus = 'proposed' | 'confirmed' | 'completed' | 'superseded' | 'cancelled' | 'overdue';

export interface DiaryHistoryEntry {
    at: string;
    action: string;
    actor?: string;
    note?: string;
}

export interface DeadlineDiaryEntry {
    id: string;
    step: DeadlineStepId;
    title: string;
    event: string;
    matterId?: string | null;
    packetId?: string | null;
    documentId?: string | null;
    documentName?: string | null;
    proposedDate: string | null;
    confirmedDate: string | null;
    legalBasis: string;
    triggerEvent: string;
    triggerDate: string | null;
    dependencies: string[];
    status: DiaryEntryStatus;
    countingMethod: CountingMethod | null;
    serviceRequirements: string;
    history: DiaryHistoryEntry[];
    createdAt: string;
    supersededBy?: string | null;
    previousCalculation?: { proposedDate: string | null } | null;
}

export interface DiaryBuildOptions {
    matterId?: string | null;
    packetId?: string | null;
    documentId?: string | null;
    documentName?: string | null;
    /** ISO instant or day key marking when the build happened (tests inject). */
    now?: string;
    actor?: string;
}

const STEP_LABELS: Record<DeadlineStepId, string> = {
    notice_to_quit_expiry: 'Notice to quit — expiry',
    owner_intention_serve_after: 'Notice of owner\u2019s intention — earliest service date',
    owner_intention_expiry: 'Notice of owner\u2019s intention — expiry',
    court_process_available: 'Recovery proceedings — earliest issue date',
};

let diarySeq = 0;
const nextDiaryId = (): string => {
    diarySeq += 1;
    return `dl-${Date.now().toString(36)}-${diarySeq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
};

/**
 * Build traceable diary entries from a computed schedule. Only milestones
 * with a computed date produce entries — a blocked step is a counsel item,
 * not a diary date (no invented entries). Every entry carries its source
 * packet, document, triggering event, legal rule and dependency chain.
 */
export function buildDeadlineDiaryEntries(
    result: RecoveryOfPossessionResult,
    opts: DiaryBuildOptions = {}
): DeadlineDiaryEntry[] {
    const nowIso = opts.now ? new Date(opts.now).toISOString() : new Date().toISOString();
    const actor = opts.actor || 'deadline-engine';
    const entries: DeadlineDiaryEntry[] = [];

    const dependencyFor = (step: DeadlineStepId): string[] => {
        switch (step) {
            case 'notice_to_quit_expiry':
                return [];
            case 'owner_intention_serve_after':
                return ['notice_to_quit_expiry'];
            case 'owner_intention_expiry':
                return ['notice_to_quit_expiry', 'owner_intention_serve_after'];
            case 'court_process_available':
                return ['notice_to_quit_expiry', 'owner_intention_serve_after', 'owner_intention_expiry'];
        }
    };

    for (const milestone of result.milestones) {
        if (!milestone.resultDate) continue; // blocked steps never fabricate diary dates
        entries.push({
            id: nextDiaryId(),
            step: milestone.id,
            title: `${STEP_LABELS[milestone.id]}${opts.documentName ? ` — ${opts.documentName}` : ''}`,
            event: milestone.action,
            matterId: opts.matterId ?? null,
            packetId: opts.packetId ?? null,
            documentId: opts.documentId ?? null,
            documentName: opts.documentName ?? null,
            proposedDate: milestone.resultDate,
            confirmedDate: null,
            legalBasis: `${milestone.applicableRule} · territorial scope: ${milestone.territorialScope}`,
            triggerEvent: milestone.triggerEvent,
            triggerDate: milestone.triggerDate,
            dependencies: dependencyFor(milestone.id),
            status: 'proposed',
            countingMethod: milestone.countingMethod,
            serviceRequirements: milestone.serviceRequirements,
            history: [
                {
                    at: nowIso,
                    action: 'proposed',
                    actor,
                    note: milestone.verified
                        ? 'Computed from verified inputs.'
                        : `Provisional: ${milestone.provisionalReasons.join(' ')}`,
                },
            ],
            createdAt: nowIso,
        });
    }
    return entries;
}

/**
 * A proposed entry whose date has passed without confirmation becomes
 * OVERDUE — flagged for counsel, never silently resolved.
 */
export function applyOverdueStatus(entries: readonly DeadlineDiaryEntry[], todayKey: string): DeadlineDiaryEntry[] {
    return entries.map((entry) => {
        if (
            entry.status === 'proposed' &&
            entry.proposedDate &&
            compareDayKeys(entry.proposedDate, todayKey) < 0
        ) {
            return {
                ...entry,
                status: 'overdue' as DiaryEntryStatus,
                history: [
                    ...entry.history,
                    {
                        at: new Date().toISOString(),
                        action: 'overdue',
                        note: `The proposed date (${entry.proposedDate}) has passed without confirmation — counsel decides.`,
                    },
                ],
            };
        }
        return entry;
    });
}

/** Counsel confirms a proposed entry — the ONLY path to 'confirmed'. */
export function confirmDiaryEntry(
    entry: DeadlineDiaryEntry,
    confirmedDate: string | null,
    who: { actor: string; at?: string },
    note?: string
): DeadlineDiaryEntry {
    return {
        ...entry,
        status: 'confirmed',
        confirmedDate: confirmedDate ? lagosDayKeyOf(confirmedDate) : entry.proposedDate,
        history: [
            ...entry.history,
            {
                at: who.at ? new Date(who.at).toISOString() : new Date().toISOString(),
                action: 'confirmed',
                actor: who.actor,
                note: note || `Confirmed by counsel${entry.proposedDate ? ` for ${entry.proposedDate}` : ''}.`,
            },
        ],
    };
}

/** Counsel marks a confirmed milestone as actually completed. */
export function completeDiaryEntry(
    entry: DeadlineDiaryEntry,
    who: { actor: string; at?: string },
    note?: string
): DeadlineDiaryEntry {
    return {
        ...entry,
        status: 'completed',
        history: [
            ...entry.history,
            {
                at: who.at ? new Date(who.at).toISOString() : new Date().toISOString(),
                action: 'completed',
                actor: who.actor,
                note: note || 'Marked completed by counsel — the underlying event actually occurred.',
            },
        ],
    };
}

// ─── Recalculation on upstream change ───────────────────────────────────────

export type UpstreamChange =
    | {
          kind: 'service_date_changed';
          step: 'notice_to_quit' | 'owner_intention_notice';
          newServedDate: string;
          serviceConfirmed?: boolean;
          note?: string;
      }
    | {
          kind: 'service_details_changed';
          step: 'notice_to_quit' | 'owner_intention_notice';
          serviceMethod?: string | null;
          note?: string;
      }
    | { kind: 'territorial_confirmation'; confirmed: boolean; note?: string }
    | { kind: 'tenancy_period_changed'; tenancyPeriod: TenancyPeriod | string; note?: string };

export interface RecalculationNotification {
    type: 'recalculated' | 'preserved_confirmed' | 'blocked' | 'no_change' | 'counsel_attention';
    message: string;
    entryIds: string[];
}

function applyChangeToInput(input: TenancyDeadlineInput, change: UpstreamChange): TenancyDeadlineInput {
    const next: TenancyDeadlineInput = {
        ...input,
        counsel: { ...(input.counsel || {}) },
        facts: {
            noticeToQuit: { ...(input.facts?.noticeToQuit || {}) },
            ownerIntentionNotice: { ...(input.facts?.ownerIntentionNotice || {}) },
        },
    };
    switch (change.kind) {
        case 'service_date_changed': {
            const target = change.step === 'notice_to_quit' ? next.facts!.noticeToQuit! : next.facts!.ownerIntentionNotice!;
            target.servedDate = change.newServedDate;
            target.serviceConfirmed = change.serviceConfirmed !== false;
            break;
        }
        case 'service_details_changed': {
            const target = change.step === 'notice_to_quit' ? next.facts!.noticeToQuit! : next.facts!.ownerIntentionNotice!;
            if (change.serviceMethod !== undefined) target.serviceMethod = change.serviceMethod;
            break;
        }
        case 'territorial_confirmation':
            next.counsel!.territorialExclusionConfirmed = change.confirmed;
            break;
        case 'tenancy_period_changed':
            next.tenancyPeriod = change.tenancyPeriod;
            break;
    }
    return next;
}

function describeChange(change: UpstreamChange): string {
    switch (change.kind) {
        case 'service_date_changed':
            return `Service date changed for the ${change.step === 'notice_to_quit' ? 'notice to quit' : 'owner\u2019s-intention notice'} → ${change.newServedDate}${change.note ? ` (${change.note})` : ''}`;
        case 'service_details_changed':
            return `Service details changed for the ${change.step === 'notice_to_quit' ? 'notice to quit' : 'owner\u2019s-intention notice'}${change.serviceMethod ? ` — method: ${change.serviceMethod}` : ''}${change.note ? ` (${change.note})` : ''}`;
        case 'territorial_confirmation':
            return `Territorial exclusion ${change.confirmed ? 'CONFIRMED by counsel' : 'withdrawn'}${change.note ? ` (${change.note})` : ''}`;
        case 'tenancy_period_changed':
            return `Tenancy period changed → ${String(change.tenancyPeriod)}${change.note ? ` (${change.note})` : ''}`;
    }
}

export interface RecalculationResult {
    entries: DeadlineDiaryEntry[];
    notifications: RecalculationNotification[];
    computed: RecoveryOfPossessionResult;
}

/**
 * Recalculate the schedule when an upstream fact changes (a service date,
 * the service method, a territorial confirmation, the tenancy period).
 *
 * PRESERVATION CONTRACT (pinned by tests):
 *   · CONFIRMED and COMPLETED entries are NEVER overwritten — actual
 *     service and filing records survive every recalculation. When the new
 *     computation would have moved such a date, a 'preserved_confirmed'
 *     notification tells counsel instead.
 *   · PROPOSED and OVERDUE entries for the same step are SUPERSEDED by the
 *     recomputed entry (previous calculation retained on the record).
 *   · CANCELLED entries stay cancelled.
 */
export function recalculateOnUpstreamChange(
    previousEntries: readonly DeadlineDiaryEntry[],
    change: UpstreamChange,
    baseInput: TenancyDeadlineInput,
    opts: DiaryBuildOptions = {}
): RecalculationResult {
    const nowIso = opts.now ? new Date(opts.now).toISOString() : new Date().toISOString();
    const updatedInput = applyChangeToInput(baseInput, change);
    const computed = computeRecoveryOfPossessionDeadlines(updatedInput);
    const fresh = buildDeadlineDiaryEntries(computed, opts);

    const freshByStep = new Map(fresh.map((e) => [e.step, e]));
    const notifications: RecalculationNotification[] = [];
    const changeDescription = describeChange(change);
    const previousList = [...previousEntries];
    const preservedConfirmedIds: string[] = [];
    const recalculatedIds: string[] = [];
    const blockedMessages: string[] = [];

    const kept: DeadlineDiaryEntry[] = [];
    const unchangedIds: string[] = [];
    const consumedSteps = new Set<DeadlineStepId>();

    for (const prev of previousList) {
        if (prev.status === 'confirmed' || prev.status === 'completed') {
            kept.push(prev);
            const freshEntry = freshByStep.get(prev.step);
            if (freshEntry && freshEntry.proposedDate && prev.confirmedDate && freshEntry.proposedDate !== prev.confirmedDate) {
                preservedConfirmedIds.push(prev.id);
            }
            continue; // NEVER overwritten
        }
        if (prev.status === 'cancelled') {
            kept.push(prev);
            continue;
        }
        if (prev.status === 'superseded') {
            kept.push(prev);
            continue;
        }
        // proposed / overdue — three outcomes:
        //  1. The recomputation produced the SAME date → keep the record
        //     untouched (no churn: a service-method detail that moves no
        //     date must not supersede entries or spam counsel).
        //  2. The date moved → supersede + adopt the fresh entry.
        //  3. The step is no longer computable → supersede + a blocked
        //     notification; nothing is fabricated.
        const freshEntry = freshByStep.get(prev.step);
        if (freshEntry && freshEntry.proposedDate && freshEntry.proposedDate === prev.proposedDate) {
            unchangedIds.push(prev.id);
            consumedSteps.add(prev.step); // its fresh counterpart is dropped, not adopted
            kept.push(prev);
            continue;
        }
        const superseded: DeadlineDiaryEntry = {
            ...prev,
            status: 'superseded',
            supersededBy: freshEntry ? freshEntry.id : null,
            previousCalculation: { proposedDate: prev.proposedDate },
            history: [
                ...prev.history,
                {
                    at: nowIso,
                    action: 'superseded',
                    note: `Superseded by recalculation — ${changeDescription}. Previous proposed date preserved: ${prev.proposedDate ?? '(none)'}.`,
                },
            ],
        };
        kept.push(superseded);
        if (freshEntry) {
            kept.push(freshEntry);
            recalculatedIds.push(freshEntry.id);
        } else {
            blockedMessages.push(
                `The ${STEP_LABELS[prev.step]} can no longer be computed from the updated facts: ${computed.refusalReasons[0] || (computed.milestones.find((m) => m.id === prev.step)?.blockedReason || 'computation refused')}.`
            );
        }
    }

    // Fresh entries with no previous counterpart (a newly computable step).
    const freshWithoutPredecessor = fresh.filter((e) => !kept.some((k) => k.id === e.id) && !consumedSteps.has(e.step));
    for (const entry of freshWithoutPredecessor) {
        kept.push(entry);
        recalculatedIds.push(entry.id);
    }

    if (preservedConfirmedIds.length > 0) {
        notifications.push({
            type: 'preserved_confirmed',
            message: `Confirmed historical event(s) preserved untouched after the recalculation (${changeDescription}). Counsel should review whether the change affects them — actual service and filing records are never overwritten.`,
            entryIds: preservedConfirmedIds,
        });
    }
    if (recalculatedIds.length > 0) {
        notifications.push({
            type: 'recalculated',
            message: `Proposed milestone(s) recalculated after the upstream change — ${changeDescription}. Review and confirm the new dates.`,
            entryIds: recalculatedIds,
        });
    }
    for (const message of blockedMessages) {
        notifications.push({ type: 'blocked', message, entryIds: [] });
    }
    for (const warning of computed.sequenceWarnings) {
        notifications.push({ type: 'counsel_attention', message: warning.message, entryIds: [] });
    }
    if (recalculatedIds.length === 0 && preservedConfirmedIds.length === 0 && blockedMessages.length === 0) {
        notifications.push({
            type: 'no_change',
            message: `The recalculation produced the same proposed dates — ${changeDescription}. No entry changed.`,
            entryIds: [],
        });
    }

    // Stable order: previous entries first (superseded/preserved/unchanged),
    // then fresh entries for newly computable steps.
    return {
        entries: [...kept],
        notifications,
        computed,
    };
}
