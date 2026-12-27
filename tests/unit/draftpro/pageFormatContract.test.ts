/**
 * pageFormatContract.test.ts — pins EVERY value of the single layout
 * contract (utils/pageFormat.ts). Master brief §10.1 / Appendix B-3: the
 * contract is the one source of page geometry for canvas, print preview,
 * PDF and DOCX — any change to these numbers must be a deliberate,
 * visible decision, not drift.
 */
import { describe, it, expect } from 'vitest';
import {
    A4,
    PAGE_MARGIN,
    A4_CONTENT_PX,
    A4_SHEET_PX,
    PAGE_TYPOGRAPHY,
    PAGE_CSS_PRINT,
    PAGE_CSS_SHEET,
    ooxmlSectionProperties,
    PAGE_HEADER_RESERVE_PX,
    PAGE_FOOTER_RESERVE_PX,
    PAGE_SHEET_GAP_PX,
} from '../../../src/utils/pageFormat';

describe('pageFormat — the single A4 layout contract', () => {
    it('A4 physical sheet: mm and OOXML twips (never US Letter)', () => {
        expect(A4.widthMm).toBe(210);
        expect(A4.heightMm).toBe(297);
        expect(A4.widthTwips).toBe(11906);
        expect(A4.heightTwips).toBe(16838);
        // the pre-V4 US Letter regression must never return
        expect(A4.widthTwips).not.toBe(12240);
        expect(A4.heightTwips).not.toBe(15840);
    });

    it('25mm margins in every unit — including the px fix (was 944.88, 10× wrong)', () => {
        expect(PAGE_MARGIN.mm).toBe(25);
        expect(PAGE_MARGIN.twips).toBe(1417);
        // 25mm at 96dpi = 25 / 25.4 * 96 ≈ 94.49px. The old value 944.88
        // was wrong by a factor of 10 and unreferenced — a latent trap.
        expect(PAGE_MARGIN.px).toBeCloseTo(94.49, 2);
        expect(PAGE_MARGIN.px).not.toBe(944.88);
        expect(PAGE_MARGIN.px).toBeLessThan(96); // canvas no longer claims a 1-inch margin
    });

    it('A4 sheet and content box in CSS px at 96dpi', () => {
        expect(A4_SHEET_PX.width).toBe(794);
        expect(A4_SHEET_PX.height).toBe(1123);
        expect(A4_CONTENT_PX.width).toBe(605); // round(160mm / 25.4 × 96)
        expect(A4_CONTENT_PX.height).toBe(934); // round(247mm / 25.4 × 96) — the in-code comment said 933; the pin is the real value
    });

    it('editor chrome contract: header/footer reserves and sheet gap', () => {
        expect(PAGE_HEADER_RESERVE_PX).toBe(80);
        expect(PAGE_FOOTER_RESERVE_PX).toBe(40);
        expect(PAGE_SHEET_GAP_PX).toBe(40);
    });

    it('Nigerian legal practice typography: Times New Roman 12pt, 1.5 line height', () => {
        expect(PAGE_TYPOGRAPHY.fontFamily).toContain('Times New Roman');
        expect(PAGE_TYPOGRAPHY.fontSizePt).toBe(12);
        expect(PAGE_TYPOGRAPHY.lineHeight).toBe(1.5);
    });

    it('shared print CSS pins A4, 25mm margins and page-break control', () => {
        expect(PAGE_CSS_PRINT).toContain('size: A4');
        expect(PAGE_CSS_PRINT).toContain('margin: 25mm 25mm 25mm 25mm');
        expect(PAGE_CSS_PRINT).toContain('.page-break');
        expect(PAGE_CSS_PRINT).toContain('orphans: 2');
        expect(PAGE_CSS_PRINT).toContain('widows: 2');
        expect(PAGE_CSS_PRINT).toContain('break-inside: avoid');
    });

    it('print breaks paragraphs like the on-screen preview (parity, 2026-12-27)', () => {
        // Whole-paragraph/table break avoidance left large blank bands at
        // printed page bottoms and disagreed with the preview, which splits
        // paragraphs (the continuation engine). Rows and list items stay
        // atomic; table headers repeat; paragraphs flow with orphans/widows.
        expect(PAGE_CSS_PRINT).not.toMatch(/p\s*\{[^}]*page-break-inside:\s*avoid/);
        expect(PAGE_CSS_PRINT).not.toMatch(/table\s*\{[^}]*break-inside:\s*avoid/);
        expect(PAGE_CSS_PRINT).toMatch(/tr\s*\{[^}]*break-inside:\s*avoid/);
        expect(PAGE_CSS_PRINT).toContain('thead { display: table-header-group; }');
    });

    it('sheet CSS (preview panes) shares the same geometry and typography', () => {
        expect(PAGE_CSS_SHEET).toContain('width: 210mm');
        expect(PAGE_CSS_SHEET).toContain('padding: 25mm');
        expect(PAGE_CSS_SHEET).toContain(`font-size: ${PAGE_TYPOGRAPHY.fontSizePt}pt`);
    });

    it('OOXML sectPr carries A4 + 25mm so the DOCX paginates like the canvas', () => {
        const sect = ooxmlSectionProperties();
        expect(sect).toContain('w:w="11906"');
        expect(sect).toContain('w:h="16838"');
        expect(sect).toContain(`w:top="${PAGE_MARGIN.twips}"`);
        expect(sect).toContain(`w:left="${PAGE_MARGIN.twips}"`);
        expect(sect).not.toContain('12240'); // US Letter must never return
    });

    it('the px margin, sheet and content numbers are mutually consistent', () => {
        // sheet = content + 2×margin (±1px rounding on each dimension)
        expect(Math.abs(A4_SHEET_PX.width - 2 * Math.round(PAGE_MARGIN.px) - A4_CONTENT_PX.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(A4_SHEET_PX.height - 2 * Math.round(PAGE_MARGIN.px) - A4_CONTENT_PX.height)).toBeLessThanOrEqual(1);
    });
});
