/**
 * draftpro/pagination/flow.ts — the PURE page-assignment engine behind the
 * editor's AutoPagination extension.
 *
 * Why pure: the DOM measurement (offsetTop/offsetHeight) only works in a real
 * browser, so the RULES live here where vitest can exercise every one of them
 * without jsdom layout:
 *   - ordinary flow: a block that fits stays; a block that crosses its page's
 *     usable bottom is pushed to the next page's content top (a margin-top
 *     "jump" decoration moves it in the DOM);
 *   - oversized blocks (taller than one usable page) flow naturally across the
 *     boundary — they can never fit on any page, and the old behaviour of
 *     jumping them caused text-on-text overlap;
 *   - keep-with-next: a heading must never strand at the bottom of a page
 *     away from its first following block;
 *   - keep-together: a marked group (e.g. the affidavit jurat) moves as one
 *     unit when it does not fit the remaining space;
 *   - explicit page breaks: a pageBreak node forces the following content to
 *     the next page's content top.
 *
 * The extension measures, calls assignPages, then applies the returned jumps
 * as ProseMirror decorations. All numbers come from utils/pageFormat.ts (the
 * single layout contract).
 */

export interface FlowNode {
    /** ProseMirror position of the top-level node. */
    pos: number;
    nodeSize: number;
    /** Measured layout height of the node's DOM box (unscaled px). */
    height: number;
    /** Natural (un-jumped) offsetTop of the node's DOM box. */
    naturalTop: number;
    /** True for explicit page-break nodes. */
    isPageBreak?: boolean;
    /** True for headings — keep with the next block. */
    isHeading?: boolean;
    /** True for the first node of a keep-together group. */
    keepTogetherStart?: boolean;
    /** True for the last node of a keep-together group. */
    keepTogetherEnd?: boolean;
}

export interface FlowLayout {
    pageStride: number;
    firstContentTop: number;
    usableHeight: number;
}

export interface FlowAssignment {
    pos: number;
    nodeSize: number;
    page: number;
    /** margin-top jump in px to move the node to its assigned position. */
    jump: number;
}

export function assignPages(nodes: FlowNode[], layout: FlowLayout): FlowAssignment[] {
    const { pageStride, firstContentTop, usableHeight } = layout;
    const pageContentTop = (page: number) => page * pageStride + firstContentTop;
    const pageUsableBottom = (page: number) =>
        page * pageStride + firstContentTop + usableHeight;

    const assignments: FlowAssignment[] = [];
    let prevSimBottom: number | null = null;
    let prevNaturalBottom: number | null = null;
    let lastPage = 0;
    // Set after an explicit page break: the NEXT node must land on this page
    // even though its natural DOM position is still on the earlier page.
    let forcedNextPage: number | null = null;

    const gapAfter = (node: FlowNode): number =>
        prevNaturalBottom === null ? 0 : Math.max(0, node.naturalTop - prevNaturalBottom);

    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];

        // ── Keep-together group: place the whole run as one unit. ──
        if (node.keepTogetherStart) {
            let end = i;
            while (end < nodes.length - 1 && !nodes[end].keepTogetherEnd) end++;
            const group = nodes.slice(i, end + 1);
            const groupHeight = group.reduce(
                (sum, n, k) =>
                    k === 0
                        ? n.height
                        : sum + n.height + Math.max(0, n.naturalTop - group[k - 1].naturalTop - group[k - 1].height),
                0,
            );
            const gap = gapAfter(node);
            const simTop: number =
                prevSimBottom === null
                    ? Math.max(node.naturalTop, firstContentTop)
                    : prevSimBottom + gap;
            let page = Math.max(lastPage, Math.floor((simTop - firstContentTop) / pageStride));
            if (page < 0) page = 0;
            const isAtPageContentTop = simTop <= pageContentTop(page) + 2;
            const fitsInOnePage = groupHeight <= usableHeight + 1;
            let jump = 0;
            if (fitsInOnePage && !isAtPageContentTop && simTop + groupHeight > pageUsableBottom(page)) {
                page += 1;
                jump = Math.max(0, Math.round(pageContentTop(page) - simTop));
            }
            group.forEach((n, k) => assignments.push({ pos: n.pos, nodeSize: n.nodeSize, page, jump: k === 0 ? jump : 0 }));
            lastPage = Math.max(lastPage, page);
            prevSimBottom = (jump > 0 ? pageContentTop(page) : simTop) + groupHeight;
            prevNaturalBottom = group[group.length - 1].naturalTop + group[group.length - 1].height;
            i = end;
            continue;
        }

        // ── Ordinary node. ──
        const gap = gapAfter(node);
        let simTop: number =
            prevSimBottom === null
                ? Math.max(node.naturalTop, firstContentTop)
                : prevSimBottom + gap;
        let page = Math.max(lastPage, Math.floor((simTop - firstContentTop) / pageStride));
        if (page < 0) page = 0;

        const fitsInOnePage = node.height <= usableHeight + 1;
        let jump = 0;
        if (forcedNextPage !== null) {
            // Explicit page break: force this node onto the break's next
            // page and jump it there from its natural position.
            page = Math.max(page, forcedNextPage);
            forcedNextPage = null;
            if (simTop < pageContentTop(page)) {
                jump = Math.max(0, Math.round(pageContentTop(page) - simTop));
                simTop = pageContentTop(page);
            }
        } else if (
            fitsInOnePage &&
            simTop > pageContentTop(page) + 2 &&
            simTop + node.height > pageUsableBottom(page)
        ) {
            page += 1;
            jump = Math.max(0, Math.round(pageContentTop(page) - simTop));
            simTop = pageContentTop(page);
        }

        assignments.push({ pos: node.pos, nodeSize: node.nodeSize, page, jump });
        lastPage = Math.max(lastPage, page);

        // ── Explicit page break: the following content starts at the NEXT
        //    page's content top. (Previously only the sheet COUNT reflected
        //    breaks; the flow itself ignored them.) ──
        if (node.isPageBreak) {
            forcedNextPage = page + 1;
            prevSimBottom = simTop + node.height;
            prevNaturalBottom = null; // ignore stale gaps across the break
            lastPage = page + 1;
        } else {
            prevSimBottom = simTop + node.height;
            prevNaturalBottom = node.naturalTop + node.height;
        }
    }

    // ── Keep-with-next: a heading left as the LAST block on its page while
    //    its following block moved on must move with it (anti-orphan). ──
    for (let i = assignments.length - 2; i >= 0; i--) {
        const node = nodes[i];
        const cur = assignments[i];
        const next = assignments[i + 1];
        if (node.isHeading && next.page > cur.page) {
            const deltaPages = next.page - cur.page;
            cur.page = next.page;
            cur.jump += deltaPages * pageStride;
        }
    }

    return assignments;
}
