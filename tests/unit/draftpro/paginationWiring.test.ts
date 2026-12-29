/**
 * paginationWiring.test.ts — pins the rebuilt AutoPagination engine's wiring.
 *
 * The old engine had four defects: it read widget specs from d.type.attrs
 * (widgets keep them in d.spec), mapped line starts with caretRangeFromPoint
 * (which returns null off-screen), checked forcePagination on view.state.tr
 * (a fresh empty transaction), and compared editor-relative offsetTop with
 * page-sheet-relative content tops. These pins keep the rebuilt engine honest.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(here, '../../../src/components/documents/draftpro/extensions/AutoPagination.ts'), 'utf8');

describe('AutoPagination — rebuilt engine wiring', () => {
    it('measures lines with Range rectangles, which work off-screen', () => {
        expect(src).toContain('range.getClientRects()');
        expect(src).toContain('offsetAtLineTop');
        expect(src).toContain('charRect(');
        expect(src).not.toContain('document.caretRangeFromPoint');
        expect(src).not.toContain('document.caretPositionFromPoint');
    });

    it('never reads widget specs from d.type.attrs (the old engine did)', () => {
        expect(src).not.toContain("d.type?.attrs?.['data-dp-continuation']");
        expect(src).not.toContain('readState');
        // The rebuilt engine clears decorations and tracks the applied set
        // itself instead of reading old widget data back from the DOM.
        expect(src).toContain('dispatchSet(view, []);');
        expect(src).toContain('const applied = new Map<string, Decoration>();');
    });

    it('tracks forcePagination in plugin state so zoom/font/letterhead passes run', () => {
        expect(src).toContain("tr.getMeta('forcePagination')");
        expect(src).toContain('force: value.force + 1');
        expect(src).toContain('prev.force !== next.force');
        expect(src).not.toContain("view.state.tr.getMeta('forcePagination')");
    });

    it('clears decorations, measures the natural layout, and adds one break at a time', () => {
        expect(src).toContain('dispatchSet(view, []);');
        expect(src).toContain('for (let iteration = 0; iteration < 1000; iteration++)');
        expect(src).toContain('const violation = findViolation(view, g);');
        expect(src).toContain('if (!violation) break;');
        expect(src).toContain('applied.set(key, deco);');
    });

    it('uses one coordinate system: the scale wrapper, not editor offsetTop', () => {
        expect(src).toContain('[data-dp-scale]');
        expect(src).toContain('[data-dp-editor-overlay]');
        expect(src).toContain('scaleRect.top');
        expect(src).not.toContain('offsetTop - jump');
    });

    it('the spacer is inert — it can never leak into the document or an export', () => {
        expect(src).toContain("el.setAttribute('contenteditable', 'false')");
        expect(src).toContain("el.setAttribute('aria-hidden', 'true')");
        expect(src).toMatch(/display:block;width:0;height:/);
        expect(src).toContain('pointer-events:none');
    });

    it('tables break between rows and repeat the header row', () => {
        expect(src).toContain("kind: 'tableRow'");
        expect(src).toContain("'data-dp-table-spacer'");
        expect(src).toContain("'data-dp-table-header'");
        expect(src).toContain('tableHeaderRowDom');
        expect(src).toContain('dp-table-header-repeat');
    });

    it('an explicit pageBreak forces the following content onto a new page', () => {
        expect(src).toContain('if (block.isPageBreak)');
        expect(src).toContain('forcedPage');
        expect(src).toContain("kind: 'blockJump'");
    });

    it('never mutates the saved document — decorations only', () => {
        expect(src).toContain('Decoration.widget(');
        expect(src).toContain('Decoration.node(');
        expect(src).not.toContain('insertContent');
        expect(src).not.toContain('replaceWith');
    });

    it('all dimensions come from the shared page contract', () => {
        expect(src).toContain("from '../../../../utils/pageFormat'");
        expect(src).toContain('A4_SHEET_PX');
        expect(src).toContain('PAGE_SHEET_GAP_PX');
    });
});
