/**
 * AutoPagination — DraftPro in-canvas pagination engine (rebuild 2026-12-28).
 *
 * THE DEFECT THIS REBUILDS FIXES
 * The old engine compared DOM coordinates from two different origins
 * (editor-relative offsetTop vs page-sheet-relative content top), read widget
 * specs from d.type.attrs (widgets keep them in d.spec), mapped line starts
 * with caretRangeFromPoint (which returns null for off-screen text), and
 * checked forcePagination on view.state.tr (a fresh, empty transaction).
 * The result: text ran into the margins and the grey gap between sheets, and
 * layout-only changes (zoom, webfont load, letterhead) never repaginated.
 *
 * THE NEW ENGINE
 * One coordinate system: every measurement is converted to the scale
 * wrapper's unscaled page-sheet space (the wrapper that contains the page
 * sheets and the editor overlay). A pass:
 *   1. clears all page-spacer decorations;
 *   2. measures the natural layout;
 *   3. finds the FIRST violation in document order and adds ONE decoration;
 *   4. re-measures and repeats until no violation remains.
 * All of it runs inside one animation frame, so the browser never paints the
 * intermediate clear/re-add state (no flicker). The saved document is never
 * mutated: only ProseMirror decorations (block margin-top jumps and inert
 * spacer widgets) are used.
 *
 * Line positions are found with Range.getClientRects() + a binary search for
 * the character offset at the start of each rendered line. Range rectangles
 * are valid off-screen (caretRangeFromPoint is not), so a 10-page document is
 * paginated from top to bottom, not just the visible viewport.
 *
 * Rules implemented here:
 *   - no line may enter a page margin or the inter-page gap;
 *   - a long paragraph/list item splits between lines, with at least 2 lines
 *     on each side of the break where the block is long enough to allow it;
 *   - a heading never splits and keeps with its following text;
 *   - the affidavit jurat (SWORN TO … COMMISSIONER FOR OATHS) stays together;
 *   - an explicit pageBreak node starts the following content on a new page;
 *   - a table breaks between rows and repeats its header row on every page;
 *   - the engine reports the real page count to the editor.
 *
 * All dimensions come from utils/pageFormat.ts (the single contract) and from
 * the editor overlay's computed padding, so the same engine works with and
 * without a letterhead and at every zoom level.
 */

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { A4_SHEET_PX, PAGE_SHEET_GAP_PX } from '../../../../utils/pageFormat';

// ─── Page-sheet geometry (single contract) ────────────────────────────────
const SHEET_HEIGHT_PX = A4_SHEET_PX.height; // 1123
const SHEET_GAP_PX = PAGE_SHEET_GAP_PX; // 40
const SHEET_STRIDE_PX = SHEET_HEIGHT_PX + SHEET_GAP_PX; // 1163

// ─── Keep rules ─────────────────────────────────────────────────────────────
const KEEP_TOGETHER_START = /^sworn to/i;
const KEEP_TOGETHER_END = /commissioner for oaths/i;

const SPLITTABLE_TEXT = new Set(['paragraph', 'blockquote', 'listItem']);
const HEADING_TYPES = new Set(['heading']);

// ─── Types ──────────────────────────────────────────────────────────────────
interface PageGeometry {
    scale: number;
    scaleRect: DOMRect;
    contentTop: number;
    contentBottom: number;
    sheetHeight: number;
    gap: number;
    stride: number;
}

interface LineBox {
    pos: number;
    top: number;
    height: number;
}

interface BlockInfo {
    pos: number;
    nodeSize: number;
    dom: HTMLElement;
    nodeType: string;
    top: number;
    bottom: number;
    marginTop: number;
    marginBottom: number;
    isHeading: boolean;
    isPageBreak: boolean;
    keepTogetherStart: boolean;
    keepTogetherEnd: boolean;
    firstLineTop: number | null;
    lines: LineBox[];
}

interface RowInfo {
    pos: number;
    nodeSize: number;
    dom: HTMLElement;
    top: number;
    bottom: number;
    isHeader: boolean;
    tablePos: number;
}

type Violation =
    | { kind: 'blockJump'; pos: number; nodeSize: number; jump: number }
    | { kind: 'lineSpacer'; pos: number; push: number }
    | { kind: 'tableRow'; pos: number; push: number; headerRow: HTMLElement | null; colspan: number };

