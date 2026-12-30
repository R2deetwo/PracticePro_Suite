/**
 * LegalPartiesGroup — one side of a Nigerian court-process caption with a
 * real right curly brace and the designation at the cusp.
 *
 * The serialised HTML (renderHTML) and the editor node view emit the SAME
 * 3-column grid — names | brace | designation — with inline styles and an
 * inline SVG. That is what makes editor, print, PDF and preview match: the
 * print pipeline clones the editor DOM, and the DOCX exporter sees the
 * serialised grid. The brace is drawn as an SVG path with
 * vector-effect="non-scaling-stroke"; it stretches with the names column.
 *
 * The node content is the party rows. The label stays editable in the node
 * view and is stored as the node's `label` attribute.
 */
import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper, NodeViewContent } from '@tiptap/react';
import React from 'react';

const BRACE_PATH =
    'M2 0 C14 0 14 8 14 18 L14 42 C14 48 18 50 20 50 ' +
    'C18 50 14 52 14 58 L14 82 C14 92 14 100 2 100';

const GRID_STYLE =
    'display:grid;grid-template-columns:1fr 14mm auto;align-items:stretch;' +
    'column-gap:4mm;margin:0 0 0.6em 0;';

const BRACE_SVG = (
    <svg
        viewBox="0 0 20 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        style={{ width: '14mm', height: '100%', display: 'block' }}
    >
        <path
            d={BRACE_PATH}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.2}
            vectorEffect="non-scaling-stroke"
        />
    </svg>
);

/** The same brace as a ProseMirror DOMOutputSpec (renderHTML cannot use a
 *  React element). */
const BRACE_SVG_SPEC = [
    'svg',
    {
        viewBox: '0 0 20 100',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true',
        style: 'width:14mm;height:100%;display:block;',
    },
    [
        'path',
        {
            d: BRACE_PATH,
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '1.2',
            'vector-effect': 'non-scaling-stroke',
        },
    ],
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
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-type="legal-parties-group"]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return [
            'div',
            mergeAttributes(HTMLAttributes, {
                'data-type': 'legal-parties-group',
                role: 'group',
                'aria-label': HTMLAttributes['data-label'] || HTMLAttributes.label || 'Party group',
                style: GRID_STYLE,
            }),
            ['div', { style: 'min-width:0;' }, 0],
            ['div', { style: 'display:flex;align-items:stretch;justify-content:center;' }, BRACE_SVG_SPEC],
            [
                'div',
                { style: 'align-self:center;font-weight:600;font-variant:all-small-caps;letter-spacing:0.06em;' },
                HTMLAttributes['data-label'] || HTMLAttributes.label || 'CLAIMANTS',
            ],
        ];
    },

    addNodeView() {
        return ReactNodeViewRenderer(LegalPartiesGroupComponent);
    },
});

const LegalPartiesGroupComponent: React.FC<any> = ({ node, updateAttributes }) => {
    const label = String(node.attrs.label || '');
    const presentation = String(node.attrs.presentation || 'brace');
    return (
        <NodeViewWrapper
            className="legal-parties-group"
            data-type="legal-parties-group"
            data-presentation={presentation}
            data-count={String(node.attrs.count || 0)}
            style={{ display: 'grid', gridTemplateColumns: '1fr 14mm auto', alignItems: 'stretch', columnGap: '4mm', margin: '0 0 0.6em 0' }}
        >
            <div style={{ minWidth: 0 }}>
                <NodeViewContent className="outline-none" />
            </div>
            <div style={{ display: 'flex', alignItems: 'stretch', justifyContent: 'center' }}>
                {BRACE_SVG}
            </div>
            <div style={{ alignSelf: 'center' }}>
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
                        fontVariant: 'all-small-caps',
                        letterSpacing: '0.06em',
                        textTransform: 'uppercase',
                    }}
                />
            </div>
        </NodeViewWrapper>
    );
};
