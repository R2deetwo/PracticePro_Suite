/**
 * ribbonWordModel.test.ts — pins the CORRECTIVE DraftPro ribbon redesign
 * (owner brief: "adopt a familiar desktop word processor interface" with the
 * Microsoft Word desktop application as the primary UI/UX reference).
 *
 * Pins three layers of the contract:
 *  1. The pure model (ribbonModel.ts): Word tab order, persona gating,
 *     Home group sequence, style gallery, spacing list.
 *  2. The layout fix: groups flex across the FULL ribbon width — the
 *     trailing flex-1 spacer that bunched every control into the left
 *     sixth of the screen is gone from the tab-content row.
 *  3. The workspace: theme-aware neutral-grey canvas, page-sheet elevation,
 *     heading levels 1-6 end-to-end (schema → screen CSS → print CSS).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
    RIBBON_TABS, visibleTabsFor, HOME_GROUP_ORDER, STYLE_GALLERY,
    LINE_SPACING_OPTIONS, INSERT_BLOCKS, legalInsertBlocks, sharedInsertBlocks,
} from '../../../src/components/documents/draftpro/ribbonModel';
import { PAGE_CSS_PRINT, PAGE_CSS_SHEET } from '../../../src/utils/pageFormat';

const repoRoot = resolve(__dirname, '../../..');
const ribbonSrc = readFileSync(resolve(repoRoot, 'src/components/documents/draftpro/components/DraftProRibbon.tsx'), 'utf8');
const editorSrc = readFileSync(resolve(repoRoot, 'src/components/documents/tiptap/DraftProEditor.tsx'), 'utf8');
const groupSrc = readFileSync(resolve(repoRoot, 'src/components/documents/draftpro/components/ToolbarPrimitives.tsx'), 'utf8');
const indexCss = readFileSync(resolve(repoRoot, 'src/index.css'), 'utf8');

describe('ribbonModel — the Word-conventional tab strip', () => {
    it('carries the exact Microsoft Word desktop tab order', () => {
        expect([...RIBBON_TABS]).toEqual([
            'File', 'Home', 'Insert', 'Layout', 'References', 'Review', 'View', 'AI Tools',
        ]);
    });

    it('VEGA / unified personas see every tab (full legal drafting surface)', () => {
        expect(visibleTabsFor(false)).toEqual([...RIBBON_TABS]);
    });

    it('ATRIUM never sees the legal-only tabs (References, AI Tools)', () => {
        const atrium = visibleTabsFor(true);
        expect(atrium).toEqual(['File', 'Home', 'Insert', 'Layout', 'Review', 'View']);
        expect(atrium).not.toContain('References');
        expect(atrium).not.toContain('AI Tools');
    });
});

describe('ribbonModel — the Home tab reads like Word', () => {
    it('group sequence is Clipboard | Font | Paragraph | Styles | Editing', () => {
        expect([...HOME_GROUP_ORDER]).toEqual(['Clipboard', 'Font', 'Paragraph', 'Styles', 'Editing']);
    });

    it('the style gallery is Normal + Heading 1-6 — real schema styles only', () => {
        expect(STYLE_GALLERY.map((s) => s.label)).toEqual([
            'Normal', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Heading 5', 'Heading 6',
        ]);
        expect(STYLE_GALLERY[0]).toMatchObject({ kind: 'normal' });
        expect(STYLE_GALLERY.slice(1).map((s) => s.level)).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it('line spacing offers Word\u2019s standard ladder', () => {
        expect([...LINE_SPACING_OPTIONS]).toEqual(['1.0', '1.15', '1.5', '2.0']);
    });
});

describe('ribbonModel — legal drafting blocks never leak into ATRIUM', () => {
    it('court/jurat blocks are legal-tagged; signature/schedule are shared', () => {
        expect(legalInsertBlocks().map((b) => b.label)).toEqual(['Court Caption', 'Parties', 'Jurat']);
        expect(sharedInsertBlocks().map((b) => b.label)).toEqual(['Signature', 'Schedule']);
        const legalIds = new Set(legalInsertBlocks().map((b) => b.id));
        expect(INSERT_BLOCKS.filter((b) => legalIds.has(b.id) && !b.legal)).toEqual([]);
    });
});

describe('ribbon layout — the anti-clustering fix', () => {
    it('tab-content groups flex to share the FULL ribbon width (grow)', () => {
        // The grow lever: flex-1 + min-w-fit — groups distribute the row but
        // can never shrink below their controls (the min-content floor; the
        // old min-w-0 let content spill past the group edge).
        expect(groupSrc).toContain("grow ? 'flex-1 min-w-fit'");
        expect(groupSrc).not.toContain('min-w-0');
        // Every Home-tab group is grown — no dead space at the right of the row.
        for (const group of HOME_GROUP_ORDER) {
            expect(ribbonSrc).toContain(`<ToolbarGroup label="${group}" grow`);
        }
    });

    it('the trailing flex-1 spacer is GONE from the tab-content row', () => {
        // Exactly one intentional spacer remains: the TAB STRIP's right-alignment
        // of the format readout (Word also right-aligns its view readout there).
        // The content row (which carried the clustering bug) carries none.
        const occurrences = ribbonSrc.split('<div className="flex-1" />').length - 1;
        expect(occurrences).toBe(1);
        const stripIndex = ribbonSrc.indexOf('<div className="flex-1" />');
        const strip = ribbonSrc.slice(0, stripIndex);
        expect(strip).toContain('role="tablist"');
    });

    it('ribbon groups keep Word-scale control sizing (28px small buttons, readable labels)', () => {
        expect(groupSrc).toContain('w-7 h-7');          // small buttons
        expect(groupSrc).toContain('text-2xs');         // large-button labels (10px compiled scale)
        expect(groupSrc).toContain('min-w-[46px]');     // large buttons
    });

    it('the ribbon renders tabs through the persona model (visibleTabsFor)', () => {
        expect(ribbonSrc).toContain('visibleTabsFor(isProperty)');
    });

    it('legal insert blocks are gated: ATRIUM gets "Signature & Schedule" only', () => {
        expect(ribbonSrc).toContain("label={isProperty ? 'Signature & Schedule' : 'Legal Structure'}");
        expect(ribbonSrc).toContain('{!isProperty && (');
        expect(ribbonSrc).toContain('Court Caption');
    });
});

describe('document workspace — the paper-on-a-desk contract', () => {
    it('the canvas backdrop is theme-aware neutral grey (no hardcoded light panel)', () => {
        expect(editorSrc).toContain('bg-slate-200 dark:bg-zinc-800"');
        expect(editorSrc).not.toContain("background: '#e2e8f0'");
        expect(editorSrc).toContain('id="draftpro-scroll-area"');
    });

    it('page sheets are LITERAL white paper in every theme (Word dark-mode behaviour)', () => {
        // Paper must NOT ride the theme engine: --color-white flips dark, which
        // turned the sheet into a transparent/dark slab (the "coloured panel").
        expect(editorSrc).toContain('draftpro-page-sheet');
        expect(editorSrc).toContain("backgroundColor: '#ffffff'");
        expect(editorSrc).toContain('0 1px 3px rgba(15,23,42,0.12), 0 10px 28px rgba(15,23,42,0.14)');
        expect(editorSrc).not.toContain('dark:bg-white border border-slate-200 dark:border-zinc-700');
    });

    it('the theme engine emits VALID rgb syntax — no comma-form color variables', () => {
        // Tailwind emits rgb(var(--color-X) / alpha); a comma-form var value
        // mixes legacy and modern syntax = invalid CSS = transparent surfaces.
        const broken = indexCss.match(/--color-[a-z0-9-]+:\s*\d+,\s*\d+,\s*\d+\s*;/g);
        expect(broken).toBeNull();
    });

    it('quick-access Undo/Redo live in the title bar (Word\u2019s QAT position)', () => {
        expect(editorSrc).toContain('Quick-access Undo/Redo');
        expect(editorSrc).toContain('icon={Undo}');
        expect(editorSrc).toContain('icon={Redo}');
    });

    it('zoom: the Fit / percent behaviour stays wired in View and the status bar', () => {
        expect(ribbonSrc).toContain('fitWidth');
        expect(editorSrc).toContain('Fit Width');
    });
});

describe('heading levels 1-6 — schema to print, one contract', () => {
    it('the editor schema exposes all six heading levels', () => {
        expect(editorSrc).toContain('heading: { levels: [1, 2, 3, 4, 5, 6] }');
    });

    it('screen CSS styles h4-h6 like the exporter styles Heading4/5/6', () => {
        expect(editorSrc).toContain('.draftpro-editor-content h4 { font-size: 11pt; font-weight: bold;');
        expect(editorSrc).toContain('.draftpro-editor-content h5 { font-size: 11pt; font-weight: bold; font-style: italic;');
        expect(editorSrc).toContain('.draftpro-editor-content h6 { font-size: 10pt; font-weight: bold; font-style: italic;');
    });

    it('print CSS carries the same heading ladder (DOCX/PDF parity)', () => {
        expect(PAGE_CSS_PRINT).toContain('h4 { font-size: 11pt; font-weight: bold;');
        expect(PAGE_CSS_PRINT).toContain('h5 { font-size: 11pt; font-weight: bold; font-style: italic;');
        expect(PAGE_CSS_PRINT).toContain('h6 { font-size: 10pt; font-weight: bold; font-style: italic;');
        expect(PAGE_CSS_PRINT).toContain('h4 + p, h5 + p, h6 + p');
    });

    it('preview-sheet CSS carries the same heading ladder', () => {
        expect(PAGE_CSS_SHEET).toContain('.page-sheet h4');
        expect(PAGE_CSS_SHEET).toContain('.page-sheet h5');
        expect(PAGE_CSS_SHEET).toContain('.page-sheet h6');
    });
});

describe('Home tab — every control stays functional (no dead buttons)', () => {
    it('clipboard actions are real implementations, not placeholders', () => {
        expect(ribbonSrc).toContain('document.execCommand(\'copy\')');
        expect(ribbonSrc).toContain('document.execCommand(\'cut\')');
        expect(ribbonSrc).toContain('navigator.clipboard');
        // Blocked-clipboard path is honest, not silent.
        expect(ribbonSrc).toContain('use Ctrl+V to paste');
    });

    it('Styles tiles apply real schema commands (paragraph / toggleHeading)', () => {
        expect(ribbonSrc).toContain('setParagraph()');
        expect(ribbonSrc).toContain('toggleHeading({ level: item.level as any })');
    });

    it('Editing group wires Find/Replace to the review panel and Select All to the editor', () => {
        expect(ribbonSrc).toContain("openReview('find')");
        expect(ribbonSrc).toContain('selectAll()');
    });
});
