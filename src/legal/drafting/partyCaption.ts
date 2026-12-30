/**
 * partyCaption — the ONE deterministic caption composer.
 *
 * Pure: zero DOM, zero randomness, zero legal wording invention. It resolves
 * instrument roles, sides, ordinals, grouping and chunking into a caption
 * model consumed by the AST renderer, the Parties panel and the TipTap nodes.
 * Every designation token comes from designationLexicon.ts; an unknown token
 * becomes [ROLE TO BE CONFIRMED] and a QC error.
 */

import type {
    LegalCapacity,
    PresentationTreatment,
    ProceduralStatus,
} from "../procedural/parties";
import {
    ROLE_TO_BE_CONFIRMED,
    UNVERIFIED_DEFAULTS,
    joinDesignation,
    pluralDesignation,
    pluralToken,
    titleCase,
    token,
} from "./designationLexicon";
import { MAX_BRACE_ROWS, SCHEDULE_THRESHOLD, ordinalText } from "./partyLayout";

export type InstrumentKind =
    | "originating-process"
    | "application-in-suit"
    | "originating-application"
    | "appeal"
    | "cross-appeal"
    | "counterclaim-pleading"
    | "third-party-notice";

export type SuitRole =
    | "claimant"
    | "defendant"
    | "applicant"
    | "respondent"
    | "appellant"
    | "third-party"
    | "interested-party"
    | "petitioner"
    | "judgment-creditor"
    | "judgment-debtor"
    | "landlord"
    | "tenant";

export interface CaptionParty {
    id: string;
    name: string;
    address?: string;
    suitRole: SuitRole;
    applicationRole?: "applicant" | "respondent";
    appealRole?: "appellant" | "respondent" | "cross-appellant" | "cross-respondent";
    counterclaimRole?: "counter-claimant" | "defendant-to-counterclaim";
    status: ProceduralStatus;
    capacity: LegalCapacity | "representative";
    description?: string;
    treatment?: PresentationTreatment;
    setKey?: string;
    setOrder?: number;
    representedBy?: string;
}

export interface CaptionInput {
    instrument: InstrumentKind;
    parties: CaptionParty[];
    showLowerCourtRole?: boolean;
    numbering?: "continuous" | "restart-per-set";
}

export type CaptionSide = "A" | "B" | "C";

export interface CaptionRow {
    name: string;
    address?: string;
    description?: string;
    designation: string;
    ordinal: number | null;
}

export type GroupPresentation = "single" | "brace" | "scheduled" | "representative";

export interface CaptionGroup {
    side: CaptionSide;
    setKey?: string;
    designation: string;
    label: string;
    subLabel?: string;
    rows: CaptionRow[];
    presentation: GroupPresentation;
}

export interface CaptionSection {
    label: string;
    rows: CaptionRow[];
}

export interface CaptionModel {
    instrument: InstrumentKind;
    sides: Record<CaptionSide, CaptionGroup[]>;
    sections: CaptionSection[];
    schedule?: CaptionGroup[];
    errors: string[];
}

const STRUCK: ProceduralStatus[] = ["struck-out", "removed"];
const PROPOSED: ProceduralStatus[] = [
    "proposed",
    "seeking-joinder",
    "sought-to-be-joined",
    "third-party-proposed",
];

function isStruck(p: CaptionParty): boolean {
    return STRUCK.includes(p.status);
}
function isProposed(p: CaptionParty): boolean {
    return PROPOSED.includes(p.status);
}

/** Side A initiates; side B opposes; C is the third-party section. */
function sideFor(p: CaptionParty): CaptionSide {
    if (p.suitRole === "third-party") return "C";
    if (isProposed(p)) return "C";
    switch (p.suitRole) {
        case "defendant":
        case "respondent":
        case "judgment-debtor":
        case "tenant":
            return "B";
        default:
            return "A";
    }
}

/** Composite designation tokens in the fixed order from the brief §3.3. */
export function designationFor(
    p: CaptionParty,
    instrument: InstrumentKind,
    showLowerCourtRole = false,
    side: CaptionSide = "A",
): string {
    const tokens: string[] = [];
    if (showLowerCourtRole) tokens.push(token(p.suitRole));
    switch (instrument) {
        case "application-in-suit":
            tokens.push(token(p.suitRole), token(p.applicationRole));
            break;
        case "appeal":
        case "cross-appeal":
            tokens.push(token(p.appealRole));
            if (instrument === "cross-appeal") {
                tokens.push(token(side === "A" ? "cross-respondent" : "cross-appellant"));
            }
            break;
        case "counterclaim-pleading":
            tokens.push(token(p.suitRole), token(p.counterclaimRole));
            break;
        default:
            tokens.push(token(p.suitRole));
            break;
    }
    const joined = joinDesignation(tokens);
    return joined || ROLE_TO_BE_CONFIRMED;
}

