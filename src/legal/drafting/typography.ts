/**
 * legal/drafting/typography.ts — the role-based typography registry.
 *
 * WHY THIS MODULE EXISTS (DraftPro typography round, 2026-12-29):
 * every paragraph in every document used to render at one global line height
 * (PAGE_TYPOGRAPHY.lineHeight = 1.5). A court caption, a party row, a section
 * heading, a numbered paragraph, a block quotation and a signature block all
 * shared the same leading, so the page read as one undifferentiated block.
 *
 * THE MODEL: a paragraph has a ROLE (what it is doing), and a role has a
 * style. The style is resolved through four levels of authority:
 *   1. a court override (only from a verified rule pack — never invented),
 *   2. the jurisdiction/court profile,
 *   3. the firm house style (owner-supplied),
 *   4. the PracticePro default for the document profile.
 * This module owns levels 1 and 4 and exposes the merge point for 2 and 3.
 *
 * HARD RULE (AGENTS.md): no invented legal specifics. The defaults below are
 * professional house defaults, NOT statements of law. Where a court mandates
 * a value it must arrive through `registerCourtOverride` with a citation; the
 * registry ships empty because no verified rule pack entry for spacing/font
 * exists in this repository (see the Phase 0 report).
 */

import type { DocumentProfileId } from '../../components/documents/draftpro/documentProfiles';
import type { SpacingRole } from './types';

export type { SpacingRole };

export type RoleAlign = 'left' | 'center' | 'right' | 'justify';

export interface RoleStyle {
  /** Unitless multiple of the font size (1.0 = single, 1.5 = one-and-a-half). */
  lineHeight: number;
  beforePt: number;
  afterPt: number;
  indentLeftMm?: number;
  firstLineMm?: number;
  hangingMm?: number;
  align: RoleAlign;
  keepWithNext?: boolean;
  keepTogether?: boolean;
  bold?: boolean;
  italic?: boolean;
  caps?: boolean;
  underline?: boolean;
  fontSizePt?: number;
}

export type SpacingProfile = Record<SpacingRole, RoleStyle>;

/** A preset scales the body-class roles only — never captions, signatures or
 *  jurats, whose density is structural rather than stylistic. */
export type SpacingPreset = 'compact' | 'standard' | 'court';

export const SPACING_PRESETS: Record<SpacingPreset, { label: string; bodyLineHeight: number }> = {
  compact: { label: 'Compact', bodyLineHeight: 1.15 },
  standard: { label: 'Standard', bodyLineHeight: 1.5 },
  court: { label: 'Court', bodyLineHeight: 2.0 },
};

export const BODY_CLASS_ROLES: SpacingRole[] = ['body', 'subparagraph', 'recital'];

// ─── Defaults ─────────────────────────────────────────────────────────────
//
// OWNER DIRECTIVE (2026-12-30): there are NO court-mandated spacing/font
// rules for the other Nigerian courts at this time — but Nigerian civil
// litigation practice carries clear conventions visible across litigation
// processes (centered single-spaced caption and party blocks with dotted
// leaders, 1.5-spaced pleading body, single-spaced indented block quotes,
// cohesive signature/jurat/franking blocks). The profiles below ARE those
// conventions, encoded as house defaults — they are practice standards,
// NOT court regulations, and every value remains overridable by the
// preset selector, inline spacing edits, and (with a citation) court
// overrides. The ONLY registered court rule is the owner-supplied Court
// of Appeal Rules 2011 Order 18 r3(6) below; everything else is
// deliberate house convention (no invented court rules, ever).

const body = (over: Partial<RoleStyle> = {}): RoleStyle => ({
  lineHeight: 1.5,
  beforePt: 0,
  afterPt: 8,
  align: 'justify',
  ...over,
});

const tight = (over: Partial<RoleStyle> = {}): RoleStyle => ({
  lineHeight: 1.0,
  beforePt: 0,
  afterPt: 0,
  align: 'left',
  ...over,
});

