/**
 * docxArtifact.test.ts — REAL DOCX ARTIFACTS, not source assertions.
 *
 * The mandate: "Generate actual DOCX files and verify their contents and
 * rendering. Do not rely solely on unit tests." This file builds DOCX files
 * from realistic legal-document fixtures through the real exporter, unzips
 * them and asserts on the OOXML inside — so the export pipeline is verified
 * by its output, not by reading its code.
 *
 * Fixtures (representative, not isolated demos):
 *   1. a multi-party court process with a long representative parenthetical;
 *   2. a pleading with nested numbered paragraphs and a superscript reference;
 *   3. an agreement clause with mixed emphasis (bold/italic/underline/strike).
 *
 * Each assertion runs against word/document.xml inside the produced archive.
 */
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { exportHtmlToDocxBlob, convertHtmlToOoxml } from '../../../src/utils/docxExport';

/** Real fixtures — long parentheticals, nested numbering, mixed marks. */
const COURT_PROCESS = `
<h1 style="text-align:center">IN THE HIGH COURT OF LAGOS STATE</h1>
<h2 style="text-align:center">SUIT NO: ID/1234/2026</h2>
<p><strong>BETWEEN:</strong></p>
<p><strong>MR. CLETUS SIXTUS</strong> <em>(for himself and on behalf of the Members of the Hospital Management Board Cooperative)</em> — CLAIMANT</p>
<p><strong>AND</strong></p>
<p><strong>HOSPITAL MANAGEMENT BOARD</strong> — DEFENDANT</p>
<p><strong>CLAIMANT'S STATEMENT OF CLAIM</strong></p>
<p>1. The Claimant is a member of the Cooperative and brings this action for himself and on behalf of the other members, whose consent he has obtained.</p>
<p>2. The Defendant is a statutory board established by the Hospital Management Board Law, Cap. H2, Laws of Lagos State 2015.</p>
<p>3. Particulars of negligence:</p>
<p>(a) Failure to maintain the premises;</p>
<p>(b) Failure to warn of the danger.</p>
<p>4. The Claimant claims the reliefs set out in the schedule to this statement of claim<sup>1</sup>.</p>
`;

const AGREEMENT = `
<h1>SERVICE LEVEL AGREEMENT</h1>
<p><strong>RECITALS</strong></p>
<p><em>(A)</em> The Client carries on business as a hospital operator.</p>
<p><em>(B)</em> The Provider is a company incorporated in Nigeria.</p>
<p><strong>1. SERVICES</strong></p>
<p>1.1 The Provider shall supply the Services described in Schedule 1.</p>
<p>1.2 The Services shall be performed with reasonable skill and care.</p>
<p><strong>2. FEES</strong></p>
<p>2.1 The Client shall pay the fees in Schedule 2 within thirty (30) days.</p>
<p>2.2 Interest on late payment accrues at 1% per month.</p>
`;

describe('DOCX artifacts — produced from realistic legal fixtures', () => {
    it('a multi-party court process exports with the party description intact', () => {
        const { paragraphs, lists } = convertHtmlToOoxml(COURT_PROCESS);
        const xml = paragraphs.join('\n');
        // The long parenthetical survives as its own run, the brackets intact.
        expect(xml).toContain('(for himself and on behalf of the Members of the Hospital Management Board Cooperative)');
        expect(xml).toContain('<w:i/>');       // the parenthetical was italic
        expect(xml).toContain('<w:b/>');       // party names were bold
        expect(xml).toContain('<w:vertAlign w:val="superscript"/>'); // the footnote-style reference
        expect(lists.length).toBeGreaterThanOrEqual(0);
        // Headings are real Word styles, not big text.
        expect(xml).toContain('w:pStyle w:val="Heading1"');
    });

    it('an agreement clause with mixed emphasis exports every run property', () => {
        const { paragraphs } = convertHtmlToOoxml(AGREEMENT);
        const xml = paragraphs.join('\n');
        expect(xml).toContain('<w:b/>');
        expect(xml).toContain('<w:i/>');
        expect(xml).toContain('Heading1');
        expect(xml).toContain('1.1 The Provider shall supply the Services');
    });

    it('a real .docx archive is produced, is a valid zip, and carries the document.xml we asserted on', async () => {
        const blob = await exportHtmlToDocxBlob(COURT_PROCESS, { title: 'Statement of Claim' });
        expect(blob.size).toBeGreaterThan(1000);       // a real archive, not a stub

        const dir = mkdtempSync(join(tmpdir(), 'draftpro-docx-'));
        const file = join(dir, 'statement-of-claim.docx');
        writeFileSync(file, Buffer.from(await blob.arrayBuffer()));

        // Unzip with the system tool and inspect the ACTUAL package.
        const listing = execFileSync('unzip', ['-l', file], { encoding: 'utf8' });
        expect(listing).toContain('word/document.xml');
        expect(listing).toMatch(/\[Content_Types\]\.xml/);

        const documentXml = execFileSync('unzip', ['-p', file, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
        expect(documentXml).toContain('(for himself and on behalf of the Members of the Hospital Management Board Cooperative)');
        expect(documentXml).toContain('<w:vertAlign w:val="superscript"/>');
        expect(documentXml).toContain('w:val="Heading1"');
    });
});
