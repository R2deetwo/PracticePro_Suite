/**
 * courtEventLabels — the deterministic presentation layer for Nigerian
 * courtroom events (Vox provenance round, owner spec 2026-12-03).
 *
 * ONE home for the rules the owner's four hardening asks need, shared by
 * every surface that renders or creates a court event:
 *
 *   1. Matter-anchored event titles  — "[Client / Party / Matter] —
 *      [Proceeding]", never a vague "Adjourned — …" title.
 *   2. One canonical court label      — "Court Hearing" everywhere, never a
 *      mix of "Court" / "COURT" / "COURT HEARING" across views.
 *   3. The human-readable adjourned date line — "Matter adjourned to
 *      Friday, 4 December 2026".
 *   4. Party-name extraction for the one-click Create Matter prefill
 *      (legacy titles like "Arraignment of Femi Owolabi and Rashid").
 *
 * Pure functions, no LLM, no React — mirrors the courtroom practice rules
 * the Vox analysis prompt (convex/voiceCapture.ts) now also enforces, so
 * the deterministic UI layer and the generative extraction layer agree.
 */

// ROUND 54 (unified dates): the Lagos day-key resolver — see dayKeyOfIso.
import { lagosDayKeyOf } from "./lagosDate";

/** Court-appearance aliases that must display as the firm's canonical
 * "Court Hearing" type (legacy rows + LLM-extracted values). */
const COURT_TYPE_ALIASES = new Set([
  "court",
  "court event",
  "court session",
  "court appearance",
  "court date",
  // PHASE C (ALOA audit §176): the CANONICAL name itself — the set mapped
  // legacy aliases TO "Court Hearing" but never included it, so the typed
  // predicate missed the one type name every court event now carries.
  "court hearing",
  "hearing",
  "trial",
  "arraignment",
  "ruling",
  "adjourned hearing",
  "adjournment",
]);

/** The canonical type name the whole app standardizes on. */
export const CANONICAL_COURT_TYPE = "Court Hearing";

/** True when an event (type + title) is a court appearance that can open
 * Court Mode for its matter — mirrors courtModeUtils' isCourtEvent rule
 * so the eligibility stamp stored on Vox-created events agrees with the
 * runtime check Event Details already performs. */
export function courtModeEligibility(
  type: string | null | undefined,
  title: string | null | undefined,
  court?: string | null,
): boolean {
  return /court|hearing|mention|trial|sitting|adjourn|appearance|arraignment|ruling/i.test(
    `${type || ""} ${title || ""} ${court || ""}`,
  );
}

/** True when a raw event-type string denotes a court appearance. */
export function isCourtTypeName(type: string | null | undefined): boolean {
  const t = (type || "").trim().toLowerCase();
  return COURT_TYPE_ALIASES.has(t);
}

/**
 * Canonicalize an event type for display/creation: a court alias maps
 * to the firm's "Court Hearing" type when the firm has one (so "Court" and
 * "COURT HEARING" can never render side by side — even when the firm also
 * carries a legacy "Court" type); any other exact firm type wins; anything
 * else is returned untouched.
 */