interface PluginState {
    set: DecorationSet;
    force: number;
}

// ─── Geometry ──────────────────────────────────────────────────────────────
function getGeometry(view: any): PageGeometry | null {
    const dom = view.dom as HTMLElement | null;
    if (!dom) return null;
    const overlay = dom.closest('[data-dp-editor-overlay]') as HTMLElement | null;
    const scaleEl = dom.closest('[data-dp-scale]') as HTMLElement | null;
    if (!overlay || !scaleEl) return null;
    const scaleRect = scaleEl.getBoundingClientRect();
    const scale = scaleEl.offsetWidth > 0 ? scaleRect.width / scaleEl.offsetWidth : 1;
    // The padding lives on the inner pointer-events-auto div, not on the
    // absolutely-positioned overlay wrapper (whose padding is 0).
    const padded = dom.closest('[data-dp-editor-padding]') as HTMLElement | null;
    const cs = getComputedStyle(padded || overlay);
    const contentTop = parseFloat(cs.paddingTop) || 0;
    const contentBottom = SHEET_HEIGHT_PX - (parseFloat(cs.paddingBottom) || 0);
    return {
        scale: scale > 0 ? scale : 1,
        scaleRect,
        contentTop,
        contentBottom,
        sheetHeight: SHEET_HEIGHT_PX,
        gap: SHEET_GAP_PX,
        stride: SHEET_STRIDE_PX,
    };
}

const pageOf = (y: number, g: PageGeometry) => Math.max(0, Math.floor(y / g.stride));
const pageContentTop = (page: number, g: PageGeometry) => page * g.stride + g.contentTop;
const pageContentBottom = (page: number, g: PageGeometry) => page * g.stride + g.contentBottom;
const nextPageContentTop = (page: number, g: PageGeometry) => (page + 1) * g.stride + g.contentTop;

function toPageY(rect: DOMRect, g: PageGeometry): number {
    return (rect.top - g.scaleRect.top) / g.scale;
}
function toPageHeight(rect: DOMRect, g: PageGeometry): number {
    return rect.height / g.scale;
}

// ─── DOM builders ──────────────────────────────────────────────────────────
function spacerDom(push: number): HTMLElement {
    const el = document.createElement('span');
    el.className = 'dp-page-continuation';
    el.setAttribute('contenteditable', 'false');
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('data-dp-continuation', String(push));
    el.style.cssText = `display:block;width:0;height:${Math.round(push)}px;pointer-events:none;user-select:none;`;
    return el;
}

function tableSpacerRowDom(push: number, colspan: number): HTMLElement {
    const tr = document.createElement('tr');
    tr.className = 'dp-table-page-spacer';
    tr.setAttribute('contenteditable', 'false');
    tr.setAttribute('aria-hidden', 'true');
    tr.setAttribute('data-dp-table-spacer', String(push));
    const td = document.createElement('td');
    td.colSpan = Math.max(1, colspan);
    td.style.cssText = `height:${Math.round(push)}px;padding:0;border:none;background:transparent;line-height:0;font-size:0;`;
    tr.appendChild(td);
    return tr;
}

function tableHeaderRowDom(source: HTMLElement): HTMLElement | null {
    if (!source || source.tagName !== 'TR') return null;
    const clone = source.cloneNode(true) as HTMLElement;
    clone.setAttribute('contenteditable', 'false');
    clone.setAttribute('aria-hidden', 'true');
    clone.setAttribute('data-dp-table-header', 'true');
    clone.classList.add('dp-table-header-repeat');
    return clone;
}

// ─── Line measurement (Range rectangles — valid off-screen) ──────────────
function charRect(textNode: Text, offset: number): DOMRect | null {
    const len = textNode.nodeValue?.length ?? 0;
    if (offset >= len) return null;
    const range = document.createRange();
    range.setStart(textNode, offset);
    range.setEnd(textNode, Math.min(offset + 1, len));
    const rects = range.getClientRects();
    if (rects.length) return rects[0];
    const r = range.getBoundingClientRect();
    return r.height > 0 ? r : null;
}

/**
 * Find the first character offset in this text node whose rendered top is at
 * or below `lineTop`. Range.getClientRects works off-screen (unlike
 * caretRangeFromPoint), so this is the off-screen-safe line-start mapper.
 */
