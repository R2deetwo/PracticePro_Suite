/**
 * htmlPagePreviewPagination.test.ts — rebuild audit B-2: the stored-content
 * preview no longer runs a private character-count engine with its own A4
 * constants; it splits real page breaks, keeps blocks whole, and derives its
 * page geometry from the shared contract (utils/pageFormat.ts).
 */
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { paginateHtml, splitBlocks, HEURISTIC_CHARS_PER_PAGE, MEASURE_SHEET_CSS } from '../../../src/components/documents/draftpro/pagination/measure';
import { A4_SHEET_PX, PAGE_MARGIN, PAGE_TYPOGRAPHY } from '../../../src/utils/pageFormat';

describe('HtmlPagePreview pagination — shared contract', () => {
    it('splits top-level blocks and keeps loose text', () => {
        const blocks = splitBlocks('<p>One</p>loose<ul><li>a</li><li>b</li></ul><h2>Head</h2>');
        expect(blocks).toHaveLength(5);
        expect(blocks[1]).toBe('<p>loose</p>');
        expect(blocks[2]).toContain('<li>a</li>');
    });

    it('always starts a new page at an explicit page break', () => {
        const pages = paginateHtml('<p>Section one</p><div data-type="page-break"></div><p>Section two</p>');
        expect(pages).toHaveLength(2);
        expect(pages[0]).toContain('Section one');
        expect(pages[1]).toContain('Section two');
    });

    it('falls back to a contract-derived heuristic without layout (jsdom)', () => {
        expect(HEURISTIC_CHARS_PER_PAGE).toBeGreaterThan(1000);
        expect(HEURISTIC_CHARS_PER_PAGE).toBeLessThan(6000);
        const para = '<p>' + 'x'.repeat(100) + '</p>';
        const pages = paginateHtml(para.repeat(80));
        expect(pages.length).toBeGreaterThan(1);
        // every block survives exactly once
        const total = pages.join('').split('<p>').length - 1;
        expect(total).toBe(80);
    });

    it('gives an oversized block its own page', () => {
        const big = '<p>' + 'y'.repeat(HEURISTIC_CHARS_PER_PAGE + 10) + '</p>';
        const pages = paginateHtml(`<p>small</p>${big}<p>tail</p>`);
        expect(pages.some((p) => p.startsWith('<p>yyy'))).toBe(true);
        expect(pages.join('')).toContain('<p>small</p>');
        expect(pages.join('')).toContain('<p>tail</p>');
    });

    it('returns a placeholder for empty content and sanitises input', () => {
        expect(paginateHtml('')).toEqual([expect.stringContaining('No content on this page')]);
        const pages = paginateHtml('<p>ok</p><script>alert(1)</script>', (s) => s.replace(/<script>.*?<\/script>/g, ''));
        expect(pages.join('')).not.toContain('<script>');
    });

    it('uses the contract typography and A4 geometry for the measuring sheet', () => {
        expect(MEASURE_SHEET_CSS).toContain(PAGE_TYPOGRAPHY.fontFamily);
        expect(MEASURE_SHEET_CSS).toContain(`font-size: ${PAGE_TYPOGRAPHY.fontSizePt}pt`);
        expect(A4_SHEET_PX.width).toBe(794);
        expect(Math.round(PAGE_MARGIN.px)).toBe(94);
    });
});
