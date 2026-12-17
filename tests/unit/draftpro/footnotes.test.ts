/**
 * footnotes.test.ts — Phase 5 "footnotes and references": the editor carries
 * footnotes as atoms, DOCX writes a real footnotes.xml part referenced from
 * the body, and print/preview gets an honest numbered Notes block.
 */
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Footnote, listFootnotes } from '../../../src/components/documents/draftpro/footnotes/Footnote';
import { convertHtmlToOoxml, exportHtmlToDocxBlob } from '../../../src/utils/docxExport';
import { footnotesFromHtml, footnotesBlockHtml } from '../../../src/utils/docxFootnotes';

describe('footnotes — editor', () => {
    it('inserts, numbers and edits footnotes; survives HTML round-trip', () => {
        const editor = new Editor({ extensions: [StarterKit, Footnote], content: '<p>First point.</p>' });
        editor.commands.setTextSelection(13);
        editor.commands.setFootnote('See Evidence Act 2011, s. 68.');
        editor.commands.insertContent(' Second point');
        editor.commands.setFootnote('Confirmed by the witness.');
        const notes = listFootnotes(editor.state.doc);
        expect(notes.map((n) => n.index)).toEqual([1, 2]);
        expect(notes[0].content).toBe('See Evidence Act 2011, s. 68.');
        editor.commands.updateFootnote(notes[1].pos, 'Confirmed by the witness on oath.');
        expect(listFootnotes(editor.state.doc)[1].content).toBe('Confirmed by the witness on oath.');
        const html = editor.getHTML();
        expect(html).toContain('data-type="footnote"');
        expect(html).toContain('data-content="Confirmed by the witness on oath."');
        const reopened = new Editor({ extensions: [StarterKit, Footnote], content: html });
        expect(listFootnotes(reopened.state.doc).map((n) => n.content)).toEqual(['See Evidence Act 2011, s. 68.', 'Confirmed by the witness on oath.']);
        editor.destroy();
        reopened.destroy();
    });
});

describe('footnotes — DOCX', () => {
    const html = '<p>The letter was received.<sup data-type="footnote" data-id="fn-a" data-content="Exhibit A, p. 3.">1</sup> It was not replied to.</p><p>Later.<sup data-type="footnote" data-id="fn-b" data-content="See the witness statement.">2</sup></p>';

    it('registers footnotes in order and references them from the body', () => {
        const state = convertHtmlToOoxml(html);
        expect(state.footnotes).toEqual([
            { id: 1, content: 'Exhibit A, p. 3.' },
            { id: 2, content: 'See the witness statement.' },
        ]);
        const body = state.paragraphs.join('');
        expect(body).toContain('<w:footnoteReference w:id="1"/>');
        expect(body).toContain('<w:footnoteReference w:id="2"/>');
    });

    it('ships footnotes.xml with separator entries, a relationship, a content type and styles', async () => {
        const blob = await exportHtmlToDocxBlob(html, { title: 'Letter' });
        const zip = await JSZip.loadAsync(blob);
        const footnotes = await zip.file('word/footnotes.xml')!.async('string');
        expect(footnotes).toContain('<w:footnote w:type="separator" w:id="-1">');
        expect(footnotes).toContain('<w:footnote w:type="continuationSeparator" w:id="0">');
        expect(footnotes).toContain('<w:footnote w:id="1">');
        expect(footnotes).toContain('Exhibit A, p. 3.');
        expect(footnotes).toContain('<w:footnoteRef/>');
        const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
        expect(rels).toContain('relationships/footnotes" Target="footnotes.xml"');
        const types = await zip.file('[Content_Types].xml')!.async('string');
        expect(types).toContain('/word/footnotes.xml');
        const styles = await zip.file('word/styles.xml')!.async('string');
        expect(styles).toContain('w:styleId="FootnoteText"');
        expect(styles).toContain('w:styleId="FootnoteReference"');
    });

    it('omits the footnotes part for documents without footnotes', async () => {
        const blob = await exportHtmlToDocxBlob('<p>No notes.</p>');
        const zip = await JSZip.loadAsync(blob);
        expect(zip.file('word/footnotes.xml')).toBeFalsy();
    });
});

describe('footnotes — print/preview', () => {
    it('extracts notes from HTML and renders a numbered Notes block', () => {
        const notes = footnotesFromHtml('<p>x<sup data-type="footnote" data-content="Note one">1</sup></p>');
        expect(notes).toEqual([{ content: 'Note one' }]);
        expect(footnotesFromHtml('<p>none</p>')).toEqual([]);
        const block = footnotesBlockHtml(notes);
        expect(block).toContain('Notes');
        expect(block).toContain('<li>Note one</li>');
        expect(footnotesBlockHtml([])).toBe('');
    });
});
