/**
 * tenancyNoticePeriods — the Nigerian notice-to-quit framework, encoded.
 *
 * R40 (owner direction: "anything we say we have on the site, we should
 * have in the app"): the Atrium site says ARIA "applies the law of the
 * state where each property is located — quit notices included." This
 * util is that mechanism for NOTICE PERIODS — the core of every quit
 * notice:
 *
 *   · The GENERAL framework under Nigeria's Recovery of Premises laws
 *     (the pattern virtually all state statutes follow):
 *         weekly tenancy ......... 1 week's notice
 *         monthly tenancy ........ 1 month's notice
 *         quarterly tenancy ...... 3 months' notice
 *         yearly tenancy ......... 6 months' notice
 *   · LAGOS — the Tenancy Law of Lagos State 2011 is fully encoded in
 *     the legal corpus (convex/legalCorpus.ts, lagos_tenancy_law_2011)
 *     and follows the same periods by tenancy cycle (s. 13).
 *   · Every OTHER state/FCT — the general framework applies as the
 *     starting point, and ARIA verifies the current state statute (web
 *     research) before drafting, because state Recovery of Premises
 *     laws carry local variations. This boundary is honest: the app
 *     computes the framework; the AI confirms the statute.
 *
 * TWO TIERS, ONE ENGINE (Skills Upgrade Phase 5, DEF-004):
 *   · noticeToQuitPeriod / noticePeriodForUnit — the drafting-aid tier the
 *     eviction countdown uses: the general framework as a starting point with
 *     verifyStateStatute: true outside the encoded statutes (pinned by
 *     tests/unit/roundR3TruthAlignment.test.ts + scaleAndTenancy.test.ts).
 *   · getTenancyNoticePeriod — the CHAT TOOL tier (get_tenancy_notice_period):
 *     strictly encoded-only. Lagos returns the period WITH its legal source;
 *     every other state and the FCT return "not encoded — requires
 *     verification" — days: null, no period, no provision, nothing
 *     manufactured. Adding a jurisdiction = one row in ENCODED_TENANCY_STATUTES
 *     (plus a row in ENCODED_NOTICE_PERIODS if its periods differ from the
 *     general framework); nothing else changes. The tool surface can never be
 *     more confident than the corpus.
 */

export type TenancyPeriod = 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'at-will';

export interface NoticePeriodResult {
    /** The tenancy cycle the notice must match. */
    tenancyPeriod: TenancyPeriod;
    /** Notice length in days (null for at-will — the court decides). */
    days: number | null;
    /** Human label, e.g. "one (1) month's notice". */
    label: string;
    /** Where this figure comes from. */
    basis: 'general framework' | 'lagos_tenancy_law_2011';
    /** Whether the state's current statute should be verified (always
     *  true outside the encoded statutes — local variations exist). */
    verifyStateStatute: boolean;
}

const GENERAL_FRAMEWORK: Record<Exclude<TenancyPeriod, 'at-will'>, { days: number; label: string }> = {
    weekly: { days: 7, label: 'one (1) week\u2019s notice' },
    monthly: { days: 30, label: 'one (1) month\u2019s notice' },
    quarterly: { days: 91, label: 'three (3) months\u2019 notice' },
    yearly: { days: 182, label: 'six (6) months\u2019 notice' },
};

/** States whose tenancy statutes are encoded in the legal corpus. */
export const ENCODED_TENANCY_STATUTES: Record<string, string> = {
    lagos: 'Tenancy Law of Lagos State 2011 (legal corpus: lagos_tenancy_law_2011)',
};

/** Normalize a free-text state name to a corpus key. */
const stateKey = (state: string) => state.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The notice-to-quit period for a tenancy in a given state.
 *
 * `state` is the state the PROPERTY sits in (e.g. "Lagos", "FCT", "Ogun");
 * `period` is the tenancy cycle. For at-will/no-stipulated-period tenancies
 * the law fixes a short notice appropriate to the payment interval — the
 * caller should ask for the payment interval; we surface that instruction.
 */
