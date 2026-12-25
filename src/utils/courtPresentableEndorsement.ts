/**
 * courtPresentableEndorsement — the court-facing READ of a dictated/typed
 * endorsement (ROUND 53, owner spec 2026-12-06).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The RAW jacket (note.content) stays the record of the court — the edit box
 * always edits it byte-for-byte. This module only produces the PRESENTED
 * view: the standard Nigerian file-jacket sections (Date / Appearances /
 * Endorsement / Next Adjourned Date) parsed out and the BODY cleaned of the
 * spoken layer dictated notes carry:
 *
 *   • unambiguous spoken filler ("uh", "um", sentence-initial "So") — the
 *     ROUND 23 stripDictationFiller rules, reused verbatim;
 *   • conversational throat-clearing frames ("I need to report on what is
 *     happening with this matter…", "as I said earlier,", "you know,");
 *   • immediate repetition — consecutive duplicated sentences collapse;
 *   • first-person obligation sentences ("I need to obtain the appeal
 *     number") moved into a separate FOLLOW-UP ACTIONS list so the body
 *     reads as what transpired and the actions read as actions.
 *
 * Everything is deterministic — no LLM, no invention, no summarisation. A
 * phrase is only touched when it can never be substance. What cannot be
 * told apart from substance is left for the lawyer's own edit (the raw text
 * is one click away). Pure module: unit-tested in
 * tests/unit/courtPresentableEndorsement.test.ts and importable anywhere.
 */
import { stripDictationFiller } from '../components/aloa/courtModeUtils';

export interface PresentableEndorsement {
  /** `Date:` line value ("03/12/2026"), or null when the record has none. */
  dateLabel: string | null;
  /** The Appearances lines, verbatim from the jacket. */
  appearances: string[];
  /** The cleaned body — "what transpired" as formal flowing text. */
  body: string;
  /** Obligation sentences pulled out of the body, normalised to imperative
   *  form ("Obtain the appeal number"). Empty when there are none. */
  actionItems: string[];
  /** `Next Adjourned Date:` line value ("04/12/2026 — For Hearing"). */
  nextAdjourned: string | null;
  /** True when the standard jacket sections were found (vs a legacy raw
   *  note with no Date/Appearances structure). */
  isStructured: boolean;
  /** True when ANY spoken-layer cleanup changed the body — drives the
   * "filler removed from the court view" disclosure. */
  hadStrippedFiller: boolean;
}

/** Parse a date in an endorsement's displayed date line without relying on
 * the viewer's locale. Slash dates are Nigerian day/month/year dates. */
