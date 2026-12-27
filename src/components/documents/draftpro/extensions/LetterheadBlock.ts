/**
 * draftpro/extensions/LetterheadBlock.ts — the Insert Letterhead node
 * (2026-12-27, letterhead round).
 *
 * WHY A SCHEMA NODE
 * Inserting raw `<div class="letterhead">…</div>` into TipTap loses the
 * wrapper (unknown-block children get hoisted), so the block could never be
 * detected, replaced or removed without damaging neighbouring content — and
 * a second insert would DUPLICATE the letterhead. A real node solves all of
 * it: the wrapper survives getHTML/setContent round-trips (so print, export
 * and reopen all carry it), insert can REPLACE an existing block atomically,
 * and removal deletes exactly one top-level node — every other paragraph,
 * its numbering and the pagination are untouched.
 *
 * CONTENT MODEL: `block+` — the letterhead's own paragraphs/image/rule are
 * ordinary ProseMirror content INSIDE the node (schema-native marks carry
 * the sizing/alignment), so exports see real markup, not an empty shell.
 *
 * DEDUPE CONTRACT (see src/utils/letterhead.ts):
 *   • `div[data-letterhead="firm"]` — the Insert action's marker.
 *   • `div.letterhead` — the plain root the AST drafting engine emits
 *     (src/legal/drafting/astToHtml.ts); generated letters parse into this
 *     node too, so they dedupe against an inserted letterhead.
 */
import { Node, mergeAttributes } from '@tiptap/core';

export const LetterheadBlock = Node.create({
    name: 'letterheadBlock',
    group: 'block',
    content: 'block+',
    defining: true,

    parseHTML() {
        return [
            { tag: 'div[data-letterhead="firm"]' },
            { tag: 'div.letterhead' },
        ];
    },

    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes(HTMLAttributes, {
            class: 'letterhead',
            'data-letterhead': 'firm',
        }), 0];
    },
});

export default LetterheadBlock;
