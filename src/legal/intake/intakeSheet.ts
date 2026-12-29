/**
 * intakeSheet — PHASE 2: guided intake from a pasted client narrative.
 *
 * THE MODEL PROPOSES; DETERMINISTIC CODE GROUNDS, VALIDATES AND WRITES.
 *
 * A lawyer pastes a client narrative. The model returns a candidate intake
 * sheet as JSON. Nothing the model returns is trusted: every string is checked
 * against the narrative the user actually typed (and the text the model
 * actually received, which the PII shield may have redacted), every amount
 * against the amounts literally present in the narrative, and every date
 * phrase against the text. Anything that cannot be tied to the source is
 * reported in `ungrounded` and DROPPED from the creation defaults.
 *
 * Pure module: no React, no Convex, unit-testable under Node. Money is integer
 * kobo only — never floats (house rule 3).
 */

import { lagosDayKeyOf } from '../../utils/lagosDate';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface IntakeParty {
    name: string;
    role?: string;
}

export interface IntakeAmount {
    label: string;
    kobo: number;
}

export interface IntakeGap {
    field: string;
    question: string;
    /** The lawyer's answer, once given. Asked ONCE; an answer updates the sheet
     *  and never triggers a model turn. */
    answer?: string;
}

export interface IntakeSheet {
    version: 1;
    clientName: string;
    /** Default "<client> v <first opposing party>", editable. */
    matterTitle: string;
    /** A value from the existing matter enum when it is one; otherwise omitted. */
    practiceArea?: string;
    opposingParties: IntakeParty[];
    /** e.g. vendor, witness — never created as an opposing party. */
    otherParties: { name: string; role: string }[];
    property?: { description: string; location?: string; state?: string };
    /** date as written in the narrative. */
    keyFacts: { text: string; date?: string }[];
    documentsHeld: { name: string; status: 'held' | 'not_held' | 'promised'; note?: string }[];
    amounts: IntakeAmount[];
    /** Present only if the narrative states one. */
    urgency?: { reason: string };
    reliefSought?: string;
    /** dueDate is an ISO day key, only when resolved by code. */
    clientNextStep?: { text: string; dueText?: string; dueDate?: string };
    /** Asked ONCE, on the card. */
    gaps: IntakeGap[];
}

export interface GroundedIntake {
    sheet: IntakeSheet;
    /** Field paths that could not be tied to the narrative (dropped from defaults). */
    ungrounded: string[];
}

export interface IntakeNarrativeDetection {
    isIntake: boolean;
    /** The signal groups that matched — used by tests and telemetry. */
    signals: string[];
}

// ─── Normalisation ───────────────────────────────────────────────────────────

/** Lowercase, keep letters/digits/spaces, collapse runs. Comparisons are
 *  punctuation- and case-insensitive because the model may re-punctuate. */
