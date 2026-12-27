/**
 * draftpro/extensions/AutoPagination.ts — the DraftPro in-canvas pagination
 * engine (rebuild Phase 1; line-level continuation added by the DraftPro
 * document-processor upgrade, 2026-12-21).
 *
 * ONE document, ONE editor instance — the content model is never mutated to
 * make pages look right. Two decoration layers do the work:
 *
 *   1. FLOW (pagination/flow.ts — pure): whole-block page assignment. A block
 *      that does not fit the remaining space on its page is pushed to the next
 *      page's content top with a margin-top jump; headings keep with the next
 *      block; the affidavit jurat moves as one unit; explicit page breaks force
 *      the following content onto the next page.
 *
 *   2. CONTINUATION (pagination/continuation.ts — pure): a block that is
 *      TALLER than the space left on its page (a long paragraph starting near
 *      the bottom, or a paragraph taller than a whole page) cannot be pushed
 *      whole — the old engine let it flow and its text was sliced into the
 *      inter-page gutter (the defect in the owner's screenshot). A BLOCK-LEVEL
 *      SPACER WIDGET is inserted at the start of the first line that no longer
 *      fits: that line and everything after it continue at the NEXT page's
 *      content top. The paragraph stays a single text block — no text node is
 *      split, no page-break node is inserted, copy/paste and undo/redo are
 *      untouched, and nothing is clipped.
 *
 * Passes run inside one animation frame: flow jumps dispatch first, then the
 * continuation layer measures the now-real layout and inserts spacers
 * (repeating up to three times so a paragraph spanning several pages produces
 * one spacer per boundary). A pass dispatches only when something changed.
 *
 * All page dimensions come from utils/pageFormat.ts (the single contract).
 */

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

import {
    A4_SHEET_PX,
    PAGE_MARGIN,
    PAGE_HEADER_RESERVE_PX,
    PAGE_FOOTER_RESERVE_PX,
    PAGE_SHEET_GAP_PX,
} from '../../../../utils/pageFormat';
import { assignPages, type FlowNode } from '../pagination/flow';
import { computeContinuations, type LineBox } from '../pagination/continuation';

// ─── Layout numbers — derived from the shared contract, never local. ────────
const PAGE_HEIGHT_PX = A4_SHEET_PX.height; // 1123
const PAGE_MARGIN_PX = Math.round(PAGE_MARGIN.px); // 94 (25mm at 96dpi)
const HEADER_HEIGHT_PX = PAGE_HEADER_RESERVE_PX; // 80
const FOOTER_HEIGHT_PX = PAGE_FOOTER_RESERVE_PX; // 40
const PAGE_STRIDE = PAGE_HEIGHT_PX + PAGE_SHEET_GAP_PX;
const FIRST_CONTENT_TOP = PAGE_MARGIN_PX + HEADER_HEIGHT_PX;
const USABLE_CONTENT_HEIGHT =
    PAGE_HEIGHT_PX - PAGE_MARGIN_PX * 2 - HEADER_HEIGHT_PX - FOOTER_HEIGHT_PX;

/** The affidavit jurat runs from "SWORN TO…" to "COMMISSIONER FOR OATHS" —
 *  the same markers astToHtml emits — and must never split across pages. */
const KEEP_TOGETHER_START = /^sworn to/i;
const KEEP_TOGETHER_END = /commissioner for oaths/i;

/** Node types whose content may continue line-by-line across a page. */
const CONTINUABLE = new Set([
    'paragraph',
    'heading',
    'blockquote',
    'bulletList',
    'orderedList',
    'listItem',
]);

/** A continuation spacer — block level so it forces the remainder onto a new
 *  line, zero width so alignment is unaffected, inert so it never appears in
 *  the document model, in copy/paste or in exports. */
function spacerDom(push: number): HTMLElement {
    const el = document.createElement('span');
    el.className = 'dp-page-continuation';
    el.setAttribute('contenteditable', 'false');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = `display:block;width:0;height:${Math.round(push)}px;pointer-events:none;user-select:none;`;
    return el;
}

