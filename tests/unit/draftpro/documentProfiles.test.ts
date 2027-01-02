/**
 * documentProfiles.test.ts — the document profile registry (rebuild
 * §12.1) is data, not behaviour: pin its shape and the deterministic
 * snippet builders that drive the Insert tab's legal structure tools.
 */
import { describe, it, expect } from 'vitest';
import {
    DOCUMENT_PROFILES,
    DOCUMENT_PROFILE_LIST,
    guessDocumentProfile,
    courtCaptionHtml,
    signatureBlockHtml,
    juratBlockHtml,
    scheduleHtml,
} from '../../../src/components/documents/draftpro/documentProfiles';

describe('document profiles — the seven families', () => {
    it('registers exactly the seven profile families of the master brief', () => {
        expect(Object.keys(DOCUMENT_PROFILES).sort()).toEqual([
            'affidavit', 'contract', 'court_process', 'formal_letter',
            'general', 'legal_opinion', 'written_address',
        ]);
        expect(DOCUMENT_PROFILE_LIST).toHaveLength(7);
    });

    it('PART C: every profile keeps the Nigerian-practice FONT (TNR 12pt) — but the families are now DIFFERENTIATED', () => {
        // PIN CHANGE (2026-12-30, composition registry): the old pin asserted
        // the defect — all seven families IDENTICAL at 1.5/justified. The
        // assertion's real meaning (the professional Nigerian-practice base
        // typeface and size) is kept; the composition differentiation now has
        // its own suite (documentComposition.test.ts, 28 tests).
        for (const profile of DOCUMENT_PROFILE_LIST) {
            expect(profile.defaults.fontFamily).toContain('Times New Roman');
            expect(profile.defaults.fontSizePt).toBe(12);
        }
        // Court filings keep the conservative 1.5 justified rhythm; commercial
        // documents take the tighter 1.15 rhythm (contracts justified, letters
        // left-aligned — the C4 house-style table).
        expect(DOCUMENT_PROFILES.court_process.defaults.lineHeight).toBe(1.5);
        expect(DOCUMENT_PROFILES.affidavit.defaults.lineHeight).toBe(1.5);
        expect(DOCUMENT_PROFILES.written_address.defaults.lineHeight).toBe(1.5);
        expect(DOCUMENT_PROFILES.contract.defaults.lineHeight).toBe(1.15);
        expect(DOCUMENT_PROFILES.formal_letter.defaults.lineHeight).toBe(1.15);
        expect(DOCUMENT_PROFILES.legal_opinion.defaults.lineHeight).toBe(1.15);
        expect(DOCUMENT_PROFILES.court_process.defaults.textAlign).toBe('justify');
        expect(DOCUMENT_PROFILES.formal_letter.defaults.textAlign).toBe('left');
        // Each family resolves from the ONE registry — no second engine.
        for (const profile of DOCUMENT_PROFILE_LIST) {
            expect(profile.bodyComposition).toBeTruthy();
        }
    });

    it('the affidavit profile offers the jurat tool; court processes offer the caption', () => {
        expect(DOCUMENT_PROFILES.affidavit.structuralTools).toContain('juratBlock');
        expect(DOCUMENT_PROFILES.court_process.structuralTools).toContain('courtCaption');
        expect(DOCUMENT_PROFILES.contract.structuralTools).toContain('schedule');
    });

    it('guessDocumentProfile maps real titles to families (conservative fallback)', () => {
        expect(guessDocumentProfile('supporting_affidavit').id).toBe('affidavit');
        expect(guessDocumentProfile('Final Written Address').id).toBe('written_address');
        expect(guessDocumentProfile('Tenancy / Lease Agreement').id).toBe('contract');
        expect(guessDocumentProfile('Engagement Letter').id).toBe('formal_letter');
        expect(guessDocumentProfile('Statement of Claim').id).toBe('court_process');
        expect(guessDocumentProfile('totally unknown').id).toBe('general');
    });
});

describe('structural snippet builders — AST-shaped, placeholder-driven', () => {
    it('court caption: centred heading lines, right suit number, parties group, pills', () => {
        const html = courtCaptionHtml();
        expect(html).toContain('IN THE ');
        expect(html).toContain('JUDICIAL DIVISION');
        expect(html).toContain('HOLDEN AT');
        expect(html).toContain('SUIT NO');
        expect(html).toContain('data-type="legal-parties-group"');
        expect(html).toContain('data-type="legal-placeholder"');
        expect(html).toContain('text-align: center');
        expect(html).toContain('text-align: right');
    });

    it('signature block: right-aligned, underscored line, placeholder pills', () => {
        const html = signatureBlockHtml();
        expect(html).toContain('Yours faithfully,');
        expect(html).toContain('_______________________________');
        expect(html).toContain('data-type="legal-placeholder" data-label="SIGNATORY NAME"');
        expect(html).toContain('text-align: right');
    });

    it('jurat block: SWORN TO → COMMISSIONER FOR OATHS (the keep-together group)', () => {
        const html = juratBlockHtml();
        // The snippet now carries the jurat role (keep-together in the role
        // registry and the DOCX writer read it).
        expect(html).toMatch(/^<p data-role="jurat">SWORN TO at /);
        expect((html.match(/data-role="jurat"/g) || []).length).toBe(4);
        expect(html).toContain('BEFORE ME');
        expect(html).toContain('COMMISSIONER FOR OATHS');
    });

    it('schedule: heading + numbered list of placeholder items', () => {
        const html = scheduleHtml();
        expect(html).toContain('<h3 data-role="heading">SCHEDULE</h3>');
        expect(html).toContain('<ol>');
        expect(html).toContain('SCHEDULE ITEM');
    });
});