function validate(input: CaptionInput): string[] {
    const errors: string[] = [];
    const seen = new Set<string>();
    for (const p of input.parties) {
        if (!p.name || !p.name.trim()) errors.push(`empty-name:${p.id}`);
        if (seen.has(p.id)) errors.push(`duplicate-id:${p.id}`);
        seen.add(p.id);
        if (p.applicationRole && input.instrument !== "application-in-suit") {
            errors.push(`application-role-on-non-application:${p.id}`);
        }
        if (p.appealRole && input.instrument !== "appeal" && input.instrument !== "cross-appeal") {
            errors.push(`appeal-role-on-non-appeal:${p.id}`);
        }
        if (designationFor(p, input.instrument, false).includes(ROLE_TO_BE_CONFIRMED)) {
            errors.push(`unknown-designation:${p.id}`);
        }
    }
    return errors;
}

interface Member {
    party: CaptionParty;
    side: CaptionSide;
    designation: string;
    ordinal: number | null;
    setKey?: string;
    setOrder?: number;
}

/** Build a plain row from a member. */
function rowOf(m: Member): CaptionRow {
    const description =
        m.party.capacity === "representative"
            ? (m.party.description || UNVERIFIED_DEFAULTS["representative-description"])
            : m.party.description;
    return {
        name: m.party.name,
        address: m.party.address,
        description,
        designation: m.ordinal ? `${ordinalText(m.ordinal)} ${m.designation}` : m.designation,
        ordinal: m.ordinal,
    };
}

/** Group label for a non-set run. */
function runLabel(rows: CaptionRow[], designation: string): string {
    const from = rows[0]?.ordinal ?? 1;
    const to = rows[rows.length - 1]?.ordinal ?? rows.length;
    return `${ordinalText(from)} – ${ordinalText(to)} ${pluralDesignation(designation)}`;
}

/** Group label for a set run. */
function setLabel(setIndex: number, role: string, rows: CaptionRow[]): { label: string; sub: string } {
    const from = rows[0]?.ordinal ?? 1;
    const to = rows[rows.length - 1]?.ordinal ?? rows.length;
    const roleToken = token(role);
    return {
        label: `${ordinalText(setIndex)} SET OF ${pluralToken(roleToken)}`,
        sub: `(${ordinalText(from).toLowerCase()} – ${ordinalText(to).toLowerCase()} ${titleCase(
            pluralToken(roleToken).toLowerCase(),
        )})`,
    };
}

/**
 * Compose a caption. The output is deterministic for the same input; the
 * caller never has to invent a designation. Grouping is by
 * (side, setKey, exact designation), chunked at MAX_BRACE_ROWS.
 */
