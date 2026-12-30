/**
 * LegalPartiesGroup — the golden caption group.
 *
 * Names | three-piece brace | designation. The brace is built from two fixed
 * hooks, a fixed cusp and two flex stems (never a stretched SVG, never JS
 * measurement). The node view and renderHTML emit the same structure, so the
 * editor, print, PDF and serialised HTML match. The designation stays editable
 * in the node view and is stored as the node's `label` attribute.
 */
import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper, NodeViewContent } from '@tiptap/react';
import React from 'react';

const Brace = () => (
    <div className="brace" aria-hidden="true">
        <svg width="16" height="12" viewBox="0 0 16 12"><path d="M0.5 0.5 C6 0.5 8 2.5 8 8 L8 12" fill="none" stroke="currentColor" strokeWidth="1" /></svg>
        <div className="stem" />
        <svg width="16" height="24" viewBox="0 0 16 24"><path d="M8 0 L8 5 C8 9 10 12 15.5 12 C10 12 8 15 8 19 L8 24" fill="none" stroke="currentColor" strokeWidth="1" /></svg>
        <div className="stem" />
        <svg width="16" height="12" viewBox="0 0 16 12"><path d="M8 0 L8 4 C8 9.5 6 11.5 0.5 11.5" fill="none" stroke="currentColor" strokeWidth="1" /></svg>
    </div>
);

const BRACE_SPEC = [
    'div',
    { class: 'brace', 'aria-hidden': 'true' },
    ['svg', { width: '16', height: '12', viewBox: '0 0 16 12' }, ['path', { d: 'M0.5 0.5 C6 0.5 8 2.5 8 8 L8 12', fill: 'none', stroke: 'currentColor', 'stroke-width': '1' }]],
    ['div', { class: 'stem' }],
    ['svg', { width: '16', height: '24', viewBox: '0 0 16 24' }, ['path', { d: 'M8 0 L8 5 C8 9 10 12 15.5 12 C10 12 8 15 8 19 L8 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1' }]],
    ['div', { class: 'stem' }],
    ['svg', { width: '16', height: '12', viewBox: '0 0 16 12' }, ['path', { d: 'M8 0 L8 4 C8 9.5 6 11.5 0.5 11.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1' }]],
] as unknown as Array<unknown>;

export const LegalPartiesGroup = Node.create({
    name: 'legalPartiesGroup',
    group: 'block',
    content: 'block+',
    draggable: true,

    addAttributes() {
        return {
            label: {
                default: 'CLAIMANTS',
                parseHTML: element => element.getAttribute('data-label'),
                renderHTML: attributes => ({ 'data-label': attributes.label }),
            },
            count: {
                default: 0,
                parseHTML: element => Number(element.getAttribute('data-count') || 0),
                renderHTML: attributes => ({ 'data-count': String(attributes.count) }),
            },
            presentation: {
                default: 'brace',
                parseHTML: element => element.getAttribute('data-presentation') || 'brace',
                renderHTML: attributes => ({ 'data-presentation': attributes.presentation }),
            },
            subLabel: {
                default: '',
                parseHTML: element => element.getAttribute('data-sublabel') || '',
                renderHTML: attributes => ({ 'data-sublabel': attributes.subLabel }),
            },
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-type="legal-parties-group"]' }];
    },

    renderHTML({ HTMLAttributes }) {
        const label = String(HTMLAttributes['data-label'] || 'CLAIMANTS');
        const sub = String(HTMLAttributes['data-sublabel'] || '');
        return [
            'div',
            mergeAttributes(HTMLAttributes, {
                'data-type': 'legal-parties-group',
                class: 'group',
                role: 'group',
                'aria-label': label,
            }),
            ['ol', { class: 'names', style: 'list-style:none' }, 0],
            ...(String(HTMLAttributes['data-presentation'] || 'brace') === 'brace' ? [BRACE_SPEC] : []),
            ['div', { class: 'glabel' }, label, sub ? ['span', { class: 'sub' }, sub] : ''],
        ];
    },

    addNodeView() {
        return ReactNodeViewRenderer(LegalPartiesGroupComponent);
    },
});

const LegalPartiesGroupComponent: React.FC<any> = ({ node, updateAttributes }) => {
    const label = String(node.attrs.label || '');
    const sub = String(node.attrs.subLabel || '');
    return (
        <NodeViewWrapper
            className="group"
            data-type="legal-parties-group"
            data-presentation={String(node.attrs.presentation || 'brace')}
            data-count={String(node.attrs.count || 0)}
            role="group"
            aria-label={label}
        >
            <ol className="names" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                <NodeViewContent className="outline-none" />
            </ol>
            {String(node.attrs.presentation || 'brace') === 'brace' ? <Brace /> : null}
            <div className="glabel" style={{ alignSelf: 'center' }}>
                <input
                    autoComplete="off"
                    data-lpignore="true"
                    aria-label="Party group designation"
                    value={label}
                    onChange={(e) => updateAttributes({ label: e.target.value })}
                    placeholder="DESIGNATION"
                    style={{
                        width: '100%',
                        minWidth: '120px',
                        background: 'transparent',
                        border: 'none',
                        outline: 'none',
                        fontWeight: 600,
                        textTransform: 'uppercase',
                        letterSpacing: '0.05em',
                    }}
                />
                {sub ? <span className="sub">{sub}</span> : null}
            </div>
        </NodeViewWrapper>
    );
};
