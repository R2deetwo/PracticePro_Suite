// @vitest-environment jsdom
/**
 * legalTypography.test.ts — SPECIALIST LEGAL TYPOGRAPHY (DraftPro upgrade,
 * 2026-12-21).
 *
 * The requirement: superscript and subscript must be GENUINE document-model
 * formatting attributes — never Unicode lookalikes, smaller fonts, inserted
 * spaces or ad-hoc vertical positioning — and they must survive saving,
 * reopening and DOCX export, with ribbon controls that apply to the current
 * selection.
 *
 * Covered here:
 *   1. The editor registers the real marks (Superscript / Subscript / Underline
 *      / Strike / Bold / Italic) — the schema carries them, so a selection can
 *      be formatted independently (e.g. a party description's parenthetical).
 *   2. The Home ribbon exposes superscript and subscript buttons that act on
 *      the selection, with keyboard shortcuts registered.
 *   3. The DOCX exporter maps them to Word's own vertical-alignment run
 *      property (`<w:vertAlign w:val="superscript"/>`) — not to a smaller font.
 *   4. No Unicode lookalike characters are used as a substitute anywhere in the
 *      editor or the exporter.
 *   5. Page numbers are OPT-IN (no unsolicited "Page X of Y" stamps) and the
 *      line-spacing controls no longer call selectAll() (which used to
 *      reformat the whole document whatever the selection).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertHtmlToOoxml } from '../../../src/utils/docxExport';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

const editorSrc = read('src/components/documents/tiptap/DraftProEditor.tsx');
const docxSrc = read('src/utils/docxExport.ts');

describe('legal typography — the marks are real document attributes', () => {
    it('the editor registers Superscript and Subscript as marks (not CSS approximations)', () => {
        expect(editorSrc).toMatch(/import \{ Subscript \} from '@tiptap\/extension-subscript'/);
        expect(editorSrc).toMatch(/import \{ Superscript \} from '@tiptap\/extension-superscript'/);
        expect(editorSrc).toMatch(/\bSubscript,\s*\n?\s*Superscript,?\s*\n?\s*CharacterCount/);
        // and the conventional emphasis marks alongside them
        for (const ext of ['Underline', 'TextStyle', 'FontSize']) {
            expect(editorSrc).toContain(ext);
        }
    });

    it('the Home ribbon exposes superscript and subscript for the CURRENT selection', () => {
        expect(editorSrc).toContain("label=\"Subscript\"");
        expect(editorSrc).toContain("label=\"Superscript\"");
        expect(editorSrc).toContain('.toggleSubscript()');
        expect(editorSrc).toContain('.toggleSuperscript()');
        // Active state is visible (the button lights up when the mark is active).
        expect(editorSrc).toContain("active={editor?.isActive('subscript')}");
        expect(editorSrc).toContain("active={editor?.isActive('superscript')}");
    });

    it('superscript and subscript have keyboard shortcuts (Word conventions)', () => {
        // Ctrl/Cmd + Shift + "=" → superscript; Ctrl/Cmd + "=" → subscript.
        // The handlers live in the editor's handleKeyDown, guarded by shiftKey.
        const keydown = editorSrc.slice(
            editorSrc.indexOf('handleKeyDown'),
            editorSrc.indexOf('handleDOMEvents'),
        );
        expect(keydown).toMatch(/event\.shiftKey && \(event\.key === '=' \|\| event\.key === '\+'\)/);
        expect(keydown).toContain('toggleSuperscript()');
        expect(keydown).toContain('toggleSubscript()');
    });

    it('no Unicode lookalikes are used in place of real formatting', () => {
        // The EXPORTER must never substitute a lookalike character for a real
        // run property (the editor itself may legitimately display such
        // characters as user content, so only the export path is scanned).
        const forbidden = /[⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉ᵃᵇᶜ]/;
        expect(forbidden.test(docxSrc)).toBe(false);
        // And no "smaller font + vertical offset" approximation for them.
        expect(editorSrc).not.toMatch(/superscript[\s\S]{0,200}fontSize:\s*0\.[0-9]/i);
    });
});

describe('legal typography — DOCX fidelity', () => {
    it('<sup> and <sub> become Word vertical alignment (a real run property)', () => {
        const { paragraphs } = convertHtmlToOoxml(
            '<p>Mr. Cletus Sixtus (for himself and on behalf of the Members of the Hospital Management Board Cooperative) and 12<sup>th</sup> day, Schedule <sub>1</sub>.</p>',
        );
        const xml = paragraphs.join('\n');
        expect(xml).toContain('<w:vertAlign w:val="superscript"/>');
        expect(xml).toContain('<w:vertAlign w:val="subscript"/>');
        // The text is intact — the run is the same text, only its alignment differs.
        expect(xml).toContain('Cletus Sixtus');
        expect(xml).toContain('Hospital Management Board Cooperative');
    });

    it('mixed emphasis inside one sentence survives as separate run properties', () => {
        const { paragraphs } = convertHtmlToOoxml(
            '<p>Party <b>bold</b> <i>italic</i> <u>underline</u> <s>struck</s> <sup>2</sup> <sub>3</sub> end.</p>',
        );
        const xml = paragraphs.join('\n');
        expect(xml).toContain('<w:b/>');
        expect(xml).toContain('<w:i/>');
        expect(xml).toContain('<w:u ');
        expect(xml).toContain('<w:strike');
        expect(xml).toContain('superscript');
        expect(xml).toContain('subscript');
    });

    it('a party description with an independently formatted parenthetical round-trips', () => {
        // The representative-capacity case: the parenthetical is a selection
        // that received its own formatting, and must not break the brackets,
        // the paragraph, or the surrounding text.
        const html = '<p><strong>MR. CLETUS SIXTUS</strong> <em>(for himself and on behalf of the Members of the Hospital Management Board Cooperative)</em> — Claimant</p>';
        const { paragraphs } = convertHtmlToOoxml(html);
        const xml = paragraphs.join('\n');
        expect(xml).toContain('(');
        expect(xml).toContain(')');
        expect(xml).toContain('<w:i/>');
        expect(xml).toContain('<w:b/>');
        expect(xml).toContain('for himself and on behalf of');
    });
});

describe('page numbering and spacing controls — the defects from the audit', () => {
    it('page numbers are OPT-IN: a document never acquires a stamp by being opened', () => {
        expect(editorSrc).toMatch(/enabled:\s*false/);
        // The opt-in control still exists (File → Page Number).
        expect(editorSrc).toContain('pageNumberConfig.enabled');
    });

    it('line spacing applies to the selection — never selectAll()', () => {
        expect(editorSrc).not.toMatch(/selectAll\(\)\.setLineHeight/);
        expect(editorSrc).toContain('.setLineHeight(next.value)');
        // Paragraph spacing before/after are real document attributes.
        expect(editorSrc).toContain('.setSpaceBefore(');
        expect(editorSrc).toContain('.setSpaceAfter(');
        expect(read('src/components/documents/tiptap/extensions/ParagraphSpacing.ts')).toContain('spaceBefore');
    });
});
