/**
 * partyLayout — deterministic presentation of caption party groups.
 *
 * One source for the AST parties block and the manual Parties panel. It only
 * decides structure (single / brace / scheduled / representative) from the
 * member count; it never invents legal wording. The "and others" phrase, the
 * schedule heading and the court-specific threshold are DEFERRED-OWNER and
 * render as an explicit [RULE TO BE CONFIRMED] slot until the verified rule
 * pack supplies them.
 */

import type { PartyGroup, PartyLine, RepresentativeSpec } from "./types";
import type { PresentationTreatment } from "../procedural/parties";

export const MAX_BRACE_ROWS = 10;
export const SCHEDULE_THRESHOLD = 40;

export const PARTY_LAYOUT = {
    singleMax: 1,
    braceMax: 15,
    compactMax: 40,
    /** Owner-tunable; the schedule heading itself is DEFERRED-OWNER. */
    scheduleRef: "Schedule 1",
} as const;

/** 1 → 1ST, 2 → 2ND, 3 → 3RD, 4 → 4TH … 101 → 101ST. */
export function ordinalText(n: number): string {
    const s = ["TH", "ST", "ND", "RD"];
    const v = n % 100;
    return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

/** Plural of a rendered role label ("DEFENDANT" → "DEFENDANTS"). */
export function pluralRole(role: string): string {
    const r = (role || "").trim();
    if (!r) return "PARTIES";
    if (r === "PARTY") return "PARTIES";
    if (r === "JUDGMENT CREDITOR") return "JUDGMENT CREDITORS";
    if (r === "JUDGMENT DEBTOR") return "JUDGMENT DEBTORS";
    if (r.endsWith("S")) return r;
    if (r.endsWith("Y")) return `${r.slice(0, -1)}IES`;
    if (/(CH|SH|SS|X|Z)$/.test(r)) return `${r}ES`;
    return `${r}S`;
}

/** The side of a legacy PartyLine that predates the side field. */
export function inferSide(line: PartyLine): "claim" | "defend" {
    if (line.side) return line.side;
    const label = `${line.capacity} ${line.roleLabel || ""}`.toUpperCase();
    if (/(DEFENDANT|RESPONDENT|JUDGMENT DEBTOR|GARNISHEE|TENANT|GRANTEE)/.test(label)) {
        return "defend";
    }
    return "claim";
}

/** "1ST – 5TH DEFENDANTS" from the first/last member ordinals and role. */
export function groupLabel(members: PartyLine[], fallbackSide: "claim" | "defend"): string {
    const first = members[0];
    const last = members[members.length - 1];
    if (!first || !last) return fallbackSide === "defend" ? "DEFENDANTS" : "CLAIMANTS";
    const role = first.roleLabel || (fallbackSide === "defend" ? "DEFENDANT" : "CLAIMANT");
    const firstOrdinal = first.ordinal ?? 1;
    const lastOrdinal = last.ordinal ?? members.length;
    return `${ordinalText(firstOrdinal)} – ${ordinalText(lastOrdinal)} ${pluralRole(role)}`;
}

export interface ComposePartiesOptions {
    /** Map from a member name to its representative specification. */
    representatives?: Record<string, RepresentativeSpec>;
    /** Override a side's group label. */
    labelOverrides?: Partial<Record<"claim" | "defend", string>>;
}

export interface ComposedParties {
    groups: PartyGroup[];
    /** Scheduled groups need a Schedule of Parties page. */
    schedule: PartyGroup[];
}

function buildGroup(
    side: "claim" | "defend",
    members: PartyLine[],
    opts: ComposePartiesOptions,
): PartyGroup {
    const n = members.length;
    const representative = members.length === 1
        ? opts.representatives?.[members[0].name]
        : undefined;

    if (n <= PARTY_LAYOUT.singleMax || representative) {
        return {
            side,
            label: opts.labelOverrides?.[side] || members[0]?.capacity || (side === "defend" ? "DEFENDANT" : "CLAIMANT"),
            members,
            presentation: representative ? "representative" : "single",
            representative,
        };
    }

    if (n > PARTY_LAYOUT.compactMax) {
        // The "and others" wording and the schedule heading are DEFERRED-OWNER.
        const first = members[0];
        return {
            side,
            label: `${first.name} AND [RULE TO BE CONFIRMED: ${n - 1} OTHERS]`,
            members,
            presentation: "scheduled",
            scheduleRef: PARTY_LAYOUT.scheduleRef,
        };
    }

    return {
        side,
        label: opts.labelOverrides?.[side] || groupLabel(members, side),
        members,
        presentation: "brace",
        compact: n > PARTY_LAYOUT.braceMax,
    };
}

/** Compose the two caption sides from rendered party lines. Deterministic,
 *  order-preserving, and pure. */
export function composeParties(
    lines: PartyLine[],
    opts: ComposePartiesOptions = {},
): ComposedParties {
    const bySide = new Map<"claim" | "defend", PartyLine[]>();
    for (const line of lines) {
        const side = inferSide(line);
        const list = bySide.get(side) || [];
        list.push(line);
        bySide.set(side, list);
    }
    const sides: Array<"claim" | "defend"> = ["claim", "defend"];
    const groups: PartyGroup[] = [];
    for (const side of sides) {
        const members = bySide.get(side);
        if (members && members.length) groups.push(buildGroup(side, members, opts));
    }
    // Preserve a stable claim-first order even if the input was reversed.
    groups.sort((a, b) => (a.side === b.side ? 0 : a.side === "claim" ? -1 : 1));
    return { groups, schedule: groups.filter((g) => g.presentation === "scheduled") };
}

/** Treatment wrapper for a representative description (the owner's
 *  typography choice; the wording itself is a slot). */
export function formatRepresentativeDescription(
    spec: RepresentativeSpec,
    treatment: PresentationTreatment = "parenthetical",
): string {
    const text = (spec.description as { text?: string })?.text
        || (spec.description as { label?: string })?.label
        || "[REPRESENTATIVE DESCRIPTION]";
    switch (treatment) {
        case "parenthetical": return `(${text})`;
        case "bracketed": return `[${text}]`;
        case "superscript": return `^${text}`;
        case "subscript": return `~${text}`;
        case "separate-line": return text;
        case "plain":
        default: return text;
    }
}
