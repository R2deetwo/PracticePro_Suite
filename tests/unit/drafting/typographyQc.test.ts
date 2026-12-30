/**
 * typographyQc.test.ts — deterministic layout quality checks.
 *
 * These are presentation defects, not legal errors: a heading stranded at a
 * page foot, a signature or jurat split across pages, blank paragraphs used
 * as spacing, more than one font family, missing widow/orphan control.
 */
import { describe, it, expect } from 'vitest';
import { typographyQc } from '../../../src/legal/drafting/typographyQc';

const CLEAN = `
<p data-role="caption" style="line-height:1;margin-bottom:0pt;text-align:center;break-after:avoid">IN THE HIGH COURT OF LAGOS STATE</p>
<p data-role="body" style="line-height:1.5;margin-bottom:8pt;text-align:justify">1. The Claimant is a company incorporated in Nigeria.</p>
<h3 data-role="heading" style="line-height:1;margin-top:12pt;margin-bottom:6pt;break-after:avoid">ISSUES FOR DETERMINATION</h3>
<p data-role="body" style="line-height:1.5;margin-bottom:8pt;text-align:justify;break-after:avoid">The first issue is whether the contract was performed.</p>
<p data-role="signature" style="line-height:1;margin-top:12pt;break-inside:avoid">________________________</p>
`;

describe('typographyQc — clean document', () => {
  it('passes a role-tagged document with the print CSS', () => {
    const result = typographyQc(CLEAN, 'p { orphans: 2; widows: 2; }');
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });
});

describe('typographyQc — defects', () => {
  it('flags a heading without keep-with-next', () => {
    const result = typographyQc('<h3 data-role="heading" style="line-height:1">ISSUES</h3><p>Body.</p>', '');
    expect(result.issues.map((i) => i.id)).toContain('heading-not-kept');
  });

  it('flags a heading at the end of the document', () => {
    const result = typographyQc('<p>Body.</p><h3 data-role="heading" style="break-after:avoid">ISSUES</h3>', '');
    expect(result.issues.map((i) => i.id)).toContain('heading-at-end');
  });

  it('flags a signature block that can split and an orphaned preceding paragraph', () => {
    const result = typographyQc(
      '<p data-role="body">The Claimant claims:</p><p data-role="signature">________________________</p>',
      ''
    );
    const ids = result.issues.map((i) => i.id);
    expect(ids).toContain('signature-split');
    expect(ids).toContain('signature-orphaned');
  });

  it('flags consecutive blank paragraphs', () => {
    const result = typographyQc('<p>First.</p><p></p><p></p><p>Second.</p>', '');
    expect(result.issues.map((i) => i.id)).toContain('blank-paragraph-spacing');
  });

  it('flags more than one font family', () => {
    const result = typographyQc(
      '<p style="font-family:Arial">A.</p><p style="font-family:Calibri">B.</p>',
      'p { orphans: 2; widows: 2; }'
    );
    expect(result.issues.map((i) => i.id)).toContain('multiple-font-families');
  });

  it('flags a print stylesheet without widow/orphan control', () => {
    const result = typographyQc('<p>Body.</p>', 'p { margin: 0; }');
    expect(result.issues.map((i) => i.id)).toContain('missing-widow-orphan-control');
  });

  it('reports severity drafting_defect on every issue', () => {
    const result = typographyQc('<h3 data-role="heading">ISSUES</h3>', '');
    expect(result.issues.length).toBeGreaterThan(0);
    for (const issue of result.issues) expect(issue.severity).toBe('drafting_defect');
  });
});