export function composeCaption(input: CaptionInput): CaptionModel {
    const errors = validate(input);
    const sides: Record<CaptionSide, CaptionGroup[]> = { A: [], B: [], C: [] };
    const sections: CaptionSection[] = [];
    const schedule: CaptionGroup[] = [];

    const active = input.parties.filter((p) => !isStruck(p));
    const substantive = active.filter((p) => !isProposed(p));
    const proposed = active.filter((p) => isProposed(p));

    // The third-party section after the defendants.
    const substantiveC = substantive.filter((p) => sideFor(p) === "C");
    const sidesAB = substantive.filter((p) => sideFor(p) !== "C");

    // Number each side in setOrder then input order.
    const members: Member[] = [];
    for (const side of ["A", "B"] as CaptionSide[]) {
        const onSide = sidesAB
            .map((p, i) => ({ p, i }))
            .filter(({ p }) => sideFor(p) === side)
            .sort((a, b) => (a.p.setOrder ?? 0) - (b.p.setOrder ?? 0) || a.i - b.i)
            .map(({ p }) => p);
        const n = onSide.length;
        onSide.forEach((p, i) => {
            members.push({
                party: p,
                side,
                designation: designationFor(p, input.instrument, !!input.showLowerCourtRole, side),
                ordinal: n === 1 ? null : i + 1,
                setKey: p.setKey,
                setOrder: p.setOrder,
            });
        });
    }

    // Scheduled form: >40 members on one side.
    for (const side of ["A", "B"] as CaptionSide[]) {
        const onSide = members.filter((m) => m.side === side);
        if (onSide.length > SCHEDULE_THRESHOLD) {
            const first = onSide[0];
            const label = `${first.party.name} AND ${UNVERIFIED_DEFAULTS["and-others"]}`;
            sides[side].push({
                side,
                designation: first.designation,
                label,
                rows: [rowOf(first)],
                presentation: "scheduled",
            });
            schedule.push({
                side,
                designation: first.designation,
                label: UNVERIFIED_DEFAULTS.scheduleHeading,
                rows: onSide.map(rowOf),
                presentation: "scheduled",
            });
            // The other side keeps its normal rendering below.
            continue;
        }
    }

    // Group consecutive members with the same (setKey, designation).
    for (const side of ["A", "B"] as CaptionSide[]) {
        const onSide = members.filter((m) => m.side === side);
        if (!onSide.length) continue;
        const scheduledSide =
            onSide.length > SCHEDULE_THRESHOLD;
        if (scheduledSide) continue; // rendered above
        let i = 0;
        while (i < onSide.length) {
            const first = onSide[i];
            let j = i;
            while (
                j + 1 < onSide.length &&
                onSide[j + 1].setKey === first.setKey &&
                onSide[j + 1].designation === first.designation
            ) j++;
            const run = onSide.slice(i, j + 1);
            if (run.length === 1 || first.party.capacity === "representative") {
                const rows = run.map(rowOf);
                sides[side].push({
                    side,
                    setKey: first.setKey,
                    designation: first.designation,
                    label: rows[0]?.designation || first.designation,
                    rows,
                    presentation: first.party.capacity === "representative" ? "representative" : "single",
                });
            } else {
                // Chunk a run at MAX_BRACE_ROWS; a 1-row chunk is a plain row
                // (never a one-row brace). A set label repeats with (CONTD.).
                for (let k = 0; k < run.length; k += MAX_BRACE_ROWS) {
                    const chunk = run.slice(k, k + MAX_BRACE_ROWS);
                    const rows = chunk.map(rowOf);
                    if (chunk.length === 1) {
                        sides[side].push({
                            side,
                            setKey: first.setKey,
                            designation: first.designation,
                            label: rows[0]?.designation || first.designation,
                            rows,
                            presentation: "single",
                        });
                    } else if (first.setKey) {
                        const setIndex = (first.setOrder ?? 1);
                        const { label, sub } = setLabel(setIndex, first.party.suitRole, rows);
                        sides[side].push({
                            side,
                            setKey: first.setKey,
                            designation: first.designation,
                            label,
                            subLabel: k > 0 ? `${sub} (CONTD.)` : sub,
                            rows,
                            presentation: "brace",
                        });
                    } else {
                        sides[side].push({
                            side,
                            designation: first.designation,
                            label: runLabel(rows, first.designation),
                            rows,
                            presentation: "brace",
                        });
                    }
                }
            }
            i = j + 1;
        }
    }

    // Proposed parties go only to labelled sections (never BETWEEN/AND).
    for (const p of proposed) {
        const label =
            p.status === "proposed" || p.status === "sought-to-be-joined"
                ? UNVERIFIED_DEFAULTS["party-seeking-joinder"]
                : UNVERIFIED_DEFAULTS["third-party-section"];
        const designation = `${UNVERIFIED_DEFAULTS.proposedPrefix} ${token(p.suitRole)}`;
        const section = sections.find((s) => s.label === label);
        const row: CaptionRow = {
            name: p.name,
            address: p.address,
            designation,
            ordinal: null,
        };
        if (section) section.rows.push(row);
        else sections.push({ label, rows: [row] });
    }

    // Third parties after the defendants.
    for (const p of substantiveC) {
        const row: CaptionRow = {
            name: p.name,
            address: p.address,
            designation: token("third-party"),
            ordinal: null,
        };
        const label = UNVERIFIED_DEFAULTS["third-party-section"];
        const section = sections.find((s) => s.label === label);
        if (section) section.rows.push(row);
        else sections.push({ label, rows: [row] });
    }

    return { instrument: input.instrument, sides, sections, schedule, errors };
}
