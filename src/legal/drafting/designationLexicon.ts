/**
 * designationLexicon — the ONLY source of caption designation tokens.
 *
 * A designation string is a `/`-joined list of tokens from this file. A role
 * with no entry renders as [ROLE TO BE CONFIRMED] and raises a QC error; it
 * is never guessed. The "and others", joinder-order, representative and
 * third-party section wording are UNVERIFIED-DEFAULT entries for the owner to
 * approve; they render as explicit placeholders and are listed in the report.
 */

export const DESIGNATION_TOKENS: Record<string, string> = {
    claimant: "CLAIMANT",
    defendant: "DEFENDANT",
    applicant: "APPLICANT",
    respondent: "RESPONDENT",
    appellant: "APPELLANT",
    "cross-appellant": "CROSS-APPELLANT",
    "cross-respondent": "CROSS-RESPONDENT",
    "third-party": "THIRD PARTY",
    "interested-party": "INTERESTED PARTY",
    petitioner: "PETITIONER",
    "judgment-creditor": "JUDGMENT CREDITOR",
    "judgment-debtor": "JUDGMENT DEBTOR",
    landlord: "LANDLORD",
    tenant: "TENANT",
    "counter-claimant": "COUNTER-CLAIMANT",
    "defendant-to-counterclaim": "DEFENDANT TO THE COUNTERCLAIM",
};

export const ROLE_TO_BE_CONFIRMED = "[ROLE TO BE CONFIRMED]";

/** DEFERRED-OWNER / UNVERIFIED-DEFAULT wording; the caption never prints notes. */
export const UNVERIFIED_DEFAULTS = {
    "and-others": "AND [N-1] OTHERS",
    "joinder-order-wording": "[JOINDER ORDER WORDING]",
    "representative-description": "[REPRESENTATIVE DESCRIPTION]",
    "third-party-section": "THIRD PARTY",
    "party-seeking-joinder": "PARTY SEEKING TO BE JOINED",
    proposedPrefix: "PROPOSED",
    scheduleHeading: "SCHEDULE OF PARTIES",
} as const;

export function token(role: string | undefined | null): string {
    if (!role) return ROLE_TO_BE_CONFIRMED;
    return DESIGNATION_TOKENS[role] || ROLE_TO_BE_CONFIRMED;
}

/** Pluralise one token: "DEFENDANT" → "DEFENDANTS", "CROSS-RESPONDENT" →
 *  "CROSS-RESPONDENTS", "THIRD PARTY" → "THIRD PARTIES". */
export function pluralToken(tok: string): string {
    if (tok === ROLE_TO_BE_CONFIRMED) return tok;
    if (tok === "THIRD PARTY") return "THIRD PARTIES";
    if (tok === "INTERESTED PARTY") return "INTERESTED PARTIES";
    if (tok === "DEFENDANT TO THE COUNTERCLAIM") return "DEFENDANTS TO THE COUNTERCLAIM";
    if (tok.endsWith("PARTY")) return `${tok.slice(0, -4)}PARTIES`;
    if (tok.endsWith("S")) return tok;
    if (tok.endsWith("Y")) return `${tok.slice(0, -1)}IES`;
    if (/(CH|SH|SS|X|Z)$/.test(tok)) return `${tok}ES`;
    return `${tok}S`;
}

/** Join designation tokens with "/" (no spaces around the slash). */
export function joinDesignation(tokens: string[]): string {
    return tokens.filter(Boolean).join("/");
}

/** Pluralise a whole "/"-joined designation, token by token. */
export function pluralDesignation(designation: string): string {
    return designation.split("/").map(pluralToken).join("/");
}

/** Title case for the set sub-label ("1st – 3rd Claimants"). */
export function titleCase(text: string): string {
    return text
        .toLowerCase()
        .split(" ")
        .map((w) => (w ? `${w[0].toUpperCase()}${w.slice(1)}` : w))
        .join(" ");
}
