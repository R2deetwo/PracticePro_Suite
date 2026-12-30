// @vitest-environment jsdom
/**
 * docxTypography.test.ts — the DOCX writer must carry the role spacing.
 *
 * The defect this round fixes: the exporter ignored `line-height`,
 * `margin-top` and `margin-bottom` entirely, and its default paragraph style
 * was w:line="259" (≈1.08) while the print stylesheet was 1.5. A document that
 * looked correct in DraftPro therefore exported with different spacing.
 *
 * These tests convert real role-tagged HTML through the real exporter and
 * assert the Word paragraph properties (w:spacing, w:keepNext, w:keepLines,
 * w:ind) — not the source code.
 */
import { describe, it, expect } from 'vitest';
import { convertHtmlToOoxml } from '../../../src/utils/docxExport';

const ROLE_HTML = `
<p data-role="caption" style="line-height:1;margin-top:0pt;margin-bottom:0pt;text-align:center">IN THE HIGH COURT OF LAGOS STATE</p>
<p data-role="body" style="line-height:1.5;margin-top:0pt;margin-bottom:8pt;text-align:justify">1. The Claimant is a company incorporated in Nigeria.</p>
<p data-role="subparagraph" style="line-height:1.5;margin-top:0pt;margin-bottom:4pt;margin-left:12.7mm;text-indent:-12.7mm">(a) The Defendant contracted to deliver the goods.</p>
<blockquote data-role="blockQuote" style="line-height:1;margin-left:12.7mm">A party who fails to deliver bears the cost of cover.</blockquote>
<h3 data-role="heading" style="line-height:1;margin-top:12pt;margin-bottom:6pt;break-after:avoid">ISSUES FOR DETERMINATION</h3>
<p data-role="body" style="line-height:1.5;margin-top:0pt;margin-bottom:8pt;text-align:justify">The first issue is whether the contract was performed.</p>
<p data-role="signature" style="line-height:1;margin-top:12pt;break-inside:avoid">________________________</p>
`;

describe('DOCX export — role spacing parity', () => {
  it('writes 240ths of a line per role (caption single, body 1.5, quote single)', () => {
    const { paragraphs } = convertHtmlToOoxml(ROLE_HTML, { profile: 'court_process' });
    const xml = paragraphs.join('');
    expect(xml).toMatch(/<w:spacing[^>]*w:line="240"[^>]*\/>[\s\S]{0,200}IN THE HIGH COURT/);
    expect(xml).toMatch(/<w:spacing[^>]*w:line="360"[^>]*\/>[\s\S]{0,200}1\. The Claimant/);
    expect(xml).toMatch(/<w:spacing[^>]*w:line="240"[^>]*\/>[\s\S]{0,300}A party who fails/);
  });

  it('writes before/after in twips', () => {
    const { paragraphs } = convertHtmlToOoxml(ROLE_HTML, { profile: 'court_process' });
    const xml = paragraphs.join('');
    expect(xml).toMatch(/<w:spacing[^>]*w:before="0"[^>]*w:after="160"[^>]*\/>[\s\S]{0,200}1\. The Claimant/);
    expect(xml).toMatch(/<w:spacing[^>]*w:before="240"[^>]*w:after="120"[^>]*\/>[\s\S]{0,200}ISSUES FOR DETERMINATION/);
  });

  it('writes keepNext on headings and keepLines on signature blocks', () => {
    const { paragraphs } = convertHtmlToOoxml(ROLE_HTML, { profile: 'court_process' });
    const xml = paragraphs.join('');
    expect(xml).toMatch(/<w:keepNext\/>[\s\S]{0,200}ISSUES FOR DETERMINATION/);
    expect(xml).toMatch(/<w:keepLines\/>[\s\S]{0,200}________________________/);
  });

  it('writes hanging indents for subparagraphs and left indents for quotes', () => {
    const { paragraphs } = convertHtmlToOoxml(ROLE_HTML, { profile: 'court_process' });
    const xml = paragraphs.join('');
    expect(xml).toMatch(/<w:ind w:left="720" w:hanging="720"\/>[\s\S]{0,200}\(a\) The Defendant/);
    expect(xml).toMatch(/<w:ind w:left="720" w:hanging="0"\/>[\s\S]{0,300}A party who fails/);
  });

  it('lets a manual inline override win over the role default', () => {
    const { paragraphs } = convertHtmlToOoxml(
      '<p data-role="body" style="line-height:2;margin-bottom:20pt">Manual adjustment.</p>',
      { profile: 'court_process' }
    );
    const xml = paragraphs.join('');
    expect(xml).toContain('w:line="480"');
    expect(xml).toContain('w:after="400"');
  });

  it('defaults an untagged paragraph to the 1.5 body line (360)', () => {
    const { paragraphs } = convertHtmlToOoxml('<p>No role tag.</p>', { profile: 'court_process' });
    const xml = paragraphs.join('');
    expect(xml).toMatch(/<w:spacing[^>]*w:line="360"/);
  });
});