export function noticeToQuitPeriod(state: string, period: TenancyPeriod): NoticePeriodResult {
    const encoded = ENCODED_TENANCY_STATUTES[stateKey(state)];
    if (period === 'at-will') {
        return {
            tenancyPeriod: period,
            days: null,
            label: 'a notice appropriate to the payment interval (establish the interval first — a notice that understates the required period is invalid)',
            basis: encoded ? 'lagos_tenancy_law_2011' : 'general framework',
            verifyStateStatute: true,
        };
    }
    const row = GENERAL_FRAMEWORK[period];
    return {
        tenancyPeriod: period,
        days: row.days,
        label: row.label,
        basis: encoded ? 'lagos_tenancy_law_2011' : 'general framework',
        verifyStateStatute: !encoded,
    };
}

/** The general framework as a printable table (ARIA's drafting aid). */
export function noticeFrameworkTable(): string {
    return [
        'Weekly tenancy — one (1) week\u2019s notice',
        'Monthly tenancy — one (1) month\u2019s notice',
        'Quarterly tenancy — three (3) months\u2019 notice',
        'Yearly tenancy — six (6) months\u2019 notice',
        'No stipulated period — the law fixes a notice appropriate to the payment interval; establish the interval before drafting',
    ].join('\n');
}


// ─── Skills Upgrade Phase 5 (DEF-004): the CHAT TOOL tier — encoded-only ────
//
// get_tenancy_notice_period reads THIS function. The founder decision is
// binding: Lagos is the initial encoded jurisdiction — it returns the encoded
// period WITH its legal source; EVERY other state and the FCT explicitly
// return "not encoded — requires verification". The tool NEVER manufactures a
// period or provision: no framework fallback, no model guess, nothing. The
// general framework stays available to the drafting-aid tier above (with its
// verify flag) — the chat tool surface is strictly as confident as the corpus.
//
// Extensibility: encode a new state by adding one row to
// ENCODED_TENANCY_STATUTES (the legal source), and — only if its periods
// differ from the general framework — a row in ENCODED_NOTICE_PERIODS. No
// other change is needed; states absent from the maps stay "not encoded".

/** The exact honest sentence for every jurisdiction outside the corpus. */
export const TENANCY_NOT_ENCODED_MESSAGE =
    'not encoded — requires verification against the state\u2019s Recovery of Premises law';

export interface TenancyNoticeToolResult {
    /** Normalised state key the lookup ran against (e.g. 'lagos', 'fct', 'ogun'). */
    state: string;
    /** True only when the state's statute is encoded in PracticePro's corpus. */
    encoded: boolean;
    /** The explicit status the tool must report ('not_encoded' → verification required). */
    status: 'encoded' | 'not_encoded';
    /** The tenancy cycle the notice must match. */
    tenancyPeriod: TenancyPeriod;
    /** Encoded period in days; null when not encoded or at-will — never a guess. */
    days: number | null;
    /**
     * The label the tool reports verbatim: the encoded period label, the
     * at-will instruction, or — for every unencoded jurisdiction —
     * "not encoded — requires verification".
     */
    label: string;
    /** The encoded legal source (statute + corpus key); null when not encoded. */
    legalSource: string | null;
    /**
     * The full honest note the skill reports: what is encoded and from where,
     * or exactly what must be verified before any notice is drafted or served.
     */
    note: string;
}

/**
 * Per-state period overrides for encoded statutes whose notice ladder differs
 * from the general framework. Lagos follows the general framework (Tenancy Law
 * of Lagos State 2011, s. 13 — weekly 1 week, monthly 1 month, quarterly 3
 * months, yearly 6 months), so the map stays empty today; a state that differs
 * encodes its row here and the tool tier reports exactly that row.
 */
const ENCODED_NOTICE_PERIODS: Record<string, Partial<Record<Exclude<TenancyPeriod, 'at-will'>, { days: number; label: string }>>> = {};

/**
 * The chat-tool entry point (get_tenancy_notice_period). Encoded-only and
 * pure: same state + period ⇒ same honest result, every time.
 *
 * · Lagos (encoded): the period by tenancy cycle with its legal source
 *   (Tenancy Law of Lagos State 2011 — legal corpus: lagos_tenancy_law_2011).
 * · at-will in an encoded state: the law fixes a notice appropriate to the
 *   payment interval — the tool says to establish the interval first; it does
 *   not pick a number.
 * · Every other state AND the FCT: `not encoded — requires verification`,
 *   days: null, legalSource: null — the state's Recovery of Premises law must
 *   be verified before any notice is drafted or served. No period is offered.
 */