export const AutoPagination = Extension.create({
    name: 'autoPagination',

    /** LETTERHEAD-AWARE GEOMETRY (2026-12-27, document-gaps round).
     *
     *  The engine previously hardcoded FIRST_CONTENT_TOP = margin + header
     *  reserve (174px) and USABLE_CONTENT_HEIGHT = 815px — correct only when
     *  a letterhead band actually renders. The canvas is honest (R80): with
     *  no letterhead configured, content starts at the bare 94px margin and
     *  the usable column is 895px. The mismatch pushed every page-1 block up
     *  to 80px early and landed continuation lines 80px BELOW the real top
     *  of continuation sheets — the irregular page-top rhythm/gaps the owner
     *  reported.
     *
     *  The editor now keeps `firstContentTop` in this storage in sync with
     *  the REAL rendered geometry (94 with no letterhead, 174 with one) and
     *  forces a re-pagination pass when it changes. Every number below is
     *  derived from it per pass — no stale snapshot. */
    addStorage() {
        return {
            /** Sheet-space y of the content column top: PAGE_MARGIN + (letterhead
             *  band ? HEADER_RESERVE : 0). The editor owns the truth. */
            firstContentTop: FIRST_CONTENT_TOP as number,
        };
    },

    addProseMirrorPlugins() {
        const pluginKey = new PluginKey('autoPagination');

        /** Live geometry — read per pass so a letterhead insert/remove on the
         *  firm settings reflows the document immediately. */
        const firstContentTop = (): number => {
            const stored = (this as any)?.storage?.firstContentTop;
            return typeof stored === 'number' && stored >= PAGE_MARGIN_PX && stored <= PAGE_HEIGHT_PX
                ? stored
                : FIRST_CONTENT_TOP;
        };
        const usableContentHeight = (): number =>
            // usable = sheet − bottom margin − content top − footer reserve
            PAGE_HEIGHT_PX - PAGE_MARGIN_PX - firstContentTop() - FOOTER_HEIGHT_PX;

        const pageContentTop = (page: number) => page * PAGE_STRIDE + firstContentTop();
        const pageUsableBottom = (page: number) =>
            page * PAGE_STRIDE + firstContentTop() + usableContentHeight();

        /** Current margin jumps + continuation widgets keyed by position. */
        const readState = (state: any) => {
            const set = pluginKey.getState(state) as DecorationSet;
            const jumps = new Map<number, number>();
            const widgets = new Map<number, number>();
            for (const d of set.find() as any[]) {
                const style = d.type?.attrs?.style || '';
                const m = /margin-top:\s*([\d.]+)px/.exec(style);
                if (m) jumps.set(d.from, parseFloat(m[1]));
                const w = d.type?.attrs?.['data-dp-continuation'];
                if (typeof w === 'number') widgets.set(d.from, w);
            }
            return { set, jumps, widgets };
        };

        /** Measure line boxes of one block → LineBox[] (document coords). */
        const measureLines = (view: any, dom: HTMLElement, naturalTop: number): LineBox[] => {
            const domRect = dom.getBoundingClientRect();
            // The effective scale (canvas zoom) — derived from the box itself so
            // the engine never needs the zoom value passed in.
            const scale = dom.offsetWidth > 0 ? domRect.width / dom.offsetWidth : 1;
            const lines: LineBox[] = [];
            const walker = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT);
            let seenTop: number | null = null;
            let textNode: Text | null = null;
            while ((textNode = walker.nextNode() as Text | null)) {
                if (!textNode.nodeValue) continue;
                const range = document.createRange();
                range.selectNodeContents(textNode);
                const rects = Array.from(range.getClientRects());
                for (const rect of rects) {
                    if (rect.height <= 0 || rect.width <= 0) continue;
                    const lineTop = naturalTop + (rect.top - domRect.top) / (scale || 1);
                    // One entry per rendered line: consecutive fragments on the
                    // same baseline belong to the same line box.
                    if (seenTop !== null && Math.abs(lineTop - seenTop) < 2) continue;
                    seenTop = lineTop;
                    const pos = positionAtPoint(view, rect);
                    if (pos === null) continue;
                    lines.push({ pos, top: lineTop, height: rect.height / (scale || 1) });
                }
            }
            return lines;
        };

        /** The ProseMirror position at the start of a rendered line. */
        const positionAtPoint = (view: any, rect: DOMRect): number | null => {
            try {
                const doc = document as any;
                let node: Node | null = null;
                let offset = 0;
                if (typeof doc.caretRangeFromPoint === 'function') {
                    const r = doc.caretRangeFromPoint(rect.left + 1, rect.top + rect.height / 2);
                    if (r) { node = r.startContainer; offset = r.startOffset; }
                } else if (typeof doc.caretPositionFromPoint === 'function') {
                    const p = doc.caretPositionFromPoint(rect.left + 1, rect.top + rect.height / 2);
                    if (p) { node = p.offsetNode; offset = p.offset; }
                }
                if (!node) return null;
                const pos = view.posAtDOM(node, offset);
                return Number.isFinite(pos) ? pos : null;
            } catch {
                return null;
            }
        };

        const runPass = (view: any) => {
            // ── 1. FLOW (whole blocks) ────────────────────────────────────
            const { set: currentSet, jumps: appliedJump } = readState(view.state);

            const nodes: FlowNode[] = [];
            view.state.doc.forEach((node: any, offset: number) => {
                if (node.type.name === 'commentsStore') return;
                const dom = view.nodeDOM(offset) as HTMLElement | null;
                if (!dom) return;
                const jump = appliedJump.get(offset) || 0;
                const text = (node.textContent || '').trim();
                nodes.push({
                    pos: offset,
                    nodeSize: node.nodeSize,
                    naturalTop: dom.offsetTop - jump,
                    height: dom.offsetHeight,
                    isPageBreak: node.type.name === 'pageBreak',
                    isHeading: node.type.name === 'heading',
                    keepTogetherStart: KEEP_TOGETHER_START.test(text),
                    keepTogetherEnd: KEEP_TOGETHER_END.test(text),
                });
            });

            const assignments = assignPages(nodes, {
                pageStride: PAGE_STRIDE,
                firstContentTop: firstContentTop(),
                usableHeight: usableContentHeight(),
            });

            const decos: Decoration[] = [];
            for (const a of assignments) {
                if (a.jump > 0) {
                    decos.push(
                        Decoration.node(a.pos, a.pos + a.nodeSize, {
                            style: `margin-top: ${a.jump}px !important;`,
                            class: 'auto-paginated-node',
                        }),
                    );
                }
            }

            // ── 2. CONTINUATION (lines) ──────────────────────────────────
            // Measured against the REAL layout the flow jumps produce. Spacer
            // widgets join the same decoration set, and the pass repeats (up to
            // three rounds) so a paragraph spanning several pages gains one
            // spacer per page boundary.
            const pageByPos = new Map<number, number>();
            for (const a of assignments) pageByPos.set(a.pos, a.page);

            for (let round = 0; round < 3; round++) {
                const { widgets } = readState(view.state);
                let added = false;
                for (const node of nodes) {
                    if (node.isPageBreak) continue;
                    const docNode = (view.state.doc as any).nodeAt(node.pos);
                    if (!docNode || !CONTINUABLE.has(docNode.type.name)) continue;
                    const dom = view.nodeDOM(node.pos) as HTMLElement | null;
                    if (!dom) continue;
                    const jump = appliedJump.get(node.pos) || 0;
                    const naturalTop = dom.offsetTop - jump;
                    const effectiveTop = jump > 0 ? pageContentTop(pageByPos.get(node.pos) ?? 0) : naturalTop;
                    const lines = measureLines(view, dom, naturalTop);
                    if (lines.length === 0) continue;
                    const shift = effectiveTop - naturalTop;
                    const insertions = computeContinuations(
                        lines.map((l) => ({ ...l, top: l.top + shift })),
                        { pageStride: PAGE_STRIDE, firstContentTop: firstContentTop(), usableHeight: usableContentHeight() },
                    );
                    for (const ins of insertions) {
                        if (widgets.has(ins.pos)) continue;
                        decos.push(
                            Decoration.widget(ins.pos, spacerDom(ins.push), {
                                side: -1,
                                key: `cont-${ins.pos}`,
                                'data-dp-continuation': ins.push,
                            } as any),
                        );
                        added = true;
                    }
                }
                if (!added) break;
                dispatchSet(view, readState(view.state).set, decos);
            }

            dispatchSet(view, currentSet, decos);
        };

        const dispatchSet = (view: any, currentSet: DecorationSet, decos: Decoration[]) => {
            const currentArray = currentSet.find() as any[];
            let isDifferent = decos.length !== currentArray.length;
            if (!isDifferent) {
                for (let i = 0; i < decos.length; i++) {
                    const d1 = decos[i] as any;
                    const d2 = currentArray[i] as any;
                    if (d1.from !== d2.from || d1.to !== d2.to || d1.type.attrs.style !== d2.type.attrs.style) {
                        isDifferent = true;
                        break;
                    }
                }
            }
            if (isDifferent) {
                view.dispatch(view.state.tr.setMeta(pluginKey, DecorationSet.create(view.state.doc as never, decos)));
            }
        };

        return [
            new Plugin({
                key: pluginKey,
                state: {
                    init(): DecorationSet {
                        return DecorationSet.empty;
                    },
                    apply(tr: any, set: DecorationSet): DecorationSet {
                        const meta = tr.getMeta(pluginKey);
                        if (meta) {
                            return meta;
                        }
                        // TS-only shim: prosemirror-transform vendors a nested
                        // prosemirror-model, so tr.doc's Node type is nominally
                        // different from the top-level one DecorationSet.map
                        // expects (runtime-identical shape).
                        return set.map(tr.mapping, tr.doc as never);
                    },
                },
                props: {
                    decorations(state: any) {
                        return pluginKey.getState(state);
                    },
                },
                view() {
                    return {
                        update(view: any, prevState: any) {
                            if (prevState.doc.eq(view.state.doc) && !view.state.tr.getMeta('forcePagination')) return;
                            // rAF: measure after the DOM has actually laid the
                            // new content out.
                            requestAnimationFrame(() => {
                                if ((view as any).isDestroyed) return;
                                try {
                                    runPass(view);
                                } catch (e) {
                                    console.warn('[AutoPagination] pass failed:', e);
                                }
                            });
                        },
                    };
                },
            }),
        ];
    },
});

export default AutoPagination;
