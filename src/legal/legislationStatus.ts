/**
 * legislationStatus — Nigerian legal-source STATUS verification (owner
 * direction, 2026-12-27: "Strengthen ALOA's Nigerian legal-source
 * verification … Distinguish enacted and commenced legislation from
 * proposed bills, pending amendments, policy announcements and repealed
 * legislation").
 *
 * THE RULE THIS MODULE ENFORCES, end to end:
 *   · The Tenancy Law of Lagos State 2011 is the ACTIVE BASELINE where
 *     applicable — enacted and in force; the Lagos State Ministry of
 *     Justice publishes the official text.
 *   · The Lagos State Tenancy and Recovery of Premises Bill 2025 is a
 *     PROPOSED BILL. The Lagos State House of Assembly publishes it as a
 *     DRAFT; media reports of passage (Dec 2026) are NOT authoritative
 *     evidence of enactment — no assent or commencement instrument has
 *     been verified. It is therefore never represented as enacted law,
 *     never silently replaces the 2011 Law, and never grounds a deadline.
 *   · Every significant statutory proposition carries its source and legal
 *     status; unregistered statute-shaped references are FLAGGED for
 *     counsel verification — never guessed, never silently trusted.
 *
 * ANTI-FABRICATION CONTRACT (the house rule, shared with cprWindows.ts and
 * jurisdictionProfiles.ts): a record only claims a status it has evidence
 * for, and every record carries `source` + `verifiedOn`. Anything this
 * module cannot verify returns a verification requirement, not a guess.
 *
 * Pure module: no imports — mirrors the agent-system convention
 * (authority.ts) so it unit-tests without harness setup.
 */

// ─── Status vocabulary ──────────────────────────────────────────────────────

export type LegislationStatus =
    | 'enacted_in_force'
    | 'enactment_unverified'
    | 'proposed_bill'
    | 'pending_amendment'
    | 'policy_announcement'
    | 'repealed'
    | 'status_unverified';

export interface LegislationStatusMeta {
    status: LegislationStatus;
    label: string;
    /** True only when the instrument can ground a drafting position or deadline. */
    usableAsBaseline: boolean;
    /** What counsel must verify before treating the instrument as law. */
    counselNote: string;
}

export const LEGISLATION_STATUS_META: Record<LegislationStatus, LegislationStatusMeta> = {
    enacted_in_force: {
        status: 'enacted_in_force',
        label: 'Enacted and in force',
        usableAsBaseline: true,
        counselNote: 'Verify the current compilation and any amendments before filing.',
    },
    enactment_unverified: {
        status: 'enactment_unverified',
        label: 'Reported enacted — commencement unverified',
        usableAsBaseline: false,
        counselNote: 'Authoritative evidence of enactment AND applicable commencement (gazette/assent) is required before reliance.',
    },
    proposed_bill: {
        status: 'proposed_bill',
        label: 'Proposed bill — NOT enacted law',
        usableAsBaseline: false,
        counselNote: 'A bill is not law until enacted and commenced. Never cite it as an Act/Law in force; verify assent and commencement if counsel believes it has been enacted.',
    },
    pending_amendment: {
        status: 'pending_amendment',
        label: 'Amendment pending — the current text remains the law',
        usableAsBaseline: true,
        counselNote: 'Draft against the law AS IT STANDS; flag that an amendment is pending.',
    },
    policy_announcement: {
        status: 'policy_announcement',
        label: 'Policy announcement — not legislation',
        usableAsBaseline: false,
        counselNote: 'A policy announcement creates no statutory right or obligation.',
    },
    repealed: {
        status: 'repealed',
        label: 'Repealed',
        usableAsBaseline: false,
        counselNote: 'Identify the succeeding legislation before any reliance.',
    },
    status_unverified: {
        status: 'status_unverified',
        label: 'Status unverified',
        usableAsBaseline: false,
        counselNote: 'The legal status of this instrument must be verified against an authoritative source.',
    },
};

// ─── The registry ───────────────────────────────────────────────────────────