export function nextAdjournedDayKey(value?: string | null): string | null {
  const text = String(value || "").trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  let year: number;
  let month: number;
  let day: number;
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/.exec(text);
    if (!dmy) return null;
    day = Number(dmy[1]);
    month = Number(dmy[2]);
    year = Number(dmy[3]);
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// ── Deterministic throat-clearing frames ────────────────────────────────────
// Every pattern is anchored to a sentence boundary (start of body or after a
// terminal punctuation mark) and matches whole phrases that can never carry
// substance. Applied to the DISPLAY copy only — the raw record is untouched.

/** The reporting frame the owner's example named: "I need to report on what
 *  is happening with this matter(, . )" — an announcement of the record,
 *  never part of it. */
const REPORTING_FRAME_RE =
  /(?:^|(?<=[.!?]\s))\s*(?:i|we)\s+(?:need|want|wish|would\s+like)\s+to\s+(?:report\s+on|brief\s+you\s+on|give\s+(?:a\s+)?report\s+on)\s+(?:what\s+(?:is|has\s+been)\s+happening\s+(?:with|in)\s+this\s+(?:matter|case|file)|the\s+(?:matter|case|file)|developments\s+(?:in|with)\s+this\s+(?:matter|case))\s*(?:today|now|this\s+(?:morning|afternoon|week))?\s*[.,;]?\s*/gi;

/** Spoken repetition frames — "as I said (earlier)", "like I said",
 *  "as I mentioned before". Mid-sentence they only ever re-announce. */
const REPETITION_FRAME_RE =
  /(?:^|(?<=[.!?]\s)|(?<=,))\s*(?:as\s+i\s+said(?:\s+(?:earlier|before))?|like\s+i\s+said|as\s+i\s+mentioned(?:\s+(?:earlier|before))?|as\s+(?:earlier|previously)\s+(?:stated|mentioned))\s*[.,;]?\s*/gi;

/** Sentence-initial discourse markers with a following comma — "you know,",
 *  "I mean,", "basically,", "actually,", "in essence,". Only sentence-initial
 *  (mid-sentence "the actual number" is substance and stays). */
const DISCOURSE_MARKER_RE =
  /(?:^|(?<=[.!?]\s))\s*(?:you\s+know|i\s+mean|basically|actually|in\s+essence|of\s+course)\s*,\s*/gi;

/** "At this point in time" / "as at now" — spoken timestamp padding. */
const SPOKEN_TIME_PAD_RE = /\b(?:at\s+this\s+point\s+in\s+time|as\s+at\s+now|at\s+the\s+moment)\b\s*,?\s*/gi;

// ── First-person obligation sentences → follow-up actions ───────────────────

/** A sentence STARTING with a first-person obligation verb is an ACTION item,
 *  not a description of what happened: "I need to obtain the appeal number",
 *  "we will file the statement", "I am to serve the process". */
const OBLIGATION_SENTENCE_RE =
  /^(?:i|we)\s+(?:need\s+to|have\s+to|will|shall|must|am\s+to|are\s+to|ought\s+to|intend\s+to|would\s+like\s+to)\s+(.+)$/i;

/** Turn an obligation sentence into the imperative bullet:
 *  "I need to obtain the appeal number" → "Obtain the appeal number". */
function obligationToImperative(sentence: string): string | null {
  const match = OBLIGATION_SENTENCE_RE.exec(sentence.trim());
  if (!match) return null;
  const rest = match[1].trim();
  if (!rest) return null;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Split a block into sentences on terminal punctuation, keeping the
 *  delimiters. Crude and honest: no abbreviations are mangled because the
 *  split only happens on [.!?] followed by whitespace + an uppercase letter
 *  or end of line. */
function splitSentences(block: string): string[] {
  return block
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'“(])/g)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Collapse a run of blank lines to one; trim edges. */
function tidyWhitespace(text: string): string {
  return text.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
}

/** Sentence-case the display copy: uppercase the first alphabetic character
 *  of each sentence. Only casing changes — words are never touched. */
function sentenceCase(text: string): string {
  return text.replace(/(^|[.!?]\s+|\n)([a-z])/g, (_m, lead: string, ch: string) => lead + ch.toUpperCase());
}

/**
 * The one entry point: parse + clean an endorsement's jacket for the
 * court-facing view. Never throws; unknown shapes degrade to the cleaned
 * body with the structured fields null/empty.
 */
export function courtPresentableEndorsement(content: string): PresentableEndorsement {
  const raw = String(content ?? '');
  if (!raw.trim()) {
    return {
      dateLabel: null,
      appearances: [],
      body: '',
      actionItems: [],
      nextAdjourned: null,
      isStructured: false,
      hadStrippedFiller: false,
    };
  }

  // ── Parse the jacket sections (formats produced by formatEndorsementJacket
  //    and hand-edits thereof). All lookups are tolerant of casing/spaces. ──
  const dateMatch = /(?:^|\n)\s*Date\s*:[^\S\n]*(.+?)[^\S\n]*$/im.exec(raw);
  const nextMatch = /(?:^|\n)\s*Next\s+Adjourned\s+Date\s*:[^\S\n]*(.+?)[^\S\n]*$/im.exec(raw);
  const appearancesMatch = /(?:^|\n)\s*Appearances\s*:\s*\n([\s\S]*?)(?=\n\s*\n)/i.exec(raw);
  const bodyMatch = /(?:^|\n)\s*Endorsement\s*:[^\S\n]*\n?([\s\S]*?)(?=\n\s*\n\s*Next\s+Adjourned\s+Date|$)/i.exec(raw);

  const appearances = appearancesMatch
    ? appearancesMatch[1].split('\n').map((l) => l.trim()).filter(Boolean)
    : [];
  const rawBody = bodyMatch ? bodyMatch[1] : raw;
  const isStructured = Boolean(dateMatch || (appearances.length > 0 && bodyMatch));

  // ── Clean the body: filler → throat-clearing → repetition → actions. ──
  let cleaned = stripDictationFiller(rawBody);
  cleaned = cleaned.replace(REPORTING_FRAME_RE, ' ');
  cleaned = cleaned.replace(REPETITION_FRAME_RE, ' ');
  cleaned = cleaned.replace(DISCOURSE_MARKER_RE, '');
  cleaned = cleaned.replace(SPOKEN_TIME_PAD_RE, ' ');
  cleaned = cleaned.replace(/[ \t]{2,}/g, ' ');

  // Follow-up actions: first-person obligation sentences move out of the
  // body into the actions list (both sentence-level and standalone lines).
  const actionItems: string[] = [];
  const paras = cleaned.split(/\n{2,}/).map((para) => {
    const lines = para.split('\n');
    const keptLines = lines.map((line) => {
      // A standalone line that is a pure obligation sentence moves wholesale.
      const asSentence = OBLIGATION_SENTENCE_RE.test(line.trim());
      if (asSentence) {
        const imperative = obligationToImperative(line);
        if (imperative) {
          actionItems.push(imperative);
          return null;
        }
      }
      // Otherwise sweep the line sentence-by-sentence (case-insensitive
      // boundaries — dictated follow-ups run on with lowercase starts:
      // "…obtained. we will file…" is two obligations, not one).
      const sentences = line
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const kept: string[] = [];
      for (const sentence of sentences) {
        const imperative = obligationToImperative(sentence);
        if (imperative) actionItems.push(imperative);
        else kept.push(sentence);
      }
      return kept.join(' ');
    }).filter((l): l is string => l !== null && l.trim() !== '');
    return keptLines.join('\n');
  });

  cleaned = tidyWhitespace(paras.filter((p) => p.trim()).join('\n\n'));

  // Immediate repetition + sentence casing, LINE-SCOPED so paragraph structure
  // survives: adjacent duplicated sentences inside a line collapse to one,
  // and a non-empty line that exactly repeats the previous non-empty line
  // drops. Longer-range repetition is the lawyer's own edit (raw is intact).
  const outLines: string[] = [];
  let prevNonEmptyKey: string | null = null;
  for (const line of cleaned.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) {
      outLines.push('');
      prevNonEmptyKey = null;
      continue;
    }
    // A line repeating the previous line verbatim (minus spacing/case) drops.
    const lineKey = trimmed.replace(/\s+/g, ' ').toLowerCase();
    if (prevNonEmptyKey !== null && lineKey === prevNonEmptyKey) continue;

    const sentences = splitSentences(trimmed);
    const kept: string[] = [];
    for (const sentence of sentences) {
      const key = sentence.replace(/\s+/g, ' ').trim().toLowerCase();
      const prev = kept[kept.length - 1];
      if (prev && prev.replace(/\s+/g, ' ').trim().toLowerCase() === key) continue;
      kept.push(sentence);
    }
    const rebuilt = kept.join(' ');
    outLines.push(sentenceCase(rebuilt));
    prevNonEmptyKey = rebuilt.replace(/\s+/g, ' ').trim().toLowerCase();
  }
  cleaned = tidyWhitespace(outLines.join('\n'));

  const hadStrippedFiller = cleaned !== String(stripDictationFiller(rawBody)).trim();

  return {
    dateLabel: dateMatch ? dateMatch[1].trim() : null,
    appearances,
    body: cleaned,
    actionItems,
    nextAdjourned: nextMatch ? nextMatch[1].trim() : null,
    isStructured,
    hadStrippedFiller,
  };
}