/** Court process: writ, statement of claim/defence, motion, application. */
const COURT_PROCESS: SpacingProfile = {
  caption: tight({ align: 'center', bold: true, caps: true, afterPt: 0, keepWithNext: true }),
  party: tight({ afterPt: 6, keepTogether: true }),
  processTitle: tight({ align: 'center', bold: true, caps: true, underline: true, beforePt: 18, afterPt: 12, keepWithNext: true }),
  heading: tight({ bold: true, beforePt: 12, afterPt: 6, keepWithNext: true }),
  body: body({ lineHeight: 1.5, afterPt: 8 }),
  subparagraph: body({ lineHeight: 1.5, afterPt: 4, indentLeftMm: 12.7, hangingMm: 12.7 }),
  blockQuote: tight({ lineHeight: 1.0, indentLeftMm: 12.7, afterPt: 8, align: 'justify', italic: false }),
  recital: body({ lineHeight: 1.15, afterPt: 6 }),
  dateLine: tight({ align: 'right', beforePt: 18 }),
  signature: tight({ beforePt: 12, keepTogether: true }),
  franking: tight({ align: 'right', beforePt: 12, keepTogether: true }),
  service: tight({ beforePt: 12, keepTogether: true }),
  jurat: tight({ beforePt: 24, keepTogether: true }),
  letterAddress: tight({ afterPt: 0 }),
  tableText: tight({ lineHeight: 1.0, fontSizePt: 10.5 }),
  footnote: tight({ lineHeight: 1.0, fontSizePt: 10 }),
};

/** Affidavit: caption, deponent paragraph, numbered "That" paragraphs, jurat. */
const AFFIDAVIT: SpacingProfile = {
  ...COURT_PROCESS,
  body: body({ lineHeight: 1.5, afterPt: 8 }),
  jurat: tight({ beforePt: 24, keepTogether: true }),
};

/** Written address / brief: issue headings, numbered submissions, authorities. */
const WRITTEN_ADDRESS: SpacingProfile = {
  ...COURT_PROCESS,
  heading: tight({ bold: true, caps: true, beforePt: 12, afterPt: 12, keepWithNext: true }),
  body: body({ lineHeight: 1.5, afterPt: 8 }),
  blockQuote: tight({ lineHeight: 1.0, indentLeftMm: 12.7, afterPt: 8, align: 'justify' }),
  footnote: tight({ lineHeight: 1.0, fontSizePt: 10 }),
};

/** Contract / agreement: clause text is denser than a pleading. */
const CONTRACT: SpacingProfile = {
  caption: tight({ align: 'center', bold: true, caps: true, afterPt: 12, keepWithNext: true }),
  party: tight({ afterPt: 6, keepTogether: true }),
  processTitle: tight({ align: 'center', bold: true, caps: true, beforePt: 12, afterPt: 12, keepWithNext: true }),
  heading: tight({ bold: true, beforePt: 12, afterPt: 6, keepWithNext: true }),
  body: body({ lineHeight: 1.15, afterPt: 6 }),
  subparagraph: body({ lineHeight: 1.15, afterPt: 4, indentLeftMm: 12.7, hangingMm: 12.7 }),
  blockQuote: tight({ lineHeight: 1.0, indentLeftMm: 12.7, afterPt: 6, align: 'justify' }),
  recital: body({ lineHeight: 1.15, afterPt: 6 }),
  dateLine: tight({ align: 'right', beforePt: 12 }),
  signature: tight({ beforePt: 12, keepTogether: true }),
  franking: tight({ align: 'right', beforePt: 12, keepTogether: true }),
  service: tight({ beforePt: 12, keepTogether: true }),
  jurat: tight({ beforePt: 24, keepTogether: true }),
  letterAddress: tight({ afterPt: 0 }),
  tableText: tight({ lineHeight: 1.0, fontSizePt: 10.5 }),
  footnote: tight({ lineHeight: 1.0, fontSizePt: 10 }),
};

/** Legal opinion / memorandum: readable advisory layout. */
const LEGAL_OPINION: SpacingProfile = {
  ...CONTRACT,
  body: body({ lineHeight: 1.15, afterPt: 8 }),
  heading: tight({ bold: true, beforePt: 14, afterPt: 6, keepWithNext: true }),
};

/** Formal letter / demand / statutory notice: compact correspondence. */
const FORMAL_LETTER: SpacingProfile = {
  ...CONTRACT,
  body: body({ lineHeight: 1.15, afterPt: 8 }),
  letterAddress: tight({ afterPt: 0 }),
  heading: tight({ bold: true, beforePt: 12, afterPt: 6, keepWithNext: true }),
};

const GENERAL: SpacingProfile = {
  ...LEGAL_OPINION,
};

export const ROLE_STYLES: Record<DocumentProfileId, SpacingProfile> = {
  court_process: COURT_PROCESS,
  affidavit: AFFIDAVIT,
  written_address: WRITTEN_ADDRESS,
  legal_opinion: LEGAL_OPINION,
  contract: CONTRACT,
  formal_letter: FORMAL_LETTER,
  general: GENERAL,
};

// ─── Court overrides (verified rule pack only) ─────────────────────────────

