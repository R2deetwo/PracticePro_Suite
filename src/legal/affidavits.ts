/**
 * legal/affidavits.ts — Evidence Act 2011 affidavit engine (Master
 * Blueprint CHUNK 2.1, 2026-12-17).
 *
 * The blueprint's contract, encoded:
 *   - NO-numbered heading block: IN THE COURT OF … / IN THE [DIVISION] …
 *     / SUIT NO: … / MOTION NO: … — then the deponent introduction
 *     (NAME / GENDER / CITIZENSHIP / OCCUPATION / ADDRESS).
 *   - Paragraph 1: identity and knowledge — who the deponent is and that
 *     the facts sworn are within personal knowledge except where the
 *     source is stated (Evidence Act s.115-119 duty).
 *   - Paragraph 2: Consent & Authority — the deponent swears with the
 *     consent and authority of the party on whose behalf the affidavit
 *     is made.
 *   - HEARSAY GATE (s.115 third-party information): any fact not within
 *     the deponent's own knowledge MUST carry all four disclosure
 *     fields — informant_name, time_of_disclosure, place_of_disclosure,
 *     grounds_of_belief. A fact that fails the gate is a HARD ERROR:
 *     the affidavit is not built, the missing fields are named.
 *   - CONTENT STRIPPER: fact paragraphs are for FACTS. Legal arguments,
 *     prayers/reliefs, conclusions and objections are intercepted and
 *     stripped with the reason recorded — counsel argues in addresses,
 *     not in affidavits.
 *   - OATH CLAUSE: automatically appended — "THAT I make this oath in
 *     good faith believing its contents to be true and in accordance
 *     with the Oaths Act, 2004."
 *   - JURATS: the standard jurat, plus the illiterate-deponent jurat and
 *     the blind-deponent jurat (read-over and interpretation recorded),
 *     plus the s.119(5) ALTERATION jurat when the text was altered after
 *     drafting (alterations initialled by the deponent and the
 *     commissioner, counted in the jurat).
 *
 * Pure builder: input → { heading, body, jurat } | errors. No IO, no
 * invention — every clause is an encoded constant of this framework.
 */

export const AFFIDAVIT_SOURCES = {
  hearsay: {
    sourceName: 'Evidence Act 2011',
    sourceReference: 's.115 — third-party (hearsay) information is admissible in affidavits only with the informant identified, the time and place of disclosure, and the grounds of belief',
  },
  oath: {
    sourceName: 'Oaths Act 2004',
    sourceReference: 'The good-faith belief clause appended to every affidavit sworn under the Act',
  },
  jurat: {
    sourceName: 'Evidence Act 2011 / Oaths Act 2004',
    sourceReference: 's.119(5) — alterations must be initialled by the deponent and the commissioner and noted in the jurat; illiterate/blind deponents get the read-over jurat',
  },
} as const;

export const OATH_CLAUSE =
  'THAT I make this oath in good faith believing its contents to be true and in accordance with the Oaths Act, 2004.';

export const SEC119_5_ALTERATION_JURAT_CLAUSE =
  'All alterations made to this affidavit have been initialled by the deponent and by me in accordance with section 119(5) of the Evidence Act, 2011.';

// ─── Content stripper ───────────────────────────────────────────────────────

/** Marker phrases that mark text as ARGUMENT/PRAYER rather than FACT. */
const ARGUMENT_MARKERS: Array<{ marker: RegExp; kind: string }> = [
  { marker: /\bprayer(s)?\b/i, kind: 'prayer' },
  { marker: /\breliefs? sought\b|\bgrants? (the )?relief/i, kind: 'prayer' },
  { marker: /\bin conclusion\b|\bconsequently\b|\btherefore,? (the )?court/i, kind: 'conclusion' },
  { marker: /\bit is (respectfully )?submitted\b|\bcounsel argues?\b|\bwe argue\b/i, kind: 'legal argument' },
  { marker: /\bI (?:hereby )?object(s|ed)?\b|\bobjection\b/i, kind: 'objection' },
  { marker: /\bdismiss (?:the|this)\b|\bgrant (?:the|this)\b|\bset aside (?:the|this)\b/i, kind: 'prayer' },
  { marker: /\bwhereas\b/i, kind: 'legal argument' },
];

export interface StrippedText {
  cleaned: string;
  stripped: Array<{ kind: string; snippet: string }>;
}

/** Intercept legal arguments / prayers / conclusions / objections. */
export function stripArgumentativeContent(text: string): StrippedText {
  const stripped: Array<{ kind: string; snippet: string }> = [];
  let cleaned = text;
  for (const { marker, kind } of ARGUMENT_MARKERS) {
    const match = cleaned.match(marker);
    if (match) {
      stripped.push({ kind, snippet: match[0] });
      // Remove the matched marker phrase itself, never silently rewrite
      // surrounding facts.
      cleaned = cleaned.replace(marker, '').replace(/\s{2,}/g, ' ').trim();
    }
  }
  return { cleaned, stripped };
}

// ─── The hearsay gate ───────────────────────────────────────────────────────

