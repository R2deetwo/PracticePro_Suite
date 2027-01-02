/**
 * typography.test.ts — the role registry contract (DraftPro typography round).
 *
 * Pins:
 *   1. every profile defines every role (a missing role would fall back to an
 *      undefined style and crash the renderer);
 *   2. the house defaults are differentiated by role and by document type —
 *      the central defect this round fixes (all seven profiles used to share
 *      lineHeight 1.5);
 *   3. presets scale body-class roles only, never captions/signatures/jurats;
 *   4. court overrides require a citation (no invented legal specifics) and
 *      merge over the defaults;
 *   5. the DOCX unit conversions are exact (Word: 240 = single, 20 twips/pt).
 */
import { describe, it, expect } from 'vitest';
import {
  ROLE_STYLES,
  SPACING_PRESETS,
  BODY_CLASS_ROLES,
  applyPreset,
  resolveProfile,
  getRoleStyle,
  registerCourtOverride,
  listCourtOverrides,
  getCourtOverride,
  roleForBlockKind,
  roleStyleToDocx,
  roleStyleToInline,
  getRoleStyleCss,
  type SpacingRole,
} from '../../../src/legal/drafting/typography';
import type { DocumentProfileId } from '../../../src/components/documents/draftpro/documentProfiles';

const ALL_ROLES: SpacingRole[] = [
  'caption', 'party', 'processTitle', 'heading', 'body', 'subparagraph', 'blockQuote',
  'recital', 'dateLine', 'signature', 'franking', 'service', 'jurat', 'letterAddress',
  'tableText', 'footnote',
];
const ALL_PROFILES: DocumentProfileId[] = [
  'court_process', 'affidavit', 'written_address', 'legal_opinion', 'contract',
  'formal_letter', 'general',
];

describe('role registry completeness', () => {
  it('defines every role for every profile', () => {
    for (const profile of ALL_PROFILES) {
      for (const role of ALL_ROLES) {
        const style = ROLE_STYLES[profile][role];
        expect(style, `${profile}.${role}`).toBeTruthy();
        expect(style.lineHeight).toBeGreaterThan(0);
        expect(style.beforePt).toBeGreaterThanOrEqual(0);
        expect(style.afterPt).toBeGreaterThanOrEqual(0);
        expect(['left', 'center', 'right', 'justify']).toContain(style.align);
      }
    }
  });
});

describe('differentiated defaults (the defect this round fixes)', () => {
  it('court process: caption/party single-spaced, body 1.5, block quote single', () => {
    expect(getRoleStyle('court_process', 'caption').lineHeight).toBe(1);
    expect(getRoleStyle('court_process', 'party').lineHeight).toBe(1);
    expect(getRoleStyle('court_process', 'body').lineHeight).toBe(1.5);
    expect(getRoleStyle('court_process', 'blockQuote').lineHeight).toBe(1);
    expect(getRoleStyle('court_process', 'blockQuote').indentLeftMm).toBeGreaterThan(0);
  });

  it('contract body is denser than a pleading (1.15 vs 1.5)', () => {
    expect(getRoleStyle('contract', 'body').lineHeight).toBe(1.15);
    expect(getRoleStyle('contract', 'body').lineHeight).toBeLessThan(getRoleStyle('court_process', 'body').lineHeight);
  });

  it('headings keep with the next block; signature/jurat stay together', () => {
    for (const profile of ALL_PROFILES) {
      expect(getRoleStyle(profile, 'heading').keepWithNext, `${profile} heading`).toBe(true);
      expect(getRoleStyle(profile, 'signature').keepTogether, `${profile} signature`).toBe(true);
      expect(getRoleStyle(profile, 'jurat').keepTogether, `${profile} jurat`).toBe(true);
    }
  });

  it('written address headings are caps and keep with next', () => {
    const style = getRoleStyle('written_address', 'heading');
    expect(style.caps).toBe(true);
    expect(style.keepWithNext).toBe(true);
  });
});

describe('presets', () => {
  it('scales body-class roles only', () => {
    const compact = applyPreset(ROLE_STYLES.court_process, 'compact');
    expect(compact.body.lineHeight).toBe(1.15);
    expect(compact.subparagraph.lineHeight).toBe(1.15);
    expect(compact.recital.lineHeight).toBe(1.15);
    expect(compact.caption.lineHeight).toBe(ROLE_STYLES.court_process.caption.lineHeight);
    expect(compact.signature.lineHeight).toBe(ROLE_STYLES.court_process.signature.lineHeight);
    expect(compact.jurat.lineHeight).toBe(ROLE_STYLES.court_process.jurat.lineHeight);
  });

  it('exposes compact 1.15 / standard 1.5 / court 2.0', () => {
    expect(SPACING_PRESETS.compact.bodyLineHeight).toBe(1.15);
    expect(SPACING_PRESETS.standard.bodyLineHeight).toBe(1.5);
    expect(SPACING_PRESETS.court.bodyLineHeight).toBe(2.0);
  });

  it('never lists a structural role as body-class', () => {
    expect(BODY_CLASS_ROLES).not.toContain('caption');
    expect(BODY_CLASS_ROLES).not.toContain('signature');
    expect(BODY_CLASS_ROLES).not.toContain('jurat');
  });
});

