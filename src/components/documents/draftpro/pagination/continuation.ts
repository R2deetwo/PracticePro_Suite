/**
 * draftpro/pagination/continuation.ts — LINE-LEVEL page continuation.
 *
 * THE DEFECT THIS FIXES (owner screenshot): a paragraph that starts near the
 * bottom of a page and is taller than the space left used to keep flowing —
 * its text ran past the printable area into the inter-page gutter and was
 * visually sliced at the footer. The old flow engine could only move WHOLE
 * blocks (margin-top jumps), so an over-tall block could never be split.
 *
 * THE APPROACH: keep ONE document, ONE editor instance, and never mutate the
 * content. A paragraph that crosses a page boundary is continued by inserting
 * a BLOCK-LEVEL SPACER WIDGET at the start of the first line that no longer
 * fits: the line and everything after it are pushed down to the NEXT page's
 * content top. The paragraph stays a single text block in the document model
 * (no text nodes are split, no page-break nodes are inserted, copy/paste and
 * undo are untouched) while the rendered page stays whole — nothing is cut,
 * nothing is hidden.
 *
 * The geometry is pure so it is unit-testable without a browser:
 *   `computeContinuations(lines, boundaries)` takes the measured line boxes of
 *   one block and the page usable-bottoms it crosses, and returns the spacer
 *   insertions (position + push) that move each overflowing line to the next
 *   page's content top.
 *
 * Lines are processed in document order; a push applied to line k also shifts
 * every later line in the same block, which the simulation tracks so a
 * paragraph spanning three pages produces exactly two spacers.
 */
export interface LineBox {
    /** ProseMirror position of the START of this rendered line. */
    pos: number;
    /** Top of the line box in document (unscaled) coordinates. */
    top: number;
    /** Height of the line box. */
    height: number;
}

export interface ContinuationInsertion {
    /** ProseMirror position where the spacer widget is inserted. */
    pos: number;
    /** Push height in px: moves the line to the next page's content top. */
    push: number;
    /** The page the line was pushed FROM (diagnostics + tests). */
    fromPage: number;
    /** The page the line lands on. */
    toPage: number;
}

export interface ContinuationLayout {
    pageStride: number;
    firstContentTop: number;
    usableHeight: number;
}

/**
 * Compute the spacer insertions for one block.
 *
 * `lines` are the block's rendered line boxes in document order (measured with
 * no continuation spacers applied). `layout` is the same contract the flow
 * engine uses. The first page boundary the block crosses is derived from the
 * first line's top; every later boundary follows at page-stride intervals.
 */
export function computeContinuations(
    lines: LineBox[],
    layout: ContinuationLayout,
): ContinuationInsertion[] {
    const { pageStride, firstContentTop, usableHeight } = layout;
    if (lines.length === 0) return [];

    const insertions: ContinuationInsertion[] = [];
    let cumulativePush = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // The line's effective top once earlier pushes in this block apply.
        const top = line.top + cumulativePush;
        const page = Math.max(0, Math.floor((top - firstContentTop) / pageStride));
        const usableBottom = page * pageStride + firstContentTop + usableHeight;
        const nextContentTop = (page + 1) * pageStride + firstContentTop;

        // A line that starts exactly at the next page's content top (because an
        // earlier push landed it there) is already correctly placed.
        if (top >= nextContentTop - 1) continue;
        // Does the line's own box cross the usable bottom of its page?
        if (top + line.height > usableBottom + 1) {
            const push = Math.max(0, Math.round(nextContentTop - top));
            insertions.push({ pos: line.pos, push, fromPage: page, toPage: page + 1 });
            cumulativePush += push;
        }
    }

    return insertions;
}

/**
 * The total height a block gains from its continuation spacers — the flow
 * engine needs it to place the FOLLOWING blocks correctly (the spacers push
 * everything after them down).
 */
export function continuationPushTotal(insertions: ContinuationInsertion[]): number {
    return insertions.reduce((sum, ins) => sum + ins.push, 0);
}
