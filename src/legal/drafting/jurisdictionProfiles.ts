/**
 * legal/drafting/jurisdictionProfiles.ts — JurisdictionProfile configs for
 * the Voice → DraftPro pipeline (owner spec 2026-11-19, §6.1).
 *
 * These are CONFIG, not prompt text: templates read structure (headings,
 * enabling rules, notice-period tables, frontloading requirements, brief
 * headings) from here, so the LLM never decides court furniture.
 *
 * ANTI-FABRICATION CONTRACT (spec §6.1 + §0.5): every populated rule
 * reference carries `verifyBy: "counsel"` and an EMPTY `lastReviewed` —
 * the lawyer must verify each reference before filing. Lagos High Court,
 * Court of Appeal, Supreme Court, Federal High Court, FCT High Court and
 * NICN ship populated; only the generic default remains a stub. NICN
 * (2026-12-17) is populated at the DOCUMENT level (the NICN (Civil
 * Procedure) Rules 2017, verified in force) — its interlocutory order is
 * cited generically pending counsel verification of the order number, and
 * unverifiable furniture (garnishee order, statutory-notice tables) stays
 * NULL so hydration renders placeholders, never guesses.
 *
 * Pure data + pure functions; zero imports besides ./types.
 */

import type { JurisdictionProfile, RuleReference, TenancyType } from "./types";

/** Shorthand for an unverified-but-populated rule reference. */
function rule(text: string): RuleReference {
  return { text, verifyBy: "counsel", lastReviewed: "" };
}

/** A stub rule reference (court not yet populated). */
const STUB_RULE = rule("[RULE REFERENCE TO BE VERIFIED FOR THIS COURT]");

// ─── Lagos High Court (populated) ───────────────────────────────────────────

export const LAGOS_HIGH_COURT: JurisdictionProfile = {
  key: "lagos_high_court",
  label: "High Court of Lagos State",
  headingTemplates: [
    "IN THE HIGH COURT OF LAGOS STATE",
    "IN THE {{DIVISION}} JUDICIAL DIVISION",
    "HOLDEN AT {{LOCATION}}",
  ],
  motionEnablingRule: rule("Order 29 of the High Court of Lagos State (Civil Procedure) Rules 2019"),
  inherentJurisdictionClause: rule(
    "the inherent jurisdiction of this Honourable Court"
  ),
  frepRules: rule(
    "the Fundamental Rights (Enforcement Procedure) Rules 2009"
  ),
  garnisheeProvisions: rule(
    "Order 77 of the High Court of Lagos State (Civil Procedure) Rules 2019 and Section 83(1) of the Sheriff and Civil Process Act"
  ),
  noticePeriodDays: {
    fixed_term: 0, // expires by effluxion of time — no notice required
    weekly: 7,
    monthly: 30,
    quarterly: 90,
    half_yearly: 90,
    yearly: 180,
    at_will: 7,
    // unknown → placeholder (computed at hydration)
  },
  noticePeriodRule: rule(
    "Section 13 of the Tenancy Law of Lagos State 2011 and Section 7 of the Recovery of Premises Act (as applicable)"
  ),
  frontloading: {
    required: true,
    accompanyingDocuments: [
      "witness_statement_on_oath",
      "list_of_witnesses",
      "list_of_documents",
    ],
    rule: rule(
      "Order 3 Rule 2 of the High Court of Lagos State (Civil Procedure) Rules 2019 (frontloading of accompanying processes)"
    ),
  },
  addressHeadings: [
    "1.0 INTRODUCTION",
    "2.0 BRIEF STATEMENT OF FACTS",
    "3.0 ISSUE(S) FOR DETERMINATION",
    "4.0 LEGAL ARGUMENT",
    "5.0 CONCLUSION",
  ],
  briefHeadings: [
    "1.0 INTRODUCTION",
    "2.0 STATEMENT OF FACTS",
    "3.0 ISSUES FOR DETERMINATION",
    "4.0 ARGUMENT OF ISSUES",
    "5.0 CONCLUSION",
    "6.0 LIST OF AUTHORITIES",
  ],
  defaultLocation: "Ikeja",
  // WRIT FIGURES — verified 2026-12-29 against the High Court of Lagos State
  // (Civil Procedure) Rules 2019 (in force 31 January 2019; they amend the
  // 2012 Rules): Legal 500 Nigeria Litigation guide — "a Defendant has
  // forty-two (42) days after being served with the claim"; "the writ of
  // summons is to be served within six months from the date of the issuance
  // and ... may be renewed for a further three months on not more than two
  // occasions. No writ can be valid for more than twelve months from the date
  // of first issuance." The 2019 order/rule NUMBERS were not obtainable —
  // the template cites the Rules by title only (no number from memory).
  writAppearanceDays: 42,
  writValidityMonths: 6,
  writRenewalMonths: 3,
  writMaxValidityMonths: 12,
  writRulesCitation: "High Court of Lagos State (Civil Procedure) Rules 2019",
};

