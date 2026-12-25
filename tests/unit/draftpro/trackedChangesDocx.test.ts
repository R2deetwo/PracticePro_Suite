/**
 * trackedChangesDocx.test.ts — Phase 5 §13.2 / Phase 4 output: tracked changes
 * export to DOCX as REAL Word revisions (w:ins / w:del with author + date),
 * or flatten to clean text with an explicit user choice.
 */
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { convertHtmlToOoxml, exportHtmlToDocxBlob, flattenTrackedHtml } from '../../../src/utils/docxExport';

const tracked = `<p>The tenant <span data-track="insert" data-track-id="tc-1" data-author="Ada Okonkwo" data-date="2026-12-17T09:00:00.000Z" class="dp-track-insert">shall pay </span>rent <span data-track="delete" data-track-id="tc-2" data-author="Ada Okonkwo" data-date="2026-12-17T09:05:00.000Z" class="dp-track-delete">on or before the 5th </span>monthly.</p>`;

describe('DOCX — tracked changes as real Word revisions', () => {
    it('writes w:ins with author, date and a numeric id', () => {
        const state = convertHtmlToOoxml(tracked);
        const body = state.paragraphs.join('\n');
        expect(body).toContain('<w:ins w:id="100" w:author="Ada Okonkwo" w:date="2026-12-17T09:00:00.000Z">');
        expect(body).toMatch(/<w:ins [^>]*><w:r><w:t xml:space="preserve">shall pay <\/w:t><\/w:r><\/w:ins>/);
        expect(body).not.toContain('</w:t></w:del>');
        expect(state.hasTrackedChanges).toBe(true);
    });

    it('writes w:del with delText (never w:t) so Word treats it as a deletion', () => {
        const body = convertHtmlToOoxml(tracked).paragraphs.join('\n');
        expect(body).toContain('<w:del w:id="101" w:author="Ada Okonkwo" w:date="2026-12-17T09:05:00.000Z">');
        expect(body).toContain('<w:delText xml:space="preserve">on or before the 5th </w:delText>');
        // Untouched text stays ordinary
        expect(body).toContain('<w:t xml:space="preserve">rent </w:t>');
    });

    it('keeps untracked documents revision-free', () => {
        const state = convertHtmlToOoxml('<p>No revisions here.</p>');
        expect(state.hasTrackedChanges).toBe(false);
        expect(state.paragraphs.join('')).not.toContain('<w:ins');
    });

    it('flattens to the accepted text when the user chooses "accept"', () => {
        const accepted = flattenTrackedHtml(tracked, 'accept');
        expect(accepted).toBe('<p>The tenant shall pay rent monthly.</p>');
        const state = convertHtmlToOoxml(tracked, { trackedChanges: 'accept' });
        expect(state.hasTrackedChanges).toBe(false);
        expect(state.paragraphs.join('')).toContain('shall pay rent monthly');
    });

    it('flattens to the original text when the user chooses "reject"', () => {
        const rejected = flattenTrackedHtml(tracked, 'reject');
        expect(rejected).toBe('<p>The tenant rent on or before the 5th monthly.</p>');
        const state = convertHtmlToOoxml(tracked, { trackedChanges: 'reject' });
        expect(state.hasTrackedChanges).toBe(false);
        expect(state.paragraphs.join('')).not.toContain('shall pay');
    });

    it('ships the revisions inside a valid DOCX package', async () => {
        const blob = await exportHtmlToDocxBlob(tracked, { title: 'Tenancy' });
        const zip = await JSZip.loadAsync(blob);
        const doc = await zip.file('word/document.xml')!.async('string');
        expect(doc).toContain('<w:ins ');
        expect(doc).toContain('<w:del ');
        expect(doc).toContain('<w:delText');
    });
});