export function canonicalEventTypeName(
  type: string | null | undefined,
  eventTypes: { name: string }[] | null | undefined,
): string {
  const raw = (type || "").trim();
  if (!raw) return raw;
  const names = (eventTypes || []).map((t) => (t?.name || "").trim()).filter(Boolean);
  // Court aliases canonicalize FIRST — a legacy exact "Court" firm type
  // still yields "Court Hearing" when the firm carries both.
  if (isCourtTypeName(raw)) {
    const canonical = names.find((n) => n.toLowerCase() === CANONICAL_COURT_TYPE.toLowerCase());
    if (canonical) return canonical;
  }
  const exact = names.find((n) => n.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;
  return raw;
}

/** Build the event-title form of a clock time ("09:00" → "9:00 AM"). */
const spokenTime = (timeHHmm: string): string => {
  const m = /^(\d{1,2}):(\d{2})$/.exec((timeHHmm || "").trim());
  if (!m) return "";
  const hh = Number(m[1]);
  const mm = m[2];
  const ampm = hh < 12 ? "AM" : "PM";
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${mm} ${ampm}`;
};

const WEEKDAYS_LONG = [
  "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
];
const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * The adjourned-date line, deterministic and human-readable:
 * "Matter adjourned to Friday, 4 December 2026" (+ " at 9:00 AM" when a
 * clock time was captured). Local-time interpretation of the ISO date —
 * adjourned dates are diary days, never instants.
 */
export function matterAdjournedLine(dateISO: string, timeHHmm?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateISO || "").trim());
  if (!m) return "";
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  const d = new Date(y, mo - 1, da);
  // Reject roll-over input ("2026-13-45") — the parts must reconstruct the
  // exact date, otherwise the line would silently announce the wrong day.
  if (Number.isNaN(d.getTime()) || d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) {
    return "";
  }
  const line = `Matter adjourned to ${WEEKDAYS_LONG[d.getDay()]}, ${d.getDate()} ${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
  const time = spokenTime(timeHHmm || "");
  return time ? `${line} at ${time}` : line;
}

/** Proceeding nouns that can prefix a legacy event title. */
const PROCEEDING_PREFIX_RE =
  /^(?:arraignment|hearing|mention|trial|ruling|motion|judgement|judgment|adjourned hearing|court hearing|mention hearing)\s+(?:of|on|in)\s+/i;

/** Attribution parentheticals + rider clauses stripped from party strings
 * when building matter-anchored titles ("Defendants (represented by us)"
 * → "Defendants"). */
const ATTRIBUTION_PARENS = /\s*\((?:[^()]*represented by[^()]*)\)/gi;

/** Remove "(represented by us / by X)" parentheticals and trim. */
export function stripAttributionClauses(parties: string | null | undefined): string {
  return (parties || "")
    .replace(ATTRIBUTION_PARENS, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * The party/client names carried inside a legacy or dictated event title:
 * "Arraignment of Femi Owolabi and Rashid" → "Femi Owolabi and Rashid";
 * "Adjourned — Defendants (represented by us)" → "Defendants";
 * null when nothing party-like remains.
 */
export function clientNamesFromEventTitle(title: string | null | undefined): string | null {
  let t = stripAttributionClauses((title || "").trim());
  if (!t) return null;
  // Leading proceeding prefixes: "Arraignment of …", "Hearing of …".
  t = t.replace(PROCEEDING_PREFIX_RE, "");
  // "Adjourned — X" / "X — Arraignment": keep the party side of the dash.
  if (/^adjourned\b/i.test(t)) t = t.replace(/^adjourned\s*[—–-]\s*/i, "");
  const dashed = t.split(/\s+[—–-]\s+/);
  if (dashed.length >= 2) {
    // Prefer the fragment that looks like names (no proceeding noun).
    const party = dashed.find(
      (frag) => frag && !/^(?:arraignment|hearing|mention|trial|ruling|motion|adjourned hearing)$/i.test(frag.trim()),
    );
    t = (party || dashed[0]).trim();
  }
  t = t.replace(/[.;,]+$/, "").trim();
  return t || null;
}

/** The proceeding noun inside a legacy event title, when present:
 * "Arraignment of Femi Owolabi and Rashid" → "Arraignment"; else null. */
export function proceedingFromEventTitle(title: string | null | undefined): string | null {
  const m = PROCEEDING_PREFIX_RE.exec((title || "").trim());
  return m ? m[0].replace(/\s+(?:of|on|in)\s+$/i, "").trim() : null;
}

/**
 * Matter-anchored court event title: "[Matter / Client / Party] —
 * [Proceeding]" (e.g. "Femi Owolabi & Rashid — Arraignment"). `matterLabel`
 * (the matched matter's title) wins over party names; "Adjourned" never
 * leads — the adjournment rides in the notes line (matterAdjournedLine).
 */
export function matterAnchoredCourtTitle(
  matterLabel: string | null | undefined,
  proceeding: string | null | undefined,
): string | null {
  const matter = stripAttributionClauses(matterLabel || "").trim();
  const proc = (proceeding || "").trim();
  if (!matter && !proc) return null;
  if (!matter) return proc;
  if (!proc) return matter;
  return `${matter} — ${proc}`;
}

/* ────────────────────────────────────────────────────────────────────────────
 * One-click Create Matter prefill (owner spec 2026-12-03): a court event
 * dictated on the fly (e.g. "Arraignment of Femi Owolabi and Rashid" before
 * a matter file was opened) pre-populates the New Matter form, and the
 * created matter is linked back to the event.
 * ──────────────────────────────────────────────────────────────────────────── */

/** The New Matter form prefill derived from an unlinked calendar event. */
export interface MatterPrefillFromEvent {
  /** Matter title — party-anchored ("Femi Owolabi and Rashid — Arraignment")
   * when the event title parses, else the event title as-is. */
  title: string;
  /** Criminal Defence / Civil Litigation heuristic from the proceeding. */
  matterType?: "Criminal Defense" | "Civil Litigation";
  /** Party/client names extracted from the event title, when they parse. */
  newClientName?: string;
  court?: string;
  judicialDivision?: string;
  /** ROUND 49 (owner spec): the source hearing/adjourned event's date as a
   * local `YYYY-MM-DD` day key — pre-fills "Next Adjourned / Hearing Date"
   * (the field stays editable). */
  nextAdjournedDate?: string;
  /** ROUND 49: party names seeded onto the initiating side of the new
   * matter (adversarial captions: the left of "X v. Y"; civil single-party
   * hearings: the client name). */
  claimantNames?: string[];
  /** ROUND 49: party names seeded onto the responding side (right of
   * "X v. Y"; arraignment-style criminal titles: the accused). */
  defendantNames?: string[];
  /** Notes + Vox transcript reference shown beside the pre-filled form. */
  description: string;
  /** The event the new matter must be linked back to after creation. */
  linkBackToEventId: string;
  sourceEventTitle: string;
}

interface PrefillEventLike {
  id: string;
  title: string;
  description?: string | null;
  type?: string | null;
  date?: string | null;
  court?: string | null;
  judicialDivision?: string | null;
  rawTranscript?: string | null;
}

/** Day label ("Tuesday, 1 December 2026") for the source-event reference. */
const dayLabel = (iso?: string | null): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((iso || "").trim());
  if (!m) return "";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return "";
  return `${WEEKDAYS_LONG[d.getDay()]}, ${d.getDate()} ${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
};

/** LAGOS day key from an event's ISO date string (ROUND 54, unified
 *  dates: anchored to Africa/Lagos — never the raw UTC date of the ISO
 *  string, which sat one day off for evening sittings). */
const dayKeyOfIso = (iso?: string | null): string => {
  const key = lagosDayKeyOf(iso);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : "";
};

/** Split CO-ACCUSED names on "and" ("Femi Owolabi and Rashid" — the two
 * people named in an arraignment title). Adversarial SIDE strings are kept
 * whole — "Chinedu and Sons" is one company, never two parties. */
const splitCoAccused = (side: string): string[] =>
  side.split(/\s+and\s+/i).map(s => s.trim()).filter(Boolean);

/** Adversarial caption split: "Chinedu and Sons v. Metal Ltd" → sides. */
const splitAdversarial = (parties: string): { sideA: string; sideB: string } | null => {
  const m = /\s+(?:v\.|vs\.?|versus)\s+/i.exec(parties);
  if (!m) return null;
  const sideA = parties.slice(0, m.index).trim();
  const sideB = parties.slice(m.index + m[0].length).trim();
  return sideA && sideB ? { sideA, sideB } : null;
};

/**
 * Derive the New Matter prefill from an unlinked event. Deterministic:
 * everything comes from the event's own fields — party names from the title
 * heuristics, the practice-area classification from the proceeding nouns,
 * the notes/transcript reference from the stored values. Never invents.
 */
export function matterPrefillFromEvent(event: PrefillEventLike): MatterPrefillFromEvent {
  const parties = clientNamesFromEventTitle(event.title);
  const proceeding = proceedingFromEventTitle(event.title);
  // Party-anchored matter title when the event title parses into parts;
  // otherwise the event title is already a usable matter title.
  const matterTitle =
    matterAnchoredCourtTitle(parties, proceeding) || stripAttributionClauses(event.title) || "New Matter";
  const haystack = `${event.title || ""} ${event.type || ""}`.toLowerCase();
  let matterType: MatterPrefillFromEvent["matterType"];
  if (/arraign|criminal|defen[cd]|prosecut|charge|magistr|state v|police/.test(haystack)) {
    matterType = "Criminal Defense";
  } else if (/claim|suit|plaintiff|civil|petition|motion|injunction|garnish| v\. | vs\.? /.test(haystack)) {
    // "X v. Y" (the adversarial caption) is the litigation signal.
    matterType = "Civil Litigation";
  }
  const when = dayLabel(event.date);
  const notes = stripAttributionClauses(event.description || "") || "";
  const reference = [
    notes ? `Event notes: ${notes}` : "",
    when ? `Source: calendar event "${event.title}" (${when}).` : `Source: calendar event "${event.title}".`,
    event.rawTranscript
      ? `Vox transcript: ${event.rawTranscript.slice(0, 1200)}${event.rawTranscript.length > 1200 ? "…" : ""}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  // ROUND 49: party seeding per matter type — adversarial captions split
  // across the two sides; arraignment-style criminal titles put the accused
  // on the Defendants side; other single-party hearings seed the initiating
  // side with the client name.
  let claimantNames: string[] | undefined;
  let defendantNames: string[] | undefined;
  if (parties) {
    const adversarial = splitAdversarial(parties);
    if (adversarial) {
      // Each side stays WHOLE — a company name like "Chinedu and Sons"
      // is one party, not two.
      claimantNames = [adversarial.sideA];
      defendantNames = [adversarial.sideB];
    } else if (matterType === "Criminal Defense") {
      defendantNames = splitCoAccused(parties);
    } else {
      claimantNames = [parties];
    }
    if (claimantNames && claimantNames.length === 0) claimantNames = undefined;
    if (defendantNames && defendantNames.length === 0) defendantNames = undefined;
  }
  return {
    title: matterTitle,
    matterType,
    newClientName: parties || undefined,
    court: event.court || undefined,
    judicialDivision: event.judicialDivision || undefined,
    nextAdjournedDate: dayKeyOfIso(event.date) || undefined,
    claimantNames,
    defendantNames,
    description: reference,
    linkBackToEventId: event.id,
    sourceEventTitle: event.title,
  };
}
