/**
 * Footnote — inline atom node (DraftPro rebuild, Phase 5 "footnotes and
 * references"). The footnote text lives in the node attribute `content`
 * (plain text), the marker renders as a superscript number that follows the
 * document order, and the DOCX exporter writes real Word footnotes
 * (footnotes.xml + w:footnoteReference). Print output appends the notes as
 * a numbered "Notes" block (see utils/docxFootnotes.ts → footnotesBlockHtml).
 */
import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper } from '@tiptap/react';
import React from 'react';

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        footnote: {
            /** Insert a footnote at the cursor with optional initial text. */
            setFootnote: (content?: string) => ReturnType;
            /** Update the text of the footnote at `pos`. */
            updateFootnote: (pos: number, content: string) => ReturnType;
        };
    }
}

export const FOOTNOTE_TYPE = 'footnote';

/** All footnotes in document order with their positions. */
export function listFootnotes(doc: any): { pos: number; id: string; content: string; index: number }[] {
    const out: { pos: number; id: string; content: string; index: number }[] = [];
    doc.descendants((node: any, pos: number) => {
        if (node.type.name === FOOTNOTE_TYPE) {
            out.push({ pos, id: node.attrs.id, content: node.attrs.content || '', index: out.length + 1 });
            return false;
        }
        return true;
    });
    return out;
}

export const Footnote = Node.create({
    name: FOOTNOTE_TYPE,
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,

    addAttributes() {
        return {
            id: {
                default: null,
                parseHTML: (el: HTMLElement) => el.getAttribute('data-id'),
                renderHTML: (a: any) => ({ 'data-id': a.id }),
            },
            content: {
                default: '',
                parseHTML: (el: HTMLElement) => el.getAttribute('data-content') || '',
                renderHTML: (a: any) => ({ 'data-content': a.content }),
            },
        };
    },

    parseHTML() {
        return [{ tag: 'sup[data-type="footnote"]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['sup', mergeAttributes(HTMLAttributes, { 'data-type': 'footnote', class: 'dp-footnote' }), ''];
    },

    addCommands() {
        return {
            setFootnote:
                (content?: string) =>
                    ({ chain }) =>
                        chain()
                            .insertContent({
                                type: this.name,
                                attrs: { id: `fn-${Date.now().toString(36)}`, content: content || '' },
                            })
                            .run(),
            updateFootnote:
                (pos: number, content: string) =>
                    ({ tr }) => {
                        const node = tr.doc.nodeAt(pos);
                        if (!node || node.type.name !== this.name) return false;
                        tr.setNodeMarkup(pos, undefined, { ...node.attrs, content });
                        return true;
                    },
        };
    },

    addNodeView() {
        return ReactNodeViewRenderer(FootnoteView);
    },
});

const FootnoteView: React.FC<any> = (props) => {
    const { node, editor, getPos } = props;
    const pos = getPos();
    const index = listFootnotes(editor.state.doc).find((f) => f.pos === pos)?.index ?? 1;
    const open = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent('draftpro:edit-footnote', { detail: { pos } }));
    };
    return (
        <NodeViewWrapper as="sup" className="dp-footnote" style={{ display: 'inline' }}>
            <span
                contentEditable={false}
                onClick={open}
                className="cursor-pointer text-[0.65em] align-super text-blue-700 dark:text-blue-300 font-semibold"
                title={node.attrs.content ? `Footnote ${index}: ${node.attrs.content}` : `Footnote ${index} — click to edit`}
                data-type="footnote"
                data-id={node.attrs.id}
                data-content={node.attrs.content}
            >
                {index}
            </span>
        </NodeViewWrapper>
    );
};

export default Footnote;