function offsetAtLineTop(textNode: Text, lineTop: number, g: PageGeometry, startOffset = 0): number | null {
    const len = textNode.nodeValue?.length ?? 0;
    let lo = Math.max(0, startOffset);
    let hi = len;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const rect = charRect(textNode, mid);
        const top = rect ? toPageY(rect, g) : Infinity;
        if (top < lineTop - 0.75) lo = mid + 1;
        else hi = mid;
    }
    return lo < len ? lo : null;
}

function measureLines(view: any, dom: HTMLElement, g: PageGeometry): LineBox[] {
    const walker = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT);
    const found: Array<{ pos: number; top: number; height: number }> = [];
    // The line box, not the glyph ink, is what print paginates on. A 12pt /
    // 1.5 line is 24px tall while its ink is ~18px; using the ink let the
    // screen fit one more line than print at the page bottom.
    const computedLineHeight = parseFloat(getComputedStyle(dom).lineHeight);
    let textNode: Text | null = null;
    while ((textNode = walker.nextNode() as Text | null)) {
        if (!textNode.nodeValue) continue;
        const parent = textNode.parentElement;
        if (parent?.closest('.dp-page-continuation, .dp-table-page-spacer, .dp-table-header-repeat')) continue;
        const range = document.createRange();
        range.selectNodeContents(textNode);
        const rects = Array.from(range.getClientRects());
        let searchFrom = 0;
        for (const rect of rects) {
            if (rect.height <= 0 || rect.width <= 0) continue;
            const inkTop = toPageY(rect, g);
            const inkHeight = toPageHeight(rect, g);
            const height = Number.isFinite(computedLineHeight) ? Math.max(computedLineHeight, inkHeight) : inkHeight;
            const top = inkTop - Math.max(0, (height - inkHeight) / 2);
            const offset = offsetAtLineTop(textNode, inkTop, g, searchFrom);
            if (offset === null) continue;
            searchFrom = offset + 1;
            let pos: number;
            try {
                pos = view.posAtDOM(textNode, offset);
            } catch {
                continue;
            }
            if (!Number.isFinite(pos)) continue;
            found.push({ pos, top, height });
        }
    }
    // One entry per rendered line: several text nodes can sit on the same
    // line; keep the earliest document position for the line.
    found.sort((a, b) => a.pos - b.pos);
    const lines: LineBox[] = [];
    for (const line of found) {
        const prev = lines[lines.length - 1];
        if (prev && Math.abs(prev.top - line.top) < 1) {
            // Same visual line — keep the earlier position (already sorted).
            continue;
        }
        lines.push({ pos: line.pos, top: line.top, height: line.height });
    }
    return lines;
}

// ─── Block / row collection ────────────────────────────────────────────────
function blockMetrics(dom: HTMLElement, g: PageGeometry): { top: number; bottom: number; marginTop: number; marginBottom: number } {
    const rect = dom.getBoundingClientRect();
    const cs = getComputedStyle(dom);
    const top = toPageY(rect, g);
    const height = toPageHeight(rect, g);
    return {
        top,
        bottom: top + height,
        marginTop: parseFloat(cs.marginTop) || 0,
        marginBottom: parseFloat(cs.marginBottom) || 0,
    };
}

