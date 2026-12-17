/**
 * paginationFlow.test.ts — the pagination RULES of the rebuilt DraftPro
 * canvas (draftpro/pagination/flow.ts), exercised without a browser.
 * These are the master brief §10.3 acceptance rules:
 *   keep-with-next · keep-together · explicit page breaks · oversized flow.
 */
import { describe, it, expect } from 'vitest';
import { assignPages, type FlowNode, type FlowLayout } from '../../../src/components/documents/draftpro/pagination/flow';

// Real contract numbers: page 1123, gap 40 → stride 1163; margin 94 +
// header 80 = first content top 174; usable = 1123 - 2×94 - 80 - 40 = 815.
const LAYOUT: FlowLayout = {
    pageStride: 1163,
    firstContentTop: 174,
    usableHeight: 815,
};

const stacked = (specs: Array<{ height: number } & Partial<FlowNode>>): FlowNode[] => {
    let cursor = LAYOUT.firstContentTop;
    return specs.map((sp, i) => {
        const naturalTop = sp.naturalTop ?? cursor;
        cursor = naturalTop + sp.height;
        return {
            pos: sp.pos ?? i * 10,
            nodeSize: sp.nodeSize ?? 10,
            naturalTop,
            height: sp.height,
            isPageBreak: sp.isPageBreak,
            isHeading: sp.isHeading,
            keepTogetherStart: sp.keepTogetherStart,
            keepTogetherEnd: sp.keepTogetherEnd,
        };
    });
};

describe('assignPages — ordinary flow', () => {
    it('a document that fits on one page produces no jumps and page 0', () => {
        const nodes = stacked([
            { height: 200 }, { height: 200 }, { height: 200 },
        ]);
        const out = assignPages(nodes, LAYOUT);
        expect(out.every((a) => a.page === 0 && a.jump === 0)).toBe(true);
    });

    it('a block that crosses the usable bottom is pushed to the next page with a jump', () => {
        // usable = 815 → 174+815 = 989. Three 300px blocks: 174..474, 474..774,
        // 774..1074 — the third crosses 989 and must move to page 1 top (1337).
        const nodes = stacked([{ height: 300 }, { height: 300 }, { height: 300 }]);
        const out = assignPages(nodes, LAYOUT);
        expect(out[0].page).toBe(0);
        expect(out[1].page).toBe(0);
        expect(out[2].page).toBe(1);
        expect(out[2].jump).toBeGreaterThan(0);
        // the jump lands the block exactly at the next page's content top
        expect(774 + out[2].jump).toBe(174 + 1163);
    });

    it('a block already at its page top is never pushed (no infinite jump loop)', () => {
        const nodes = stacked([{ height: 900 }]); // taller than usable 815
        const out = assignPages(nodes, LAYOUT);
        expect(out[0].page).toBe(0);
        expect(out[0].jump).toBe(0); // flows naturally — never overlapped
    });
});

describe('assignPages — keep-with-next (anti-orphan headings)', () => {
    it('a heading stranded at the bottom of a page moves WITH its following block', () => {
        // 780px paragraph + 15px heading ends at 969; a 100px block after it
        // crosses the 989 bottom → block pushed to page 1 → the heading,
        // though it FITS, must follow (no stranded heading).
        const nodes = stacked([
            { height: 780 },
            { height: 15, isHeading: true },
            { height: 100 },
        ]);
        const out = assignPages(nodes, LAYOUT);
        expect(out[2].page).toBe(1);
        expect(out[1].page).toBe(1); // heading moved with it
        expect(out[1].jump).toBeGreaterThan(0);
        expect(out[0].page).toBe(0);
    });

    it('a heading whose following block fits is left alone', () => {
        const nodes = stacked([
            { height: 300 },
            { height: 15, isHeading: true },
            { height: 100 },
        ]);
        const out = assignPages(nodes, LAYOUT);
        expect(out.every((a) => a.page === 0)).toBe(true);
    });
});

describe('assignPages — keep-together (the affidavit jurat)', () => {
    it('a marked group that does not fit the remaining space moves as ONE unit', () => {
        // 800px paragraph, then a 4-line jurat group (~90px) that crosses 989.
        const nodes = stacked([
            { height: 800 },
            { height: 25, keepTogetherStart: true },
            { height: 25 },
            { height: 20 },
            { height: 20, keepTogetherEnd: true },
            { height: 100 },
        ]);
        const out = assignPages(nodes, LAYOUT);
        expect(out[1].page).toBe(1); // group start pushed
        expect(out[2].page).toBe(1); // …and the whole group travelled with it
        expect(out[3].page).toBe(1);
        expect(out[4].page).toBe(1);
        expect(out[1].jump).toBeGreaterThan(0);
        expect(out[2].jump).toBe(0); // only the first member carries the jump
    });

    it('a group that fits the remaining space is left in place', () => {
        const nodes = stacked([
            { height: 300 },
            { height: 25, keepTogetherStart: true },
            { height: 25 },
            { height: 20, keepTogetherEnd: true },
        ]);
        const out = assignPages(nodes, LAYOUT);
        expect(out.every((a) => a.page === 0)).toBe(true);
    });

    it('a group taller than a full page flows naturally (never an unfixable jump)', () => {
        const nodes = stacked([
            { height: 300 },
            { height: 400, keepTogetherStart: true },
            { height: 400 },
            { height: 400, keepTogetherEnd: true },
        ]);
        const out = assignPages(nodes, LAYOUT);
        // no jump on the group start: it cannot fit any single page
        expect(out[1].jump).toBe(0);
    });
});

describe('assignPages — explicit page breaks', () => {
    it('content after an explicit page break starts at the NEXT page content top', () => {
        const nodes = stacked([
            { height: 200 },
            { height: 12, isPageBreak: true },
            { height: 200 },
            { height: 200 },
        ]);
        const out = assignPages(nodes, LAYOUT);
        expect(out[0].page).toBe(0);
        expect(out[1].page).toBe(0); // the break node itself stays
        expect(out[2].page).toBe(1); // …but the following content jumps
        expect(out[2].jump).toBeGreaterThan(0);
        expect(out[3].page).toBe(1);
    });

    it('a break early in the page still forces the next page (never a half-empty merge)', () => {
        const nodes = stacked([
            { height: 12, isPageBreak: true },
            { height: 200 },
        ]);
        const out = assignPages(nodes, LAYOUT);
        expect(out[1].page).toBe(1);
        expect(out[1].jump).toBeGreaterThan(0);
    });
});

describe('assignPages — repagination stability', () => {
    it('content never moves to an EARLIER page than the blocks before it', () => {
        const nodes = stacked([
            { height: 500 },
            { height: 500 },
            { height: 500 },
            { height: 500 },
        ]);
        const out = assignPages(nodes, LAYOUT);
        for (let i = 1; i < out.length; i++) {
            expect(out[i].page).toBeGreaterThanOrEqual(out[i - 1].page);
        }
    });
});