// ─── Court of Appeal (populated) ────────────────────────────────────────────

export const COURT_OF_APPEAL: JurisdictionProfile = {
  key: "court_of_appeal",
  label: "Court of Appeal of Nigeria",
  headingTemplates: [
    "IN THE COURT OF APPEAL OF NIGERIA",
    "IN THE {{DIVISION}} JUDICIAL DIVISION",
    "HOLDEN AT {{LOCATION}}",
  ],
  motionEnablingRule: rule(
    "Order 6 of the Court of Appeal Rules 2021"
  ),
  inherentJurisdictionClause: rule(
    "the inherent powers of this Honourable Court"
  ),
  frepRules: null,
  garnisheeProvisions: null,
  noticePeriodDays: {},
  noticePeriodRule: null,
  frontloading: { required: false, accompanyingDocuments: [], rule: null },
  addressHeadings: [
    "1.0 INTRODUCTION",
    "2.0 BRIEF STATEMENT OF FACTS",
    "3.0 ISSUE(S) FOR DETERMINATION",
    "4.0 LEGAL ARGUMENT",
    "5.0 CONCLUSION",
  ],
  briefHeadings: [
    "1.0 INTRODUCTION",
    "2.0 STATEMENT OF FACTS",
    "3.0 ISSUES FOR DETERMINATION",
    "4.0 ARGUMENT OF ISSUES",
    "5.0 CONCLUSION",
    "6.0 LIST OF AUTHORITIES",
  ],
  defaultLocation: "Lagos",
};

// ─── Supreme Court (populated) ──────────────────────────────────────────────

export const SUPREME_COURT: JurisdictionProfile = {
  key: "supreme_court",
  label: "Supreme Court of Nigeria",
  headingTemplates: [
    "IN THE SUPREME COURT OF NIGERIA",
    "HOLDEN AT {{LOCATION}}",
  ],
  motionEnablingRule: rule("the Supreme Court Rules 2023"),
  inherentJurisdictionClause: rule(
    "the inherent powers of this Honourable Court"
  ),
  frepRules: null,
  garnisheeProvisions: null,
  noticePeriodDays: {},
  noticePeriodRule: null,
  frontloading: { required: false, accompanyingDocuments: [], rule: null },
  addressHeadings: [
    "1.0 INTRODUCTION",
    "2.0 BRIEF STATEMENT OF FACTS",
    "3.0 ISSUE(S) FOR DETERMINATION",
    "4.0 LEGAL ARGUMENT",
    "5.0 CONCLUSION",
  ],
  briefHeadings: [
    "1.0 INTRODUCTION",
    "2.0 STATEMENT OF FACTS",
    "3.0 ISSUES FOR DETERMINATION",
    "4.0 ARGUMENT OF ISSUES",
    "5.0 CONCLUSION",
    "6.0 LIST OF AUTHORITIES",
  ],
  defaultLocation: "Abuja",
};

// ─── Federal High Court (populated 2026-11-22 — verified citations) ────────
// Defence/appearance windows live in legal/cprWindows.ts (the deadlines
// engine); this profile carries the caption + motion/frontloading furniture.

export const FEDERAL_HIGH_COURT: JurisdictionProfile = {
  key: "federal_high_court",
  label: "Federal High Court of Nigeria",
  headingTemplates: [
    "IN THE FEDERAL HIGH COURT OF NIGERIA",
    "IN THE {{DIVISION}} JUDICIAL DIVISION",
    "HOLDEN AT {{LOCATION}}",
  ],
  // The enabling rule for interlocutory applications is cited generically
  // (order-level citation pending counsel verification) — never invented.
  motionEnablingRule: rule(
    "Order 26 of the Federal High Court (Civil Procedure) Rules 2019 (interlocutory applications)"
  ),
  inherentJurisdictionClause: rule(
    "the inherent jurisdiction of this Honourable Court"
  ),
  frepRules: rule(
    "the Fundamental Rights (Enforcement Procedure) Rules 2009"
  ),
  garnisheeProvisions: rule(
    "Section 83 of the Sheriff and Civil Process Act and the Federal High Court (Civil Procedure) Rules 2019"
  ),
  noticePeriodDays: {},
  noticePeriodRule: null,
  frontloading: {
    required: true,
    accompanyingDocuments: [
      "witness_statement_on_oath",
      "list_of_witnesses",
      "list_of_documents",
    ],
    rule: rule(
      "Order 3 Rule 3(1) of the Federal High Court (Civil Procedure) Rules 2019 (frontloading of accompanying processes)"
    ),
  },
  addressHeadings: LAGOS_HIGH_COURT.addressHeadings,
  briefHeadings: LAGOS_HIGH_COURT.briefHeadings,
  defaultLocation: "Lagos",
};