function collectBlocks(view: any, g: PageGeometry): { blocks: BlockInfo[]; rows: RowInfo[] } {
    const blocks: BlockInfo[] = [];
    const rows: RowInfo[] = [];
    const text = (node: any) => (node?.textContent || '').trim();

    const addBlock = (node: any, pos: number, dom: HTMLElement | null) => {
        if (!dom) return;
        const metrics = blockMetrics(dom, g);
        const nodeType = node.type.name;
        const block: BlockInfo = {
            pos,
            nodeSize: node.nodeSize,
            dom,
            nodeType,
            top: metrics.top,
            bottom: metrics.bottom,
            marginTop: metrics.marginTop,
            marginBottom: metrics.marginBottom,
            isHeading: HEADING_TYPES.has(nodeType),
            isPageBreak: nodeType === 'pageBreak',
            keepTogetherStart: KEEP_TOGETHER_START.test(text(node)),
            keepTogetherEnd: KEEP_TOGETHER_END.test(text(node)),
            firstLineTop: null,
            lines: [],
        };
        if (SPLITTABLE_TEXT.has(nodeType) || nodeType === 'paragraph' || nodeType === 'heading') {
            block.lines = measureLines(view, dom, g);
            block.firstLineTop = block.lines[0]?.top ?? null;
        }
        blocks.push(block);
    };

    const visit = (node: any, pos: number) => {
        const name = node.type.name;
        if (name === 'commentsStore') return;
        const dom = view.nodeDOM(pos) as HTMLElement | null;

        if (name === 'legalPartiesGroup') {
            // A caption group is a container of party rows. Paginate the
            // rows as whole blocks so a 40-party brace group splits at row
            // boundaries; the brace/designation are decorations (no text line
            // may enter the gutter).
            node.forEach((child: any, offset: number) => {
                const childPos = pos + 1 + offset;
                const childDom = view.nodeDOM(childPos) as HTMLElement | null;
                if (childDom) addBlock(child, childPos, childDom);
            });
            return;
        }

        if (name === 'table') {
            if (dom) {
                const metrics = blockMetrics(dom, g);
                const tableBlock = {
                    pos, nodeSize: node.nodeSize, dom, nodeType: name,
                    top: metrics.top, bottom: metrics.bottom,
                    marginTop: metrics.marginTop, marginBottom: metrics.marginBottom,
                    isHeading: false, isPageBreak: false,
                    keepTogetherStart: false, keepTogetherEnd: false,
                    firstLineTop: null as number | null, lines: [] as LineBox[],
                };
                blocks.push(tableBlock);
                const firstRowDom = view.nodeDOM(pos + 1) as HTMLElement | null;
                if (firstRowDom) tableBlock.firstLineTop = blockMetrics(firstRowDom, g).top;
            }
            // Rows: break between rows; repeat the header row.
            node.forEach((row: any, offset: number) => {
                const rowPos = pos + 1 + offset;
                const rowDom = view.nodeDOM(rowPos) as HTMLElement | null;
                if (!rowDom) return;
                const m = blockMetrics(rowDom, g);
                rows.push({
                    pos: rowPos,
                    nodeSize: row.nodeSize,
                    dom: rowDom,
                    top: m.top,
                    bottom: m.bottom,
                    isHeader: !!rowDom.querySelector('th'),
                    tablePos: pos,
                });
            });
            return;
        }

        if (name === 'bulletList' || name === 'orderedList' || name === 'blockquote' || name === 'listItem') {
            node.forEach((child: any, offset: number) => visit(child, pos + 1 + offset));
            return;
        }

        addBlock(node, pos, dom);
    };

    view.state.doc.forEach((node: any, pos: number) => visit(node, pos));
    return { blocks, rows };
}

// ─── Violation search ──────────────────────────────────────────────────────
/**
 * B2 FIX (2026-12-30, the 150-party defect): a `margin-top` decoration on a
 * block collapses with the PREVIOUS sibling's margin-bottom (CSS adjacent-
 * sibling margin collapse: the effective gap is `max(prevMarginBottom, marginTop)`),
 * so the block moves relative to the previous block's BOTTOM, not its own
 * border-box top. Computing `jump = target - block.top` therefore loses the
 * previous sibling's margin every time: the block lands short of the target,
 * the next pass recomputes a smaller jump, the block falls back, and the pass
 * oscillates until the 1000-iteration cap — leaving every later violation
 * (all the table-row splits after an explicit page-break) unfixed. That was
 * exactly the 28-gutter-hit / 152-overflow-line signature on the 150-party
 * scheduled form.
 *
 * Anchoring the jump at the previous block's bottom makes the collapsed result
 * land exactly on the target: with `marginTop = target - prevBottom >= prevMB`,
 * `max(prevMB, marginTop) = marginTop` and the block's top becomes `target`.
 */
function blockJumpFor(blocks: BlockInfo[], index: number, target: number): number {
    const block = blocks[index];
    const prevBottom = index > 0 ? blocks[index - 1].bottom : null;
    // Anchor at the previous sibling's bottom only when it is directly above
    // (normal flow). Overlapping or out-of-order geometry falls back to the
    // block's own top — the pre-fix behaviour — rather than moving backwards.
    if (prevBottom !== null && prevBottom <= block.top + 1) {
        return target - prevBottom;
    }
    return target - block.top;
}

