/**
 * draftpro/extensions/AutoPagination.ts — the DraftPro in-canvas pagination
 * engine, extracted from DraftProEditor.tsx (rebuild Phase 1) with the rules
 * moved into the pure, testable pagination/flow.ts module (Phase 3).
 *
 * What it does on every document change (and on forced passes for zoom,
 * webfont-load and window-resize, driven by the component):
 *   1. recover each top-level node's NATURAL position by subtracting the
 *      margin-top jump its current decoration carries;
 *   2. measure the real layout boxes (offsetTop/offsetHeight — margins and
 *      margin collapse are already baked in by the browser);
 *   3. run the pure page-assignment engine (pagination/flow.ts):
 *        ordinary flow · oversized blocks flow naturally · keep-with-next
 *        for headings · keep-together for the affidavit jurat · explicit
 *        page breaks jump the following content;
 *   4. apply the resulting jumps as margin-top node decorations — dispatching
 *      only when something actually changed.
 *
 * All page dimensions come from utils/pageFormat.ts (single layout contract).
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

export const AutoPagination = Extension.create({
    name: 'autoPagination',

    addProseMirrorPlugins() {
        const pluginKey = new PluginKey('autoPagination');

        const runPass = (view: any) => {
            // 1. Current jump decorations → pos → applied margin, so each
            //    node's NATURAL (un-jumped) position can be recovered.
            const currentSet = pluginKey.getState(view.state) as DecorationSet;
            const appliedJump = new Map<number, number>();
            for (const d of currentSet.find()) {
                const style = (d as any).type?.attrs?.style || '';
                const m = /margin-top:\s*([\d.]+)px/.exec(style);
                if (m) appliedJump.set(d.from, parseFloat(m[1]));
            }

            // 2. Measure the real boxes of all top-level blocks and flag the
            //    nodes the flow engine treats specially.
            const nodes: FlowNode[] = [];
            view.state.doc.forEach((node: any, offset: number) => {
                // The hidden comments store is review furniture, not a page block.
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

            // 3. The pure rules.
            const assignments = assignPages(nodes, {
                pageStride: PAGE_STRIDE,
                firstContentTop: FIRST_CONTENT_TOP,
                usableHeight: USABLE_CONTENT_HEIGHT,
            });

            // 4. Jumps → decorations.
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

            // Only dispatch when something actually changed — otherwise this
            // pass (fired on every doc update) would loop.
            const currentArray = currentSet.find();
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
                            // rAF: measure after the DOM has actually laid
                            // the new content out.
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
