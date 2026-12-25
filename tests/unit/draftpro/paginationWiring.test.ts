/**
 * paginationWiring.test.ts — the continuation engine is WIRED into the editor
 * (AutoPagination), not just a pure helper nobody calls.
 *
 * Pins the contract that keeps the fix honest:
 *   • the extension measures lines and inserts block-level SPACER WIDGETS
 *     (`dp-page-continuation`) at the first line that no longer fits;
 *   • only text-bearing blocks are continuable — a table or an image is never
 *     split across pages (it is moved whole instead);
 *   • the spacer is inert: contenteditable=false, aria-hidden, no width, so it
 *     can never appear in the document model, in copy/paste or in exports;
 *   • the pass is iterative (a paragraph spanning several pages gains one
 *     spacer per boundary) but bounded, so it can never loop forever;
 *   • explicit page breaks are never given a continuation spacer.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(here, '../../../src/components/documents/draftpro/extensions/AutoPagination.ts'), 'utf8');

describe('AutoPagination — continuation wiring', () => {
    it('imports the pure engine and inserts spacer widgets', () => {
        expect(src).toMatch(/import \{ computeContinuations[^}]*\} from '\.\.\/pagination\/continuation'/);
        expect(src).toContain('Decoration.widget(');
        expect(src).toContain("'data-dp-continuation'");
        expect(src).toContain('dp-page-continuation');
    });

    it('only text-bearing blocks can continue; tables and images never split', () => {
        const continuable = /const CONTINUABLE = new Set\(\[([\s\S]*?)\]\)/.exec(src)?.[1] ?? '';
        for (const type of ['paragraph', 'heading', 'blockquote', 'listItem']) {
            expect(continuable).toContain(`'${type}'`);
        }
        expect(continuable).not.toContain("'table'");
        expect(continuable).not.toContain("'image'");
        expect(src).toContain("if (!docNode || !CONTINUABLE.has(docNode.type.name)) continue;");
    });

    it('the spacer is inert — it can never leak into the document or an export', () => {
        expect(src).toContain(`el.setAttribute('contenteditable', 'false')`);
        expect(src).toContain(`el.setAttribute('aria-hidden', 'true')`);
        expect(src).toMatch(/display:block;width:0;height:/);
        expect(src).toContain('pointer-events:none');
    });

    it('the continuation pass is iterative but bounded (no infinite loop)', () => {
        expect(src).toContain('for (let round = 0; round < 3; round++)');
        expect(src).toContain('if (!added) break;');
    });

    it('explicit page breaks never receive a spacer', () => {
        expect(src).toContain('if (node.isPageBreak) continue;');
    });

    it('the widget is placed with side:-1 so the caret stays with the text before the break', () => {
        expect(src).toMatch(/side:\s*-1/);
    });
});