export interface CourtOverride {
  /** e.g. "Court of Appeal" or "High Court of Lagos State". */
  court: string;
  /** Optional state/territory narrowing. */
  state?: string;
  /** The verified citation (Order/Rule + source). Required. */
  citation: string;
  styles: Partial<SpacingProfile>;
}

const courtOverrides: CourtOverride[] = [];

/**
 * Register a court-specific override. REFUSES an entry without a citation:
 * an uncited formatting rule is exactly the "invented legal specific" the
 * house rules forbid. Entries are frozen on registration.
 */
export function registerCourtOverride(entry: CourtOverride): void {
  if (!entry.court || !entry.citation) {
    throw new Error('registerCourtOverride: court and citation are required');
  }
  courtOverrides.push(Object.freeze({ ...entry, styles: Object.freeze({ ...entry.styles }) }));
}

export function listCourtOverrides(): readonly CourtOverride[] {
  return courtOverrides;
}

/**
 * Owner-verified court rule (supplied with the typography builder prompt,
 * 2026-12-29): Court of Appeal Rules 2011, Order 18 r3(6) — briefs on A4 in
 * a clear typeface (Arial, Times New Roman or Verdana) at 12 point with AT
 * LEAST single line spacing and a 30-page cap; non-compliant briefs are
 * refused at the Registry. The registry body (1.5) already satisfies the
 * floor; this entry pins the 12pt body-class sizes so a written address
 * routed to the Court of Appeal cannot inherit a larger body size from a
 * future profile change.
 */
registerCourtOverride({
  court: 'Court of Appeal',
  citation: 'Court of Appeal Rules 2011, Order 18 r3(6)',
  styles: {
    body: { ...ROLE_STYLES.written_address.body, fontSizePt: 12 },
    subparagraph: { ...ROLE_STYLES.written_address.subparagraph, fontSizePt: 12 },
    blockQuote: { ...ROLE_STYLES.written_address.blockQuote, fontSizePt: 12 },
    heading: { ...ROLE_STYLES.written_address.heading, fontSizePt: 12 },
  },
});

/** Find an override for a court (and optional state). Never guesses. */
export function getCourtOverride(court?: string | null, state?: string | null): CourtOverride | undefined {
  if (!court) return undefined;
  const c = court.trim().toLowerCase();
  const s = (state || '').trim().toLowerCase();
  return courtOverrides.find((o) => {
    const courtMatch = o.court.trim().toLowerCase() === c;
    const stateMatch = o.state ? o.state.trim().toLowerCase() === s : true;
    return courtMatch && stateMatch;
  });
}

// ─── Resolution ────────────────────────────────────────────────────────────

/** Resolve the effective profile: defaults ← court override ← preset. */
export function resolveProfile(
  profileId: DocumentProfileId,
  opts: { court?: string | null; state?: string | null; preset?: SpacingPreset } = {}
): SpacingProfile {
  const base = ROLE_STYLES[profileId] ?? ROLE_STYLES.general;
  const override = getCourtOverride(opts.court, opts.state);
  let merged: SpacingProfile = { ...base };
  if (override) {
    merged = { ...merged, ...(override.styles as Partial<SpacingProfile>) } as SpacingProfile;
  }
  if (opts.preset) {
    merged = applyPreset(merged, opts.preset);
  }
  return merged;
}

export function getRoleStyle(
  profileId: DocumentProfileId,
  role: SpacingRole,
  opts: { court?: string | null; state?: string | null; preset?: SpacingPreset } = {}
): RoleStyle {
  return resolveProfile(profileId, opts)[role];
}

/** Scale body-class roles for a preset. Captions, signatures and jurats are
 *  structural and are never scaled. */
export function applyPreset(profile: SpacingProfile, preset: SpacingPreset): SpacingProfile {
  const target = SPACING_PRESETS[preset].bodyLineHeight;
  const out: SpacingProfile = { ...profile };
  for (const role of BODY_CLASS_ROLES) {
    out[role] = { ...out[role], lineHeight: target };
  }
  return out;
}

/** The role a block kind maps to when the AST does not tag one explicitly. */
export function roleForBlockKind(t: string): SpacingRole {
  switch (t) {
    case 'courtHeading':
    case 'caseNumber':
      return 'caption';
    case 'partiesBlock':
      return 'party';
    case 'processTitle':
      return 'processTitle';
    case 'section':
      return 'heading';
    case 'clause':
    case 'numbered':
      return 'body';
    case 'dateLine':
      return 'dateLine';
    case 'frankingBlock':
      return 'franking';
    case 'serviceBlock':
      return 'service';
    case 'jurat':
      return 'jurat';
    case 'signature':
      return 'signature';
    case 'letterhead':
    case 'recipient':
      return 'letterAddress';
    case 'subjectLine':
      return 'heading';
    case 'pageBreak':
      return 'body';
    default:
      return 'body';
  }
}