// ─── FCT High Court (populated 2026-11-22 — verified citations) ─────────────
// The FCT High Court (Civil Procedure) Rules 2025 superseded the 2018 Rules
// (in force since early 2025); the 21-day appearance window under the 2025
// Rules (Order 11 Rule 1) is encoded in legal/cprWindows.ts.

export const FCT_HIGH_COURT: JurisdictionProfile = {
  key: "fct_high_court",
  label: "High Court of the Federal Capital Territory",
  headingTemplates: [
    "IN THE HIGH COURT OF THE FEDERAL CAPITAL TERRITORY, ABUJA",
    "IN THE {{DIVISION}} JUDICIAL DIVISION",
    "HOLDEN AT {{LOCATION}}",
  ],
  motionEnablingRule: rule(
    "the High Court of the Federal Capital Territory (Civil Procedure) Rules 2025"
  ),
  inherentJurisdictionClause: rule(
    "the inherent jurisdiction of this Honourable Court"
  ),
  frepRules: rule(
    "the Fundamental Rights (Enforcement Procedure) Rules 2009"
  ),
  garnisheeProvisions: rule(
    "Section 83 of the Sheriff and Civil Process Act and the High Court of the Federal Capital Territory (Civil Procedure) Rules 2025"
  ),
  noticePeriodDays: {},
  noticePeriodRule: null,
  frontloading: {
    required: true,
    accompanyingDocuments: [
      "witness_statement_on_oath",
      "list_of_witnesses",
      "list_of_documents",
    ],
    rule: rule(
      "the frontloading provisions of the High Court of the Federal Capital Territory (Civil Procedure) Rules 2025"
    ),
  },
  addressHeadings: LAGOS_HIGH_COURT.addressHeadings,
  briefHeadings: LAGOS_HIGH_COURT.briefHeadings,
  defaultLocation: "Abuja",
};

// ─── Stubs (DEFERRED — full population needs counsel-verified rules) ────────

function stub(key: string, label: string, location: string): JurisdictionProfile {
  return {
    key,
    label,
    headingTemplates: ["IN THE {{DIVISION}}", "HOLDEN AT {{LOCATION}}"],
    motionEnablingRule: STUB_RULE,
    inherentJurisdictionClause: STUB_RULE,
    frepRules: null,
    garnisheeProvisions: null,
    noticePeriodDays: {},
    noticePeriodRule: null,
    frontloading: { required: false, accompanyingDocuments: [], rule: null },
    addressHeadings: LAGOS_HIGH_COURT.addressHeadings,
    briefHeadings: LAGOS_HIGH_COURT.briefHeadings,
    defaultLocation: location,
  };
}

// ─── NICN (populated 2026-12-17 — document-level citations) ─────────────────
// VERIFIED for these facts: the National Industrial Court of Nigeria (Civil
// Procedure) Rules 2017 are in force (they replaced the 2007 Rules); the
// court conducts business in judicial DIVISIONS (Order 2 — "Where any suit
// is commenced in the wrong judicial Division…" (NICN (CP) Rules 2017));
// the FREP Rules 2009 govern fundamental-rights enforcement. NOT VERIFIED
// and therefore deliberately absent: the 2017 Rules' order number for
// interlocutory applications (the 2007 Rules' Order 11 does not carry
// over), any originating-process frontloading order, and the court's
// garnishee procedure — each stays null/generic so the template renders a
// placeholder the lawyer fills, exactly like the Court of Appeal profile.

export const NICN: JurisdictionProfile = {
  key: "nicn",
  label: "National Industrial Court of Nigeria",
  headingTemplates: [
    "IN THE NATIONAL INDUSTRIAL COURT OF NIGERIA",
    "IN THE {{DIVISION}} JUDICIAL DIVISION",
    "HOLDEN AT {{LOCATION}}",
  ],
  // Order-level citation pending counsel verification — cited at the
  // document level, never invented (the FHC-population precedent).
  motionEnablingRule: rule(
    "the National Industrial Court of Nigeria (Civil Procedure) Rules 2017 (interlocutory applications)"
  ),
  inherentJurisdictionClause: rule(
    "the inherent jurisdiction of this Honourable Court"
  ),
  frepRules: rule(
    "the Fundamental Rights (Enforcement Procedure) Rules 2009"
  ),
  garnisheeProvisions: null,
  noticePeriodDays: {},
  noticePeriodRule: null,
  frontloading: { required: false, accompanyingDocuments: [], rule: null },
  addressHeadings: LAGOS_HIGH_COURT.addressHeadings,
  briefHeadings: LAGOS_HIGH_COURT.briefHeadings,
  defaultLocation: "Abuja",
};