function findViolation(view: any, g: PageGeometry): Violation | null {
    const { blocks, rows } = collectBlocks(view, g);
    let forcedPage: number | null = null;

    for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];

        if (block.isPageBreak) {
            forcedPage = Math.max(forcedPage ?? 0, pageOf(block.top, g) + 1);
            continue;
        }

        // A pageBreak forces the NEXT content block onto its next page.
        if (forcedPage !== null) {
            const target = pageContentTop(forcedPage, g);
            if (block.top < target - 1) {
                return { kind: 'blockJump', pos: block.pos, nodeSize: block.nodeSize, jump: blockJumpFor(blocks, i, target) };
            }
            forcedPage = null;
        }

        const page = pageOf(block.top, g);
        const contentBottom = pageContentBottom(page, g);

        if (block.isHeading) {
            // A heading never splits. If it crosses the page bottom, move it
            // whole to the next page. A heading moved above the content top
            // (a margin overshoot) must be pushed back down into the page.
            if (block.firstLineTop !== null && block.firstLineTop < pageContentTop(page, g) - 1) {
                const line = block.lines[0];
                return {
                    kind: 'lineSpacer',
                    pos: line.pos,
                    push: pageContentTop(page, g) - line.top,
                };
            }
            if (block.bottom > contentBottom + 1) {
                return { kind: 'blockJump', pos: block.pos, nodeSize: block.nodeSize, jump: blockJumpFor(blocks, i, nextPageContentTop(page, g)) };
            }
            // Keep-with-next: if the following block's first line lands on a
            // later page, the heading must travel with it.
            const next = blocks[i + 1];
            if (next && !next.isPageBreak && next.firstLineTop !== null) {
                const nextTop = next.firstLineTop;
                if (nextTop >= nextPageContentTop(page, g) - 1) {
                    return { kind: 'blockJump', pos: block.pos, nodeSize: block.nodeSize, jump: blockJumpFor(blocks, i, nextPageContentTop(page, g)) };
                }
            }
            continue;
        }

        if (block.keepTogetherStart) {
            let end = i;
            while (end < blocks.length - 1 && !blocks[end].keepTogetherEnd) end++;
            const endBlock = blocks[end];
            const groupHeight = endBlock.bottom - block.top;
            if (endBlock.bottom > contentBottom + 1 && groupHeight <= (g.contentBottom - g.contentTop) + 1) {
                return { kind: 'blockJump', pos: block.pos, nodeSize: block.nodeSize, jump: blockJumpFor(blocks, i, nextPageContentTop(page, g)) };
            }
            // A group taller than a page cannot move whole; allow line breaks.
        }

        if (block.lines.length > 0) {
            const crossing = firstCrossingLine(block.lines, g);
            if (crossing) {
                const line = crossing.line;
                const linePage = pageOf(line.top, g);
                if (crossing.topMargin) {
                    return {
                        kind: 'lineSpacer',
                        pos: line.pos,
                        push: pageContentTop(linePage, g) - line.top,
                    };
                }
                const beforeOnPage = block.lines.filter(
                    (l) => l.top >= pageContentTop(linePage, g) && l.top < line.top,
                ).length;
                const index = block.lines.indexOf(line);
                const after = block.lines.length - index;
                const blockStartPage = block.lines.length ? pageOf(block.lines[0].top, g) : linePage;

                // At least 2 lines on each side where the block allows it.
                if (blockStartPage === linePage && beforeOnPage < 2) {
                    // The block starts on this page and only one line fits
                    // before the boundary — move the whole block to the next
                    // page (the next pass will split it after the page fills).
                    if (block.top > pageContentTop(linePage, g) + 1) {
                        return { kind: 'blockJump', pos: block.pos, nodeSize: block.nodeSize, jump: blockJumpFor(blocks, i, nextPageContentTop(linePage, g)) };
                    }
                } else if (after < 2 && index >= 2) {
                    // Breaking at the crossing line would leave one line after;
                    // break one line earlier instead.
                    const earlier = block.lines[index - 1];
                    if (earlier.top >= pageContentTop(pageOf(earlier.top, g), g)) {
                        return {
                            kind: 'lineSpacer',
                            pos: earlier.pos,
                            push: nextPageContentTop(pageOf(earlier.top, g), g) - earlier.top,
                        };
                    }
                }
                return {
                    kind: 'lineSpacer',
                    pos: line.pos,
                    push: nextPageContentTop(linePage, g) - line.top,
                };
            }
        } else if (block.nodeType === 'table') {
            // A table is never moved whole: it breaks between rows. Check its
            // rows here, in document order, before any later block.
            const tableRows = rows.filter((r) => r.tablePos === block.pos);
            for (const row of tableRows) {
                const rowPage = pageOf(row.top, g);
                if (row.top < pageContentTop(rowPage, g) - 1) {
                    return { kind: 'tableRow', pos: row.pos, push: pageContentTop(rowPage, g) - row.top, headerRow: null, colspan: 1 };
                }
                if (row.bottom > pageContentBottom(rowPage, g) + 1) {
                    const tableDom = view.nodeDOM(row.tablePos) as HTMLElement | null;
                    const headerRow = tableDom?.querySelector('tr') as HTMLElement | null;
                    const colspan = headerRow?.children.length || 1;
                    return {
                        kind: 'tableRow',
                        pos: row.pos,
                        push: nextPageContentTop(rowPage, g) - row.top,
                        headerRow: headerRow && headerRow.querySelector('th') ? headerRow : null,
                        colspan,
                    };
                }
            }
        } else {
            // Images / atom blocks: push down if a margin overshoot put them
            // above the content top; move whole if they cross the bottom.
            if (block.top < pageContentTop(page, g) - 1) {
                return { kind: 'lineSpacer', pos: block.pos, push: pageContentTop(page, g) - block.top };
            }
            if (block.bottom > contentBottom + 1) {
                return { kind: 'blockJump', pos: block.pos, nodeSize: block.nodeSize, jump: blockJumpFor(blocks, i, nextPageContentTop(page, g)) };
            }
        }
    }

    return null;
}