export function normaliseForMatch(value: string): string {
    return String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

const MASK_TOKENS = [
    '[EMAIL_REDACTED]',
    '[PHONE_REDACTED]',
    '[ID_REDACTED]',
    '[CARD_REDACTED]',
    '[ACCOUNT_REDACTED]',
];

/** True when a value carries a PII-shield mask token — the model never saw the
 *  real value, so it cannot be grounded and must become a gap. */
export function containsShieldMask(value: unknown): boolean {
    const text = String(value ?? '');
    return MASK_TOKENS.some((token) => text.includes(token));
}

// ─── Money (kobo integers only) ──────────────────────────────────────────────

const MAGNITUDE: Record<string, number> = {
    k: 1e3,
    thousand: 1e3,
    m: 1e6,
    mn: 1e6,
    mill: 1e6,
    million: 1e6,
    bn: 1e9,
    billion: 1e9,
};

/** "18 million" → 18_000_000 naira → 1_800_000_000 kobo. */
function toKoboValue(numberText: string, magnitude: string | undefined): number | null {
    const cleaned = String(numberText || '').replace(/[\s,]/g, '');
    const value = Number(cleaned);
    if (!Number.isFinite(value) || value <= 0) return null;
    const factor = magnitude ? MAGNITUDE[String(magnitude).toLowerCase()] : undefined;
    const naira = value * (factor ?? 1);
    // Integer kobo, never a float. Round to kill binary noise from millions.
    return Math.round(naira * 100);
}

/**
 * Every naira amount literally present in the text, in integer kobo.
 * Handles "18 million naira", "N18,000,000", "₦18m", "₦50,000", "3 billion naira".
 * Bare years (2019) and bare counts are NOT amounts: a value must carry the
 * currency symbol or the currency word.
 */
export function parseNairaAmounts(text: string): number[] {
    const out: number[] = [];
    const push = (kobo: number | null) => {
        if (kobo && !out.includes(kobo)) out.push(kobo);
    };

    // Currency SYMBOL prefix: ₦18,000,000 / N18m / ₦50k
    const symbolRe = /(?:₦|\bN)\s*(\d[\d,\s]*\d|\d)\s*(million|mill|mn|billion|bn|thousand|k|m)?\b/gi;
    for (const m of String(text || '').matchAll(symbolRe)) {
        push(toKoboValue(m[1], m[2]));
    }

    // Currency WORD suffix: 18 million naira / 50,000 naira
    const wordRe = /(\d[\d,\s]*\d|\d)\s*(million|mill|mn|billion|bn|thousand|k|m)?\s*naira\b/gi;
    for (const m of String(text || '').matchAll(wordRe)) {
        push(toKoboValue(m[1], m[2]));
    }

    return out;
}

/** Naira from kobo for display — the one place a float is allowed, and only here. */
export function formatKoboAsNaira(kobo: number): string {
    const naira = (Number(kobo) || 0) / 100;
    return `₦${naira.toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
}

// ─── Relative day resolution (Africa/Lagos) ─────────────────────────────────

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * Resolve a relative day phrase to a Lagos day key, or null when unsure.
 *
 * "today" / "tomorrow" / a bare weekday ("Friday morning") resolve; anything
 * vaguer ("next week", "soon") returns null — an invented date is worse than an
 * honest gap. Pure and testable: `nowMs` is always supplied.
 */
export function resolveRelativeDay(phrase: string, nowMs: number): string | null {
    const text = normaliseForMatch(phrase);
    if (!text) return null;

    const todayKey = lagosDayKeyOf(new Date(nowMs));
    if (!todayKey) return null;
    const [y, m, d] = todayKey.split('-').map(Number);
    const base = new Date(Date.UTC(y, m - 1, d));

    const addDays = (n: number) => {
        const next = new Date(base.getTime() + n * 24 * 60 * 60 * 1000);
        return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
    };

    if (/(^|\s)today(\s|$)/.test(text)) return addDays(0);
    if (/(^|\s)tomorrow(\s|$)/.test(text)) return addDays(1);

    // A bare weekday resolves to the coming occurrence (today if it is that day).
    const weekday = WEEKDAYS.find((day) => new RegExp(`(^|\\s)${day}(\\s|$)`).test(text));
    if (weekday) {
        const todayIndex = new Date(`${todayKey}T12:00:00Z`).getUTCDay();
        const target = WEEKDAYS.indexOf(weekday);
        const offset = (target - todayIndex + 7) % 7;
        return addDays(offset);
    }

    // Anything vaguer ("next week", "soon") is never guessed.
    return null;
}

// ─── Detection (regex + counting, no model) ──────────────────────────────────

const PASTED_DOCUMENT_MARKERS = /\b(whereas|this agreement|in the high court|proved and sworn|in the matter of)\b/i;

const SIGNAL_GROUPS: { name: string; re: RegExp }[] = [
    { name: 'first_person_instruction', re: /\b(my name is|i want to brief|i want the firm|i am writing to|our client)\b/i },
    { name: 'money', re: /\b(naira|₦|million|billion|thousand)\b/i },
    { name: 'year_or_date', re: /\b(in\s+)?(19|20)\d{2}\b|\b(last (month|week|year)|today|yesterday|on\s+(mon|tues|wednes|thurs|fri|satur|sun)day)\b/i },
    { name: 'property_or_asset', re: /\b(land|property|plot|flat|house|building|premises|vehicle|asset|title|deed)\b/i },
    { name: 'dispute', re: /\b(claims?|dispute|refused?|owes?|demands?|threaten\w*|trespass\w*|encroach\w*)\b/i },
];

/** Minimum length before a message can plausibly be a client narrative. */
export const MIN_INTAKE_NARRATIVE_CHARS = 400;
/** Minimum distinct signal groups before we treat it as an intake narrative. */
export const MIN_INTAKE_SIGNALS = 3;

/**
 * Is this a client narrative that should produce an intake sheet?
 *
 * False when the thread is ALREADY bound to a matter (intaking a second matter
 * into a bound thread would be absurd), when the text is short, when it reads
 * like a pasted legal instrument, or when fewer than three signal groups match.
 * Pure regex and counting — no model call decides this.
 */
export function detectIntakeNarrative(
    text: string,
    thread: { kind?: string; hasMatter: boolean },
): IntakeNarrativeDetection {
    const body = String(text || '');
    if (thread.hasMatter || thread.kind === 'matter' || thread.kind === 'intake') {
        return { isIntake: false, signals: [] };
    }
    if (PASTED_DOCUMENT_MARKERS.test(body)) return { isIntake: false, signals: [] };
    if (body.trim().length < MIN_INTAKE_NARRATIVE_CHARS) return { isIntake: false, signals: [] };

    const signals = SIGNAL_GROUPS.filter((group) => group.re.test(body)).map((group) => group.name);
    return { isIntake: signals.length >= MIN_INTAKE_SIGNALS, signals };
}

// ─── Grounding ───────────────────────────────────────────────────────────────

const KNOWN_ROOT_KEYS = new Set([
    'clientName', 'matterTitle', 'practiceArea', 'opposingParties', 'otherParties', 'property',
    'keyFacts', 'documentsHeld', 'amounts', 'urgency', 'reliefSought', 'clientNextStep', 'gaps', 'version',
]);

/** Party roles are classifications from a small vocabulary, never free text. */
const ROLE_VOCABULARY = new Set([
    'vendor', 'purchaser', 'buyer', 'seller', 'witness', 'landlord', 'tenant',
    'claimant', 'respondent', 'applicant', 'defendant', 'agent', 'broker',
    'contractor', 'builder', 'banker', 'family', 'other', 'opposing party',
    'third party', 'principal', 'caretaker', 'surveyor',
]);

const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as any) : {});
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Grounding corpus: the narrative the user typed PLUS the text the model
 *  received (the shield may have redacted parts of the original). */
function groundingCorpus(narrative: string, shieldedText?: string): string {
    return `${normaliseForMatch(narrative)} ${normaliseForMatch(shieldedText || '')}`;
}

/**
 * Validate a model-supplied intake sheet against the narrative.
 *
 * Unknown root keys are dropped (and reported). Every extracted string must
 * appear in the narrative (normalised substring); every amount must be one of
 * the amounts literally present; every date phrase must appear in the text.
 * Anything that fails lands in `ungrounded` and is removed from the sheet, so
 * creation defaults can never contain an invention.
 *
 * A value carrying a PII-shield mask token is dropped and becomes a `gaps`
 * entry: the model never saw the real value, so it cannot assert one.
 */
export function groundIntakeSheet(
    narrative: string,
    raw: unknown,
    options: { shieldedText?: string } = {},
): GroundedIntake {
    const ungrounded: string[] = [];
    const input = obj(raw);
    const corpus = groundingCorpus(narrative, options.shieldedText);
    const amountsInNarrative = parseNairaAmounts(narrative);

    const seen = (value: string) => {
        const normalised = normaliseForMatch(value);
        if (!normalised) return false;
        return corpus.includes(normalised);
    };

    // Unknown root keys are rejected, never silently kept.
    for (const key of Object.keys(input)) {
        if (!KNOWN_ROOT_KEYS.has(key)) ungrounded.push(key);
    }

    const takeString = (path: string, value: unknown): string | undefined => {
        const text = str(value);
        if (!text) return undefined;
        if (containsShieldMask(text)) {
            ungrounded.push(path);
            return undefined;
        }
        if (!seen(text)) {
            ungrounded.push(path);
            return undefined;
        }
        return text;
    };

    /**
     * A role is a CLASSIFICATION, not a fact asserted about the world, so it is
     * accepted when it appears in the narrative OR when it is one of a small
     * fixed vocabulary of party roles. A free-text role the model invented is
     * dropped like any other ungrounded value.
     */
    const takeRole = (path: string, value: unknown): string | undefined => {
        const text = str(value);
        if (!text) return undefined;
        if (containsShieldMask(text)) {
            ungrounded.push(path);
            return undefined;
        }
        if (seen(text)) return text;
        if (ROLE_VOCABULARY.has(normaliseForMatch(text))) return text;
        ungrounded.push(path);
        return undefined;
    };

    const clientName = takeString('clientName', input.clientName) || '';
    const practiceArea = takeString('practiceArea', input.practiceArea);

    const opposingParties: IntakeParty[] = [];
    const groundedOpposingNames: string[] = [];
    arr(input.opposingParties).forEach((p, i) => {
        const name = takeString(`opposingParties[${i}].name`, p?.name);
        if (!name) return;
        groundedOpposingNames.push(name);
        const role = takeRole(`opposingParties[${i}].role`, p?.role);
        opposingParties.push({ name, ...(role ? { role } : {}) });
    });

    // The matter TITLE is composed from the parties, so it is grounded when it is
    // quoted in the narrative OR when it is exactly the documented default
    // "<client> v <first opposing party>" built from already-grounded names. A
    // free-text title the model invented is dropped like any other value.
    const defaultTitle = clientName && groundedOpposingNames[0]
        ? `${clientName} v ${groundedOpposingNames[0]}`
        : '';
    const rawTitle = str(input.matterTitle);
    let matterTitle = '';
    if (rawTitle && (seen(rawTitle) || rawTitle === defaultTitle)) {
        matterTitle = rawTitle;
    } else if (defaultTitle) {
        matterTitle = defaultTitle;
    } else if (rawTitle) {
        ungrounded.push('matterTitle');
    }

    const otherParties: { name: string; role: string }[] = [];
    arr(input.otherParties).forEach((p, i) => {
        const name = takeString(`otherParties[${i}].name`, p?.name);
        const role = takeRole(`otherParties[${i}].role`, p?.role) || '';
        if (!name || !role) return;
        otherParties.push({ name, role });
    });

    const rawProperty = obj(input.property);
    const propertyDescription = takeString('property.description', rawProperty.description);
    const propertyLocation = takeString('property.location', rawProperty.location);
    const propertyState = takeString('property.state', rawProperty.state);

    const keyFacts: { text: string; date?: string }[] = [];
    arr(input.keyFacts).forEach((f, i) => {
        const text = takeString(`keyFacts[${i}].text`, f?.text);
        if (!text) return;
        const date = takeString(`keyFacts[${i}].date`, f?.date);
        keyFacts.push({ text, ...(date ? { date } : {}) });
    });

    const DOCUMENT_STATUSES = ['held', 'not_held', 'promised'];
    const documentsHeld: IntakeSheet['documentsHeld'] = [];
    arr(input.documentsHeld).forEach((d, i) => {
        const name = takeString(`documentsHeld[${i}].name`, d?.name);
        if (!name) return;
        const rawStatus = str(d?.status) as IntakeSheet['documentsHeld'][number]['status'];
        const status = DOCUMENT_STATUSES.includes(rawStatus) ? rawStatus : 'held';
        const note = takeString(`documentsHeld[${i}].note`, d?.note);
        documentsHeld.push({ name, status, ...(note ? { note } : {}) });
    });

    const amounts: IntakeAmount[] = [];
    arr(input.amounts).forEach((a, i) => {
        // The LABEL is a display caption for the amount (like a party role), not a
        // fact the narrative must quote. The AMOUNT is what must be grounded.
        const rawLabel = str(a?.label).slice(0, 60);
        if (containsShieldMask(rawLabel)) {
            ungrounded.push(`amounts[${i}].label`);
            return;
        }
        const label = rawLabel || 'Amount';
        const kobo = Number(a?.kobo);
        const koboIsInteger = Number.isInteger(kobo) && kobo > 0;
        if (!koboIsInteger) {
            ungrounded.push(`amounts[${i}]`);
            return;
        }
        // An amount the model invented (never in the narrative) is dropped.
        if (!amountsInNarrative.includes(kobo)) {
            ungrounded.push(`amounts[${i}].kobo`);
            return;
        }
        amounts.push({ label, kobo });
    });

    const urgencyReason = takeString('urgency.reason', obj(input.urgency).reason);
    const reliefSought = takeString('reliefSought', input.reliefSought);

    const rawNext = obj(input.clientNextStep);
    const stepText = takeString('clientNextStep.text', rawNext.text);
    const stepDueText = takeString('clientNextStep.dueText', rawNext.dueText);
    // dueDate is only kept when CODE can resolve it from the narrative text — a
    // model-supplied date is never trusted.
    let stepDueDate: string | undefined;
    if (stepDueText) {
        const resolved = resolveRelativeDay(stepDueText, Date.now());
        if (resolved) stepDueDate = resolved;
        else ungrounded.push('clientNextStep.dueDate');
    }

    const gaps: IntakeGap[] = [];
    const seenQuestions = new Set<string>();
    const addGap = (gap: IntakeGap) => {
        const key = normaliseForMatch(gap.question);
        if (!gap.question || seenQuestions.has(key)) return;
        seenQuestions.add(key);
        gaps.push(gap);
    };
    arr(input.gaps).forEach((g) => {
        const field = str(g?.field);
        const question = str(g?.question);
        if (field && question) addGap({ field, question });
    });

    // A mask the model echoed becomes a gap the USER answers — it can never be
    // grounded, because the model never saw the value.
    collectMaskGaps(input).forEach(addGap);

    const sheet: IntakeSheet = {
        version: 1,
        clientName,
        matterTitle,
        ...(practiceArea ? { practiceArea } : {}),
        opposingParties,
        otherParties,
        ...(propertyDescription || propertyLocation || propertyState
            ? {
                  property: {
                      description: propertyDescription || '',
                      ...(propertyLocation ? { location: propertyLocation } : {}),
                      ...(propertyState ? { state: propertyState } : {}),
                  },
              }
            : {}),
        keyFacts,
        documentsHeld,
        amounts,
        ...(urgencyReason ? { urgency: { reason: urgencyReason } } : {}),
        ...(reliefSought ? { reliefSought } : {}),
        ...(stepText
            ? {
                  clientNextStep: {
                      text: stepText,
                      ...(stepDueText ? { dueText: stepDueText } : {}),
                      ...(stepDueDate ? { dueDate: stepDueDate } : {}),
                  },
              }
            : {}),
        gaps,
    };

    return { sheet, ungrounded: [...new Set(ungrounded)] };
}

/** Paths whose value carried a shield mask token (already dropped by takeString). */
function collectMaskGaps(input: Record<string, any>): IntakeGap[] {
    const out: IntakeGap[] = [];
    const scan = (path: string, value: unknown) => {
        if (typeof value === 'string') {
            if (containsShieldMask(value)) {
                const label = path.replace(/\[\d+\]/g, '').split('.').pop() || path;
                out.push({ field: path, question: `The ${label} was redacted before it reached the model — please type it.` });
            }
            return;
        }
        if (Array.isArray(value)) value.forEach((v, i) => scan(`${path}[${i}]`, v));
        else if (value && typeof value === 'object') {
            for (const k of Object.keys(value)) scan(`${path}.${k}`, (value as Record<string, unknown>)[k]);
        }
    };
    scan('sheet', input);
    return out;
}

// ─── Creation input ─────────────────────────────────────────────────────────

/**
 * Shape a grounded, user-confirmed sheet to the matter create path
 * (`onAddMatter(matter, client)`). Only grounded or user-edited fields are
 * used — this function never invents a value the sheet does not carry.
 *
 * `clientId` is deliberately NOT set here: the confirm hook links the client
 * after it creates or picks the contact, so the two records can never disagree.
 */
export function intakeToMatterInput(sheet: IntakeSheet): Record<string, unknown> {
    const input: Record<string, unknown> = {
        title: String(sheet.matterTitle || '').trim(),
        status: 'Active',
        assignedUsers: [],
    };
    if (sheet.practiceArea) input.type = sheet.practiceArea;
    if (sheet.reliefSought) input.description = sheet.reliefSought;
    const opposing = (sheet.opposingParties || []).map((p) => p.name).filter(Boolean);
    if (opposing.length > 0) input.opposingCounsel = opposing.join(', ');
    return input;
}