export interface LegislationRecord {
    key: string;
    title: string;
    /** Alternative reference shapes the detector matches (case-insensitive). */
    shortRefs: RegExp[];
    status: LegislationStatus;
    jurisdiction: string;
    /** The exact citation text to use when relying on the instrument. */
    citation: string;
    /** The authoritative source the status was verified against. */
    source: string;
    /** ISO date of the verification above. */
    verifiedOn: string;
    /** Whether this instrument is the active baseline for its topic. */
    baseline: boolean;
    /** Statutory scope notes — including territorial limitations. */
    scopeNotes?: string;
}

/** Verified 2026-12-27 against the Lagos State Ministry of Justice official text. */
const TENANCY_LAW_2011: LegislationRecord = {
    key: 'lagos_tenancy_law_2011',
    title: 'Tenancy Law of Lagos State 2011',
    shortRefs: [
        /tenancy\s+law\s+of\s+lagos\s+state/i,
        /lagos\s+state\s+tenancy\s+law/i,
        /tenancy\s+law\b(?=[^.\n]{0,30}\b2011\b)/i,
    ],
    status: 'enacted_in_force',
    jurisdiction: 'Lagos State, Nigeria',
    citation: 'Tenancy Law of Lagos State 2011',
    source: 'Tenancy Law of Lagos State 2011 — official text published by the Lagos State Ministry of Justice (lagosministryofjustice.org); also cited as Tenancy Law No. 14, 2011 (Lagos State).',
    verifiedOn: '2026-12-27',
    baseline: true,
    scopeNotes:
        'Applies in Lagos State EXCEPT the areas exempted by s. 1(3) — Apapa, Ikeja GRA, Ikoyi and Victoria Island — unless the Governor extends the Law to an exempted area by Order published in the State Gazette. See legal/tenancyTerritory.ts.',
};

/**
 * Verified 2026-12-27: the Lagos State House of Assembly hosts this bill as
 * a DRAFT (lagoshouseofassembly.gov.ng); secondary commentary (Legal 500)
 * analyses it as a bill. Media reports (Dec 2026) say the House passed it —
 * those are NOT authoritative evidence of enactment, and no assent or
 * commencement instrument has been verified. Until a gazette establishes
 * enactment AND commencement, this is a proposed bill and is never used.
 */
const TENANCY_BILL_2025: LegislationRecord = {
    key: 'lagos_tenancy_recovery_premises_bill_2025',
    title: 'Lagos State Tenancy and Recovery of Premises Bill 2025',
    shortRefs: [
        /tenancy\s+and\s+recovery\s+of\s+premises\s+bill/i,
        /tenancy\s+(?:and\s+recovery\s+of\s+premises\s+)?bill\s*(?:2025|2026)/i,
        /lagos\s+tenancy\s+bill\s*(?:2025|2026)?/i,
        /tenancy\s+(?:law|act|legislation)\b(?=[^.\n]{0,40}\b(?:2025|2026)\b)/i,
    ],
    status: 'proposed_bill',
    jurisdiction: 'Lagos State, Nigeria',
    citation: 'Lagos State Tenancy and Recovery of Premises Bill 2025 (a bill — not yet enacted law)',
    source: 'Lagos State House of Assembly — the bill is published as a draft (lagoshouseofassembly.gov.ng). No gazette, assent record or commencement order has been verified.',
    verifiedOn: '2026-12-27',
    baseline: false,
    scopeNotes:
        'NOT in force. The Tenancy Law of Lagos State 2011 remains the active baseline wherever it applies. If counsel believes the bill has been enacted, verify the gazette/assent and the commencement date before any reliance.',
};

export const LEGISLATION_REGISTRY: readonly LegislationRecord[] = [
    TENANCY_LAW_2011,
    TENANCY_BILL_2025,
];

export function getLegislationRecord(key: string): LegislationRecord | null {
    return LEGISLATION_REGISTRY.find((r) => r.key === key) ?? null;
}

// ─── Detection ──────────────────────────────────────────────────────────────

export interface LegislationReferenceHit {
    /** The matched text. */
    text: string;
    /** The registry record when the reference maps to one; null = unregistered. */
    record: LegislationRecord | null;
}