export interface HearsayDisclosure {
  /** Who gave the deponent the information. */
  informant_name: string;
  /** When the information was disclosed (text as sworn, e.g. a date). */
  time_of_disclosure: string;
  /** Where the information was disclosed. */
  place_of_disclosure: string;
  /** Why the deponent believes the information is true. */
  grounds_of_belief: string;
}

export const HEARSAY_REQUIRED_FIELDS: Array<keyof HearsayDisclosure> = [
  'informant_name',
  'time_of_disclosure',
  'place_of_disclosure',
  'grounds_of_belief',
];

export interface AffidavitFactInput {
  text: string;
  /** Is the fact within the deponent's personal knowledge? */
  withinPersonalKnowledge: boolean;
  /** REQUIRED for every fact NOT within personal knowledge (s.115). */
  hearsay?: Partial<HearsayDisclosure>;
  /** Optional exhibit reference (e.g. "Exhibit A"). */
  exhibit?: string;
}

export interface DeponentProfile {
  fullName: string;
  gender: 'male' | 'female';
  citizenship: string;
  occupation: string;
  address: string;
  illiterate?: boolean;
  blind?: boolean;
}

export interface AffidavitBuildInput {
  court: string;
  division?: string;
  suitNumber: string;
  motionNumber?: string;
  /** The party on whose behalf the affidavit is made. */
  madeOnBehalfOf: string;
  deponent: DeponentProfile;
  facts: AffidavitFactInput[];
  /** ISO date for the jurat (yyyy-mm-dd). */
  swornOn: string;
  /** Place of swearing for the jurat. */
  swornAt: string;
  /** Language used when reading over to an illiterate/blind deponent. */
  readOverLanguage?: string;
  /** Was the text altered after drafting (s.119(5) jurat)? */
  alteredAfterDrafting?: boolean;
}

export interface BuiltAffidavit {
  heading: string[];
  deponentIntroduction: string[];
  paragraphs: Array<{ number: string; text: string; source?: string }>;
  oathClause: string;
  jurat: string[];
  warnings: Array<{ kind: string; detail: string }>;
  strippedContent: Array<{ factIndex: number; kind: string; snippet: string }>;
}

export type AffidavitBuildResult =
  | { ok: true; affidavit: BuiltAffidavit }
  | { ok: false; errors: string[] };

const GENDER_LABEL: Record<'male' | 'female', string> = { male: 'Male', female: 'Female' };

function validateHearsay(fact: AffidavitFactInput, index: number): string[] {
  const errors: string[] = [];
  if (!fact.hearsay) {
    errors.push(
      `Fact ${index + 1} is stated as NOT within the deponent's personal knowledge, but no disclosure accompanies it. Section 115 requires ALL of: ${HEARSAY_REQUIRED_FIELDS.join(', ')}.`,
    );
    return errors;
  }
  const missing = HEARSAY_REQUIRED_FIELDS.filter((f) => {
    const value = fact.hearsay?.[f];
    return typeof value !== 'string' || value.trim().length === 0;
  });
  if (missing.length > 0) {
    errors.push(
      `Fact ${index + 1} fails the section 115 hearsay gate — missing: ${missing.join(', ')}. The affidavit is not built until all four disclosure fields are provided.`,
    );
  }
  return errors;
}