describe('court overrides (no invented legal specifics)', () => {
  it('refuses an override without a citation', () => {
    expect(() => registerCourtOverride({ court: 'Some Court', citation: '', styles: {} })).toThrow();
  });

  it('merges a cited override over the defaults', () => {
    registerCourtOverride({
      court: 'Test Court of Appeal',
      citation: 'Test Rules 2026, Order 1 r1 (fixture)',
      styles: { body: { ...ROLE_STYLES.written_address.body, lineHeight: 2.0 } },
    });
    const resolved = resolveProfile('written_address', { court: 'Test Court of Appeal' });
    expect(resolved.body.lineHeight).toBe(2.0);
    expect(getCourtOverride('Test Court of Appeal')?.citation).toContain('fixture');
    expect(listCourtOverrides().length).toBeGreaterThan(0);
  });

  it('ships the owner-supplied Court of Appeal rule (Order 18 r3(6))', () => {
    const override = getCourtOverride('Court of Appeal');
    expect(override).toBeTruthy();
    expect(override!.citation).toBe('Court of Appeal Rules 2011, Order 18 r3(6)');
    const resolved = resolveProfile('written_address', { court: 'Court of Appeal' });
    // "at least single" — the registry body (1.5) satisfies the floor.
    expect(resolved.body.lineHeight).toBeGreaterThanOrEqual(1);
    // 12 point body-class sizes are pinned by the rule.
    expect(resolved.body.fontSizePt).toBe(12);
    expect(resolved.heading.fontSizePt).toBe(12);
    // A court without a verified override keeps the house defaults.
    expect(resolveProfile('written_address').body.fontSizePt).toBeUndefined();
  });

  it('does not match a different court', () => {
    expect(getCourtOverride('Unrelated High Court')).toBeUndefined();
    expect(resolveProfile('written_address', { court: 'Unrelated High Court' }).body.lineHeight)
      .toBe(ROLE_STYLES.written_address.body.lineHeight);
  });
});

describe('DOCX unit conversion', () => {
  it('converts multiples, points and millimetres to Word units', () => {
    const docx = roleStyleToDocx({
      lineHeight: 1.5, beforePt: 0, afterPt: 8, align: 'justify',
      indentLeftMm: 12.7, hangingMm: 12.7, keepWithNext: true, keepTogether: true,
    });
    expect(docx.line).toBe(360);
    expect(docx.before).toBe(0);
    expect(docx.after).toBe(160);
    expect(docx.keepNext).toBe(true);
    expect(docx.keepLines).toBe(true);
    expect(docx.indLeftTwips).toBe(720);
    expect(docx.hangingTwips).toBe(720);
  });

  it('1.15 is 276 and single is 240', () => {
    expect(roleStyleToDocx({ lineHeight: 1.15, beforePt: 0, afterPt: 0, align: 'left' }).line).toBe(276);
    expect(roleStyleToDocx({ lineHeight: 1, beforePt: 0, afterPt: 0, align: 'left' }).line).toBe(240);
  });
});

describe('serialisation', () => {
  it('inline CSS carries line height, spacing, indents and keep rules', () => {
    const css = roleStyleToInline({
      lineHeight: 1, beforePt: 12, afterPt: 6, align: 'center',
      keepWithNext: true, bold: true, caps: true,
    });
    expect(css).toContain('line-height:1');
    expect(css).toContain('margin-top:12pt');
    expect(css).toContain('margin-bottom:6pt');
    expect(css).toContain('text-align:center');
    expect(css).toContain('break-after:avoid');
    expect(css).toContain('font-weight:700');
    expect(css).toContain('text-transform:uppercase');
  });

  it('role CSS emits a selector per role', () => {
    const css = getRoleStyleCss('court_process', '.page-sheet');
    expect(css).toContain('.page-sheet [data-role="caption"]');
    expect(css).toContain('.page-sheet [data-role="body"]');
    expect(css).toContain('line-height:1.5');
  });

  it('maps block kinds to roles', () => {
    expect(roleForBlockKind('courtHeading')).toBe('caption');
    expect(roleForBlockKind('partiesBlock')).toBe('party');
    expect(roleForBlockKind('section')).toBe('heading');
    expect(roleForBlockKind('jurat')).toBe('jurat');
    expect(roleForBlockKind('signature')).toBe('signature');
    expect(roleForBlockKind('unknown')).toBe('body');
  });
});