function firstCrossingLine(lines: LineBox[], g: PageGeometry): { line: LineBox; topMargin?: boolean } | null {
    for (const line of lines) {
        const page = pageOf(line.top, g);
        if (line.top < pageContentTop(page, g) - 1) {
            return { line, topMargin: true };
        }
        if (line.top + line.height > pageContentBottom(page, g) + 1) {
            return { line };
        }
    }
    return null;
}

// ─── The pass ───────────────────────────────────────────────────────────────
export const AutoPagination = Extension.create({
    name: 'autoPagination',

    addProseMirrorPlugins() {
        const pluginKey = new PluginKey('autoPagination');
        let running = false;
        let scheduled = false;

        const schedule = (view: any) => {
            if (scheduled || running || view.isDestroyed) return;
            scheduled = true;
            requestAnimationFrame(() => {
                scheduled = false;
                if (view.isDestroyed) return;
                running = true;
                try {
                    runPass(view);
                } catch (e) {
                    console.warn('[AutoPagination] pass failed:', e);
                } finally {
                    running = false;
                }
            });
        };

        const dispatchSet = (view: any, decos: Decoration[]) => {
            const set = DecorationSet.create(view.state.doc as never, decos);
            view.dispatch(
                view.state.tr
                    .setMeta(pluginKey, set)
                    .setMeta('addToHistory', false),
            );
        };

        const runPass = (view: any) => {
            const g = getGeometry(view);
            if (!g) return;

            // 1. Clear every page spacer and measure the natural layout.
            dispatchSet(view, []);

            const applied = new Map<string, Decoration>();
            let lastPage = 0;
            let pageBreakCount = 0;
            let lastViolationKey: string | null = null;
            let lastViolationMag = 0;

            // 2. Add ONE break at a time and re-measure, inside this frame.
            for (let iteration = 0; iteration < 1000; iteration++) {
                const violation = findViolation(view, g);
                if (!violation) break;
                // B2 SAFEGUARD: the same fix-point recurring with a different
                // magnitude means the layout is oscillating (a fix that lands
                // short, then overcorrects). Spinning to the 1000-iteration cap
                // leaves every LATER violation unfixed and hides the failure —
                // this is exactly how the 150-party schedule went half-fixed.
                // Stop at the first repeat, warn with the oscillating values,
                // and let the editor show the honest state.
                const vKey = `${violation.kind}:${violation.pos}`;
                const vMag = Math.round((violation as any).jump ?? (violation as any).push ?? 0);
                if (lastViolationKey === vKey && lastViolationMag !== vMag) {
                    console.warn(
                        '[AutoPagination] oscillation detected at', vKey,
                        '(', lastViolationMag, '→', vMag, ') — stopping this pass.',
                        'The layout is fighting a fix; report this document.',
                    );
                    break;
                }
                lastViolationKey = vKey;
                lastViolationMag = vMag;

                let deco: Decoration;
                let key: string;
                if (violation.kind === 'blockJump') {
                    deco = Decoration.node(violation.pos, violation.pos + violation.nodeSize, {
                        style: `margin-top: ${Math.round(violation.jump)}px !important;`,
                        class: 'auto-paginated-node',
                    });
                    key = `jump:${violation.pos}`;
                } else if (violation.kind === 'lineSpacer') {
                    deco = Decoration.widget(violation.pos, spacerDom(violation.push), {
                        side: -1,
                        key: `cont-${violation.pos}`,
                        'data-dp-continuation': violation.push,
                    } as any);
                    key = `cont:${violation.pos}`;
                } else {
                    // Table row: a spacer row + a repeated header row, both
                    // inert widgets inside the table, at the same position.
                    const spacer = Decoration.widget(violation.pos, tableSpacerRowDom(violation.push, violation.colspan), {
                        side: -1,
                        key: `table-spacer-${violation.pos}`,
                        'data-dp-table-spacer': violation.push,
                    } as any);
                    const headerDom = violation.headerRow ? tableHeaderRowDom(violation.headerRow) : null;
                    const header = headerDom
                        ? Decoration.widget(violation.pos, headerDom, {
                            side: -1,
                            key: `table-header-${violation.pos}`,
                            'data-dp-table-header': true,
                        } as any)
                        : null;
                    applied.set(`table-spacer:${violation.pos}`, spacer);
                    if (header) applied.set(`table-header:${violation.pos}`, header);
                    dispatchSet(view, [...applied.values()]);
                    continue;
                }

                // If this position already has a decoration, update its push
                // instead of stacking a second spacer on the same line.
                applied.set(key, deco);
                dispatchSet(view, [...applied.values()]);
            }

            // 3. Report the real page count to the editor.
            const { blocks, rows } = collectBlocks(view, g);
            for (const b of blocks) {
                if (b.isPageBreak) pageBreakCount++;
                lastPage = Math.max(lastPage, pageOf(b.bottom, g));
            }
            for (const r of rows) lastPage = Math.max(lastPage, pageOf(r.bottom, g));
            const pageCount = Math.max(1, lastPage + 1, pageBreakCount + 1);
            view.dom.dispatchEvent(
                new CustomEvent('draftpro:pagination', { detail: { pageCount, lastPage } }),
            );
        };

        return [
            new Plugin({
                key: pluginKey,
                state: {
                    init(): PluginState {
                        return { set: DecorationSet.empty, force: 0 };
                    },
                    apply(tr: any, value: PluginState): PluginState {
                        const meta = tr.getMeta(pluginKey);
                        if (meta) return { set: meta, force: value.force };
                        let set = value.set;
                        if (tr.docChanged) set = set.map(tr.mapping, tr.doc as never);
                        // forcePagination is a layout-only request (zoom, webfont,
                        // letterhead); keep a counter so view.update can see it.
                        if (tr.getMeta('forcePagination')) {
                            return { set, force: value.force + 1 };
                        }
                        return { set, force: value.force };
                    },
                },
                props: {
                    decorations(state: any) {
                        return (pluginKey.getState(state) as PluginState).set;
                    },
                },
                view() {
                    return {
                        update(view: any, prevState: any) {
                            const prev = pluginKey.getState(prevState) as PluginState;
                            const next = pluginKey.getState(view.state) as PluginState;
                            if (!prevState.doc.eq(view.state.doc) || prev.force !== next.force) {
                                schedule(view);
                            }
                        },
                        destroy() {
                            scheduled = false;
                        },
                    };
                },
            }),
        ];
    },
});

export default AutoPagination;