export function getTenancyNoticePeriod(stateInput: string, period: TenancyPeriod): TenancyNoticeToolResult {
    const state = stateKey(stateInput || '');
    const legalSource = ENCODED_TENANCY_STATUTES[state] ?? null;

    if (!legalSource) {
        return {
            state,
            encoded: false,
            status: 'not_encoded',
            tenancyPeriod: period,
            days: null,
            label: TENANCY_NOT_ENCODED_MESSAGE,
            legalSource: null,
            note: `Notice periods for ${stateInput ? stateInput.trim() : 'this state'} are ${TENANCY_NOT_ENCODED_MESSAGE}. Do not state, estimate or draft on a period for this jurisdiction from memory — verify the statute (web research on the state's Recovery of Premises law) first and disclose the verification to the user.`,
        };
    }

    if (period === 'at-will') {
        return {
            state,
            encoded: true,
            status: 'encoded',
            tenancyPeriod: period,
            days: null,
            label: 'a notice appropriate to the payment interval (establish the interval first — a notice that understates the required period is invalid)',
            legalSource,
            note: `Encoded statute: ${legalSource}. For an at-will tenancy the statute fixes a notice appropriate to the payment interval — establish the interval before drafting; the engine does not pick a number.`,
        };
    }

    const override = ENCODED_NOTICE_PERIODS[state]?.[period];
    const row = override ?? GENERAL_FRAMEWORK[period];
    return {
        state,
        encoded: true,
        status: 'encoded',
        tenancyPeriod: period,
        days: row.days,
        label: row.label,
        legalSource,
        note: `Encoded statute: ${legalSource}. The tool returns exactly this period and source — no other figure is asserted for this state.`,
    };
}


// ─── R3.2 (truth alignment): ONE framework for drafting AND countdowns ──────
//
// The eviction countdown (evictionTracker.ts) previously kept its own
// divergent table (no weekly case, quarterly = 1 month) while the site
// footnote and THIS util advertise weekly 1 week / quarterly 3 months.
// The countdown now delegates here — single source of truth, matching the
// advertised framework exactly.

/** Normalize a free-text rent frequency to a tenancy period.
 *  'Annually'/'yearly' → yearly · 'Bi-Annually'/'6-month' → quarterly
 *  (a half-year tenancy takes a quarter's notice — the classic rule the
 *  old countdown encoded as "3 months", preserved) · 'Quarterly' →
 *  quarterly · 'Monthly' → monthly · 'Weekly'/'week' → weekly · anything
 *  else → yearly (the default the old code applied, most common in Nigeria). */
export function resolveTenancyPeriod(frequency?: string): TenancyPeriod {
    const f = (frequency || '').toLowerCase().trim();
    if (f.includes('week')) return 'weekly';
    // Half-year cycles (Bi-Annually / 6-month) take a quarter's notice —
    // the classic rule the old countdown encoded as "3 months".
    if (f.includes('bi-annu') || f.includes('biannu') || f.includes('6-month') || f.includes('six month') || f.includes('half')) return 'quarterly';
    if (f.includes('quarter')) return 'quarterly';
    if (f.includes('month')) return 'monthly';
    return 'yearly';
}

/** The 36 states + FCT, for pulling the property's state out of a free-text
 *  address ("No. 20 Westsyde Drive, Ogombo, Ajah, Lagos State" → "Lagos"). */
const NIGERIAN_STATES: string[] = [
    'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
    'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Federal Capital Territory',
    'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara',
    'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers',
    'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
];

/** Extract the Nigerian state from a free-text property address (or '').
 *  Word-boundary matched: 'London' must NOT match Ondo (the substring trap
 *  the R3.2 test caught); 'Ondo State', 'FCT' and full state names do. */
export function extractNigerianState(address?: string): string {
    const a = (address || '');
    if (!a) return '';
    for (const s of NIGERIAN_STATES) {
        const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(a)) {
            return s === 'Federal Capital Territory' ? 'FCT' : s;
        }
    }
    return '';
}

/** The notice period for a unit, from its raw rent frequency + the property
 *  address (state-aware: Lagos cites its encoded statute). This is the ONE
 *  entry point the eviction countdown uses — no divergent second table. */
export function noticePeriodForUnit(state: string, frequency?: string): NoticePeriodResult {
    return noticeToQuitPeriod(state, resolveTenancyPeriod(frequency));
}