export const DEFAULT_PROFILE = stub("default", "High Court", "Lagos");

/**
 * Owner brief 2026-12-29 §2.3: when the matter record carries no court, find
 * the court the lawyer NAMED in the instruction (its head only). Returns a
 * court STRING for resolveJurisdictionProfile — never a profile from memory.
 */
export function detectCourtInText(text: string | null | undefined): string | null {
  const t = (text || "").slice(0, 400).toLowerCase();
  if (!t) return null;
  if (t.includes("supreme court")) return "Supreme Court of Nigeria";
  if (t.includes("court of appeal") || t.includes("appeal court")) return "Court of Appeal";
  if (t.includes("federal high court") || /\bfhc\b/.test(t)) return "Federal High Court";
  if (t.includes("industrial") || t.includes("nicn")) return "National Industrial Court of Nigeria";
  if (t.includes("federal capital") || t.includes("fct ") || t.includes("abuja")) return "High Court of the Federal Capital Territory, Abuja";
  if (/(high court|high court of justice)[^.\n]{0,40}\blagos\b|\blagos\b[^.\n]{0,40}(high court|high court of justice)/.test(t)) return "High Court of Lagos State";
  // "High Court of <State>" / "<State> State High Court" — pass the named
  // phrase through so the state resolver below can match it.
  const m = t.match(/high court of (?:justice of )?([a-z][a-z\- ]{2,40}?)(?: state)?(?:[.,;\n]|$)/);
  if (m) return `High Court of ${m[1].trim()}`;
  const s = t.match(/([a-z][a-z\- ]{2,40}?) state high court/);
  if (s) return `High Court of ${s[1].trim()} State`;
  return null;
}

// ─── Resolution ─────────────────────────────────────────────────────────────

/** Resolve the jurisdiction profile from a free-text court string. */
export function resolveJurisdictionProfile(
  court: string | null | undefined
): JurisdictionProfile {
  const c = (court || "").toLowerCase();
  if (!c) return DEFAULT_PROFILE;
  if (c.includes("supreme court")) return SUPREME_COURT;
  if (c.includes("court of appeal") || c.includes("appeal court")) return COURT_OF_APPEAL;
  if (c.includes("federal high court") || /\bfhc\b/.test(c)) return FEDERAL_HIGH_COURT;
  // "nicn" — the court's universal acronym (lawyers write NICN, not the
  // full name).
  if (c.includes("industrial") || c.includes("nicn")) return NICN;
  if (c.includes("federal capital") || c.includes("fct") || c.includes("abuja")) {
    return FCT_HIGH_COURT;
  }
  if (c.includes("lagos")) return LAGOS_HIGH_COURT;
  return DEFAULT_PROFILE;
}

// ─── Notice-period computation (spec §5c — CODE, never the LLM) ────────────

/** Map a free-text tenancy description to a TenancyType. */
export function resolveTenancyType(
  spoken: string | null | undefined
): TenancyType {
  const s = (spoken || "").toLowerCase();
  if (!s) return "unknown";
  if (s.includes("fixed") || s.includes("term certain") || s.includes("lease term")) {
    return "fixed_term";
  }
  if (s.includes("week")) return "weekly";
  if (s.includes("month")) return s.includes("quarter") ? "quarterly" : "monthly";
  if (s.includes("quarter")) return "quarterly";
  if (s.includes("half") || s.includes("semi")) return "half_yearly";
  if (s.includes("year") || s.includes("annual")) return "yearly";
  if (s.includes("will") || s.includes("sufferance") || s.includes("at will")) {
    return "at_will";
  }
  return "unknown";
}

/**
 * Compute the statutory notice period (days) from the tenancy type and the
 * jurisdiction profile. Null → unknown → the template renders a placeholder
 * (never a guess; spec §5c). A FIXED-TERM tenancy needs no notice (0 days —
 * it expires by effluxion), which the statutory-notice templates state.
 */
export function computeNoticePeriodDays(
  tenancyType: TenancyType,
  profile: JurisdictionProfile
): number | null {
  if (tenancyType === "unknown") return null;
  if (tenancyType === "fixed_term") return 0;
  const days = profile.noticePeriodDays[tenancyType];
  return typeof days === "number" ? days : null;
}
