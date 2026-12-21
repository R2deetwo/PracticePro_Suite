/**
 * paginationContinuation.test.ts — the LINE-LEVEL continuation engine
 * (draftpro/pagination/continuation.ts) behind the DraftPro page fix.
 *
 * The owner's screenshot showed body text reaching the bottom of a page and
 * being sliced mid-line above the footer: a paragraph that does not fit the
 * remaining space could not be split (the old flow engine only moved WHOLE
 * blocks), so it overflowed into the inter-page gutter and was cut.
 *
 * The continuation engine fixes it WITHOUT mutating the document: a spacer is
 * inserted at the start of the first line that no longer fits, so that line
 * and everything after it continue at the NEXT page's content top.
 *
 * Numbers below use the real layout contract:
 *   page stride = 1123 (A4 height) + 40 (sheet gap) = 1163
 *   first content top = 94 (margin) + 80 (header reserve) = 174
 *   usable height = 1123 - 2*94 - 80 - 40 = 815  → page 0 bottom = 989
 */
import { describe, it, expect } from 'vitest';
import { computeContinuations, continuationPushTotal, type LineBox } from '../../../src/components/documents/draftpro/pagination/continuation';

const LAYOUT = { pageStride: 1163, firstContentTop: 174, usableHeight: 815 };

/** A run of 24px lines starting at `start`, positions every 10 chars. */
function lines(start: number, count: number, height = 24): LineBox[] {
    return Array.from({ length: count }, (_, i) => ({
        pos: i * 10,
        top: start + i * height,
        height,
    }));
}

describe('continuation — a paragraph that crosses the page bottom', () => {
    it('inserts ONE spacer at the first line that no longer fits', () => {
        // Lines at 900, 924, 948 fit on page 0 (948+24 = 972 ≤ 989);
        // the line at 972 would end at 996 > 989 → it continues on page 1.
        const ins = computeContinuations(lines(900, 6), LAYOUT);
        expect(ins).toHaveLength(1);
        expect(ins[0].pos).toBe(30);                    // the 4th line (i = 3)
        expect(ins[0].fromPage).toBe(0);
        expect(ins[0].toPage).toBe(1);
        // Pushed exactly to page 1's content top: 1163 + 174 = 1337.
        expect(ins[0].push).toBe(1337 - 972);
    });

    it('leaves a paragraph that fits entirely alone', () => {
        expect(computeContinuations(lines(200, 20), LAYOUT)).toEqual([]);
    });

    it('a paragraph spanning several pages gains one spacer per page boundary', () => {
        const ins = computeContinuations(lines(200, 120), LAYOUT); // 120 lines × 24px ≈ 2880px
        expect(ins.length).toBeGreaterThanOrEqual(2);
        // Positions strictly increase (one break per boundary, in order).
        for (let i = 1; i < ins.length; i++) expect(ins[i].pos).toBeGreaterThan(ins[i - 1].pos);
        // Every push lands its line on the next page's content top.
        for (const x of ins) expect(x.push).toBeGreaterThan(0);
        expect(continuationPushTotal(ins)).toBe(ins.reduce((s, x) => s + x.push, 0));
    });

    it('does not double-push a line that already sits at the next page top', () => {
        // A line starting exactly at 1337 (page 1 content top) is already placed.
        const ins = computeContinuations([{ pos: 0, top: 1337, height: 24 }], LAYOUT);
        expect(ins).toEqual([]);
    });

    it('pushes to the SECOND page when the paragraph starts on page 1', () => {
        // Page 1 runs 1337 → 2152. Lines 2100, 2124 fit (2148 ≤ 2152); 2148 crosses.
        const ins = computeContinuations(lines(2100, 4), LAYOUT);
        expect(ins).toHaveLength(1);
        expect(ins[0].fromPage).toBe(1);
        expect(ins[0].toPage).toBe(2);
        expect(ins[0].push).toBe(2 * 1163 + 174 - 2148);
    });

    it('is pure — the input line boxes are not mutated', () => {
        const input = lines(900, 6);
        const before = JSON.stringify(input);
        computeContinuations(input, LAYOUT);
        expect(JSON.stringify(input)).toBe(before);
    });
});