/** "Law language" — the words that treat an instrument as enacted law. */
const LAW_LANGUAGE_RE = /\b(?:enacted|passed\s+into\s+law|now\s+(?:in\s+force|law)|in\s+force|commenced?|has\s+come\s+into\s+force|pursuant\s+to|by\s+virtue\s+of|under\s+(?:the\s+)?(?:new|amended))\b/i;

/**
 * Detect legislation references in free text (a draft, a chat message, a
 * packet's legalRequirements). Statute-shaped references that map to no
 * registry record come back with `record: null` so the caller can flag
 * them for counsel verification — the module never invents their status.
 */
export function detectLegislationReferences(text: string): LegislationReferenceHit[] {
    const source = String(text || '');
    if (!source) return [];
    const hits: LegislationReferenceHit[] = [];
    const seen = new Set<string>();

    // Registered instruments first (so "Tenancy Law of Lagos State 2011"
    // never trips the bill patterns' year-proximity rule).
    for (const record of LEGISLATION_REGISTRY) {
        for (const re of record.shortRefs) {
            const m = source.match(re);
            if (m && !seen.has(m[0].toLowerCase())) {
                seen.add(m[0].toLowerCase());
                hits.push({ text: m[0], record });
            }
        }
    }

    // Statute-shaped references that the registry does not know.
    const unknownShapes = [
        /\b[A-Z][A-Za-z'’()\- ]{2,60}\s+(?:Act|Law|Decree|Edict)\s+(?:No\.?\s*\d+[A-Za-z]?\s*,?\s*)?(?:of\s+)?((?:19|20)\d{2})\b/g,
        /\b(?:Cap\.?\s*[A-Z]\d*)\b[^\n.]{0,60}\b(?:Act|Law)\b/g,
    ];
    for (const re of unknownShapes) {
        for (const m of source.match(re) || []) {
            const key = m.toLowerCase();
            // Skip fragments already claimed by a registered instrument.
            if (seen.has(key) || hits.some((h) => h.record && h.text.toLowerCase().includes(key))) continue;
            seen.add(key);
            hits.push({ text: m, record: null });
        }
    }
    return hits;
}

// ─── Audit ──────────────────────────────────────────────────────────────────

export type LegislationAuditFlagType =
    | 'proposed_represented_as_law'
    | 'proposed_used_instead_of_baseline'
    | 'unregistered_statutory_reference'
    | 'repealed_or_unverified_basis';

export interface LegislationAuditFlag {
    type: LegislationAuditFlagType;
    /** Human-facing message for counsel — includes the verification ask. */
    message: string;
    requiresCounselVerification: true;
    /** The registry key involved, when the flag is about a known instrument. */
    recordKey?: string;
}

export interface LegislationAuditResult {
    references: LegislationReferenceHit[];
    flags: LegislationAuditFlag[];
    /** True when the text's statutory basis for the tenancy topic is the verified baseline. */
    baselineIntact: boolean;
}

const TENANCY_TOPIC_HINT_RE = /tenancy|tenant|landlord|premises|quit\s+notice|recover(y)?\s+of\s+possession|recovery\s+of\s+premises/i;

/**
 * Audit a piece of legal writing / instruction for legislation-status risk:
 *  1. A PROPOSED BILL being represented as enacted law (law language in the
 *     same sentence region as the bill reference) → hard flag.
 *  2. A proposed bill standing in where the baseline statute should be
 *     (tenancy topic + bill referenced + baseline Law absent) → flag.
 *  3. Statute-shaped references unknown to the registry → verification flag.
 *  4. Any reliance on a repealed/unverified instrument → flag.
 */
export function auditLegislationReferences(text: string): LegislationAuditResult {
    const references = detectLegislationReferences(text);
    const flags: LegislationAuditFlag[] = [];
    const onTenancyTopic = TENANCY_TOPIC_HINT_RE.test(String(text || ''));

    const billHit = references.find((h) => h.record?.status === 'proposed_bill');
    const baselineHit = references.find((h) => h.record?.baseline === true);

    if (billHit) {
        // Law language near the bill reference?
        const idx = String(text).toLowerCase().indexOf(billHit.text.toLowerCase());
        const window = String(text).slice(Math.max(0, idx - 220), idx + billHit.text.length + 320);
        if (LAW_LANGUAGE_RE.test(window)) {
            flags.push({
                type: 'proposed_represented_as_law',
                message: `"${billHit.text.trim()}" is being treated as enacted law. Verification to date: the Lagos State House of Assembly publishes it as a DRAFT bill; no assent or commencement instrument has been verified (checked ${TENANCY_BILL_2025.verifiedOn}). The Tenancy Law of Lagos State 2011 remains the active baseline where it applies. Counsel must verify enactment and commencement from an authoritative source before the bill is cited as law.`,
                requiresCounselVerification: true,
                recordKey: TENANCY_BILL_2025.key,
            });
        }
        if (onTenancyTopic && !baselineHit) {
            flags.push({
                type: 'proposed_used_instead_of_baseline',
                message: `This text rests its tenancy position on "${billHit.text.trim()}" — a proposed bill — without referencing the enacted baseline (Tenancy Law of Lagos State 2011, verified in force). A bill is never silently substituted for an enacted statute; confirm the 2011 Law's applicability (including the s. 1(3) exempted areas) and use it as the baseline unless counsel verifies the bill's enactment and commencement.`,
                requiresCounselVerification: true,
                recordKey: TENANCY_BILL_2025.key,
            });
        }
    }

    for (const hit of references) {
        if (hit.record === null) {
            flags.push({
                type: 'unregistered_statutory_reference',
                message: `"${hit.text.trim()}" is not in the verified legislation registry — its enactment status and current text must be verified from an authoritative source before this proposition is relied on. Do not state section numbers or figures for it from memory.`,
                requiresCounselVerification: true,
            });
        } else if (hit.record.status === 'repealed' || hit.record.status === 'status_unverified') {
            flags.push({
                type: 'repealed_or_unverified_basis',
                message: `"${hit.record.title}" carries status "${LEGISLATION_STATUS_META[hit.record.status].label}" — verify before reliance: ${LEGISLATION_STATUS_META[hit.record.status].counselNote}`,
                requiresCounselVerification: true,
                recordKey: hit.record.key,
            });
        }
    }

    return {
        references,
        flags,
        baselineIntact: !flags.some((f) => f.type === 'proposed_represented_as_law' || f.type === 'proposed_used_instead_of_baseline'),
    };
}

// ─── Baseline resolution ────────────────────────────────────────────────────

export interface BaselineResolution {
    /** The active baseline record — present only when one is verified. */
    record: LegislationRecord | null;
    /** Why no baseline is available (when record is null). */
    blockedReason?: string;
    /** What counsel must verify (always populated for usable baselines too). */
    counselNote: string;
}

/**
 * The active baseline for the Nigerian tenancy topic. HARD RULE: a proposed
 * bill is never returned as a baseline — the enacted statute wins, and a
 * bill-only request is BLOCKED with a verification requirement.
 */
export function activeBaselineForTenancy(state?: string): BaselineResolution {
    const baseline = TENANCY_LAW_2011;
    const s = String(state || '').trim().toLowerCase().replace(/\s+state$/, '');
    const isLagos = s === 'lagos' || s === 'ng-la';
    if (!isLagos && s) {
        return {
            record: null,
            blockedReason: `"${state}" is outside the Tenancy Law of Lagos State 2011's jurisdiction. The state's own Recovery of Premises / tenancy statute must be verified before any period or deadline is computed — never filled from memory.`,
            counselNote: 'Verify the applicable state statute from an authoritative source.',
        };
    }
    return {
        record: baseline,
        counselNote: LEGISLATION_STATUS_META[baseline.status].counselNote,
    };
}

/**
 * Guard for deadline computation: assert the proposition's legislative basis
 * is a usable baseline. Returns null when OK, or the refusal reason.
 */
export function refuseUnsupportedBasis(records: readonly (LegislationRecord | null)[]): string | null {
    for (const record of records) {
        if (!record) continue;
        const meta = LEGISLATION_STATUS_META[record.status];
        if (!meta.usableAsBaseline) {
            return `"${record.title}" has status "${meta.label}" and cannot ground a deadline or drafting position. ${meta.counselNote}`;
        }
    }
    return null;
}