/** Build the affidavit — or fail loudly on the s.115 hearsay gate. */
export function buildAffidavit(input: AffidavitBuildInput): AffidavitBuildResult {
  const errors: string[] = [];
  const warnings: BuiltAffidavit['warnings'] = [];
  const strippedContent: BuiltAffidavit['strippedContent'] = [];

  if (!input.court.trim()) errors.push('The court is required in the heading block.');
  if (!input.suitNumber.trim()) errors.push('The suit number is required in the heading block.');
  if (!input.madeOnBehalfOf.trim()) errors.push('State the party on whose behalf the affidavit is made (Consent & Authority paragraph).');
  if (!input.deponent.fullName.trim()) errors.push('The deponent name is required.');
  if (!input.swornAt.trim() || !input.swornOn) errors.push('The jurat needs the place and date of swearing.');
  if (!Array.isArray(input.facts) || input.facts.length === 0) {
    errors.push('An affidavit needs at least one fact paragraph.');
  }

  const paragraphs: BuiltAffidavit['paragraphs'] = [];

  if (input.facts?.length) {
    input.facts.forEach((fact, index) => {
      const { cleaned, stripped } = stripArgumentativeContent(fact.text);
      if (stripped.length > 0) {
        strippedContent.push(...stripped.map((s) => ({ factIndex: index, ...s })));
        warnings.push({
          kind: 'stripped',
          detail: `Fact ${index + 1}: ${stripped.map((s) => s.kind).join(', ')} removed — affidavits state facts; arguments and prayers belong in addresses.`,
        });
      }
      const text = cleaned.trim();
      if (!text) {
        errors.push(`Fact ${index + 1} is empty after stripping argumentative content — provide a fact or remove the line.`);
        return;
      }
      if (!fact.withinPersonalKnowledge) {
        const hearsayErrors = validateHearsay(fact, index);
        if (hearsayErrors.length > 0) {
          errors.push(...hearsayErrors);
          return;
        }
        const h = fact.hearsay as HearsayDisclosure;
        const disclosure = `(The source of this information is ${h.informant_name.trim()}, who disclosed it to me on ${h.time_of_disclosure.trim()} at ${h.place_of_disclosure.trim()}; I believe it to be true on the following grounds: ${h.grounds_of_belief.trim()}.)`;
        paragraphs.push({
          number: `${paragraphs.length + 1}.`,
          text: `THAT ${text.charAt(0).toUpperCase()}${text.slice(1)} ${disclosure}${fact.exhibit ? ` ${fact.exhibit.trim()} is hereby referred to.` : ''}`,
          source: AFFIDAVIT_SOURCES.hearsay.sourceReference,
        });
      } else {
        paragraphs.push({
          number: `${paragraphs.length + 1}.`,
          text: `THAT ${text.charAt(0).toUpperCase()}${text.slice(1)}${fact.exhibit ? ` ${fact.exhibit.trim()} is hereby referred to.` : ''}`,
        });
      }
    });
  }

  if (errors.length > 0) return { ok: false, errors };

  // ── Heading block (NOT numbered — the blueprint's unnumbered front). ──
  const heading = [
    `IN THE ${input.court.trim().toUpperCase()}`,
    ...(input.division?.trim() ? [`IN THE ${input.division.trim().toUpperCase()} DIVISION`] : []),
    `SUIT NO: ${input.suitNumber.trim()}`,
    ...(input.motionNumber?.trim() ? [`MOTION NO: ${input.motionNumber.trim()}`] : []),
    '',
    `AFFIDAVIT IN SUPPORT${input.madeOnBehalfOf.trim() ? ` OF ${input.madeOnBehalfOf.trim().toUpperCase()}` : ''}`,
  ];

  // ── Deponent introduction + Paragraph 1 (identity & knowledge). ──────
  const d = input.deponent;
  const deponentIntroduction = [
    `NAME: ${d.fullName}`,
    `GENDER: ${GENDER_LABEL[d.gender]}`,
    `CITIZENSHIP: ${d.citizenship}`,
    `OCCUPATION: ${d.occupation}`,
    `ADDRESS: ${d.address}`,
  ];

  // ── Paragraph 2: Consent & Authority. ─────────────────────────────────
  paragraphs.unshift(
    {
      number: '2.',
      text: `THAT I make this affidavit with the consent and authority of ${input.madeOnBehalfOf.trim()}, on whose behalf it is sworn.`,
    },
    {
      number: '1.',
      text: `THAT I, ${d.fullName}, ${GENDER_LABEL[d.gender].toLowerCase()}, a citizen of ${d.citizenship}, ${d.occupation} of ${d.address}, depose to the facts hereunder, stating facts within my personal knowledge and indicating the source of any information not within my personal knowledge, as required by the Evidence Act, 2011.`,
    },
  );

  // ── Oath clause (always appended). ────────────────────────────────────
  paragraphs.push({ number: `${paragraphs.length + 1}.`, text: OATH_CLAUSE, source: AFFIDAVIT_SOURCES.oath.sourceReference });

  // ── Jurat (standard + illiterate/blind + s.119(5) alteration). ────────
  const swornDate = new Date(`${input.swornOn}T00:00:00Z`);
  const prettyDate = `${swornDate.getUTCDate()} ${swornDate.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })} ${swornDate.getUTCFullYear()}`;
  const jurat: string[] = [
    `SWORN at ${input.swornAt.trim()} this ${prettyDate}.`,
    '',
    '_______________________',
    'DEPONENT',
  ];
  if (d.illiterate) {
    jurat.push(
      '',
      `I hereby certify that this affidavit was read over and interpreted to the deponent in the ${input.readOverLanguage?.trim() || '[language — required]'} language, that the deponent appeared to understand it, and that the deponent signed/made his mark in my presence.`,
    );
    if (!input.readOverLanguage?.trim()) {
      warnings.push({ kind: 'jurat', detail: 'The deponent is illiterate — provide the read-over language for the illiterate-deponent jurat before filing.' });
    }
  }
  if (d.blind) {
    jurat.push(
      '',
      `I hereby certify that this affidavit was read over to the deponent (who is blind) in the ${input.readOverLanguage?.trim() || '[language — required]'} language in the presence of an independent witness, and that the deponent appeared to understand it.`,
    );
    if (!input.readOverLanguage?.trim()) {
      warnings.push({ kind: 'jurat', detail: 'The deponent is blind — provide the read-over language for the blind-deponent jurat before filing.' });
    }
  }
  jurat.push('', 'BEFORE ME:', '', '_______________________', 'COMMISSIONER FOR OATHS');
  if (input.alteredAfterDrafting) {
    jurat.push('', SEC119_5_ALTERATION_JURAT_CLAUSE);
  }

  return {
    ok: true,
    affidavit: {
      heading,
      deponentIntroduction,
      paragraphs,
      oathClause: OATH_CLAUSE,
      jurat,
      warnings,
      strippedContent,
    },
  };
}