// ─── Serialization ─────────────────────────────────────────────────────────

function num(n: number | undefined, digits = 2): string | null {
  if (n === undefined || !Number.isFinite(n)) return null;
  return String(Number(n.toFixed(digits)));
}

/** Inline CSS for a role. `extra` is appended last (manual overrides win). */
export function roleStyleToInline(style: RoleStyle, extra?: Record<string, string | undefined>): string {
  const parts: string[] = [];
  parts.push(`line-height:${style.lineHeight}`);
  parts.push(`margin-top:${style.beforePt}pt`);
  parts.push(`margin-bottom:${style.afterPt}pt`);
  if (style.indentLeftMm) parts.push(`margin-left:${num(style.indentLeftMm)}mm`);
  if (style.firstLineMm) parts.push(`text-indent:${num(style.firstLineMm)}mm`);
  if (style.hangingMm) parts.push(`text-indent:-${num(style.hangingMm)}mm`);
  if (style.align) parts.push(`text-align:${style.align}`);
  if (style.keepWithNext) parts.push('break-after:avoid');
  if (style.keepTogether) parts.push('break-inside:avoid');
  if (style.bold) parts.push('font-weight:700');
  if (style.italic) parts.push('font-style:italic');
  if (style.caps) parts.push('text-transform:uppercase');
  if (style.underline) parts.push('text-decoration:underline');
  if (style.fontSizePt) parts.push(`font-size:${num(style.fontSizePt)}pt`);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined && v !== null && v !== '') parts.push(`${k}:${v}`);
    }
  }
  return parts.join(';');
}

/** DOCX spacing values for a role (Word units). */
export interface DocxSpacing {
  /** w:line in 240ths (240 = single). */
  line: number;
  /** w:before in twips (20 twips = 1pt). */
  before: number;
  /** w:after in twips. */
  after: number;
  keepNext: boolean;
  keepLines: boolean;
  indLeftTwips?: number;
  hangingTwips?: number;
  firstLineTwips?: number;
}

export function roleStyleToDocx(style: RoleStyle): DocxSpacing {
  const mmToTwips = (mm: number) => Math.round((mm / 25.4) * 1440);
  return {
    line: Math.round(style.lineHeight * 240),
    before: Math.round(style.beforePt * 20),
    after: Math.round(style.afterPt * 20),
    keepNext: !!style.keepWithNext,
    keepLines: !!style.keepTogether,
    indLeftTwips: style.indentLeftMm ? mmToTwips(style.indentLeftMm) : undefined,
    hangingTwips: style.hangingMm ? mmToTwips(style.hangingMm) : undefined,
    firstLineTwips: style.firstLineMm ? mmToTwips(style.firstLineMm) : undefined,
  };
}

/**
 * CSS for every role, scoped under a container selector. Used by the print
 * stylesheet and available to the pagination measurer (the paginator owner
 * imports it; this module never edits the paginator).
 */
export function getRoleStyleCss(profileId: DocumentProfileId, scope = '.dp-doc'): string {
  const profile = ROLE_STYLES[profileId] ?? ROLE_STYLES.general;
  const lines: string[] = [];
  for (const role of Object.keys(profile) as SpacingRole[]) {
    const style = profile[role];
    const props: string[] = [
      `line-height:${style.lineHeight}`,
      `margin-top:${style.beforePt}pt`,
      `margin-bottom:${style.afterPt}pt`,
    ];
    if (style.indentLeftMm) props.push(`margin-left:${num(style.indentLeftMm)}mm`);
    if (style.firstLineMm) props.push(`text-indent:${num(style.firstLineMm)}mm`);
    if (style.hangingMm) props.push(`text-indent:-${num(style.hangingMm)}mm`);
    if (style.align) props.push(`text-align:${style.align}`);
    if (style.keepWithNext) props.push('break-after:avoid');
    if (style.keepTogether) props.push('break-inside:avoid');
    if (style.bold) props.push('font-weight:700');
    if (style.italic) props.push('font-style:italic');
    if (style.caps) props.push('text-transform:uppercase');
    if (style.underline) props.push('text-decoration:underline');
    if (style.fontSizePt) props.push(`font-size:${num(style.fontSizePt)}pt`);
    lines.push(`${scope} [data-role="${role}"]{${props.join(';')}}`);
  }
  return lines.join('\n  ');
}
