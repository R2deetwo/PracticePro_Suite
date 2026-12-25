/**
 * ParagraphSpacing — space-before / space-after on paragraphs and headings.
 *
 * WHY (DraftPro document-processor upgrade, 2026-12-21): the ribbon had line
 * spacing but NO paragraph spacing control, and the line-spacing buttons
 * called `selectAll()` — they applied to the whole document instead of the
 * selection. This extension adds the two real document attributes; they are
 * stored on the block (so they persist, export and undo), rendered as CSS
 * margins (so pagination and print both respect them), and are selection-aware
 * through TipTap's `updateAttributes`.
 *
 * Jurisdiction-neutral: no locale-specific formatting logic.
 */
import { Extension } from '@tiptap/core';

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        paragraphSpacing: {
            setSpaceBefore: (value: string | null) => ReturnType;
            setSpaceAfter: (value: string | null) => ReturnType;
            unsetParagraphSpacing: () => ReturnType;
        };
    }
}

const TYPES = ['paragraph', 'heading'];

/** Parse a CSS length ("0pt", "12px", "1em") to px for arithmetic. */
export function lengthToPx(value: string | null | undefined): number {
    if (!value) return 0;
    const m = /^([\d.]+)\s*(px|pt|em|rem)?$/.exec(String(value).trim());
    if (!m) return 0;
    const n = parseFloat(m[1]);
    switch (m[2]) {
        case 'pt': return n * 1.3333;
        case 'em':
        case 'rem': return n * 12;
        default: return n;
    }
}

export const ParagraphSpacing = Extension.create({
    name: 'paragraphSpacing',

    addGlobalAttributes() {
        return [
            {
                types: TYPES,
                attributes: {
                    spaceBefore: {
                        default: null,
                        parseHTML: (element) => element.style.marginTop || null,
                        renderHTML: (attributes) => (attributes.spaceBefore ? { style: `margin-top: ${attributes.spaceBefore}` } : {}),
                    },
                    spaceAfter: {
                        default: null,
                        parseHTML: (element) => element.style.marginBottom || null,
                        renderHTML: (attributes) => (attributes.spaceAfter ? { style: `margin-bottom: ${attributes.spaceAfter}` } : {}),
                    },
                },
            },
        ];
    },

    addCommands() {
        return {
            setSpaceBefore:
                (value: string | null) =>
                    ({ commands }: { commands: any }) => {
                        let success = true;
                        TYPES.forEach((type) => {
                            success = commands.updateAttributes(type, { spaceBefore: value }) && success;
                        });
                        return success;
                    },
            setSpaceAfter:
                (value: string | null) =>
                    ({ commands }: { commands: any }) => {
                        let success = true;
                        TYPES.forEach((type) => {
                            success = commands.updateAttributes(type, { spaceAfter: value }) && success;
                        });
                        return success;
                    },
            unsetParagraphSpacing:
                () =>
                    ({ commands }: { commands: any }) => {
                        let success = true;
                        TYPES.forEach((type) => {
                            success = commands.updateAttributes(type, { spaceBefore: null, spaceAfter: null }) && success;
                        });
                        return success;
                    },
        };
    },
});

export default ParagraphSpacing;
