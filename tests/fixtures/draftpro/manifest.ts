/**
 * tests/fixtures/draftpro/manifest.ts — the Appendix C representative test
 * document set, as the master brief requires: "this suite exists before the
 * builder starts changing anything, and every phase is judged against it."
 *
 * Fixtures 1-7 are stored PracticePro documents (the same HTML the editor and
 * the structured pipeline produce). Fixture 8 (50+ pages) is GENERATED at
 * test time — 60 numbered sections of memorandum boilerplate — because a
 * stored 50-page file would be unmaintainable.
 */

import formalLetter from './01-formal-letter.html?raw';
import statementOfClaim from './02-statement-of-claim.html?raw';
import affidavit from './03-affidavit.html?raw';
import writtenAddress from './04-written-address.html?raw';
import tenancyAgreement from './05-tenancy-agreement.html?raw';
import commercialAgreement from './06-commercial-agreement.html?raw';
import legalOpinion from './07-legal-opinion.html?raw';

export interface Fixture {
    id: string;
    title: string;
    html: string;
    /** What this fixture exercises (the five-surface comparison matrix). */
    exercises: {
        headings?: 1 | 2 | 3 | 4 | 5 | 6;
        lists?: boolean;
        nestedLists?: boolean;
        tables?: boolean;
        mergedCells?: boolean;
        repeatedHeaderTable?: boolean;
        pageBreaks?: number;
        placeholders?: number;
        partyRows?: number;
        links?: number;
        signatureBlocks?: number;
        jurat?: boolean;
    };
}

export const FIXTURES: Fixture[] = [
    {
        id: 'formal-letter',
        title: 'Formal legal letter',
        html: formalLetter,
        exercises: { placeholders: 2, signatureBlocks: 1 },
    },
    {
        id: 'statement-of-claim',
        title: 'Statement of claim',
        html: statementOfClaim,
        exercises: { lists: true, partyRows: 2, placeholders: 1, signatureBlocks: 1 },
    },
    {
        id: 'affidavit',
        title: 'Affidavit',
        html: affidavit,
        exercises: { lists: true, partyRows: 2, placeholders: 2, jurat: true },
    },
    {
        id: 'written-address',
        title: 'Written address',
        html: writtenAddress,
        exercises: { headings: 2, lists: true, placeholders: 2, signatureBlocks: 1 },
    },
    {
        id: 'tenancy-agreement',
        title: 'Tenancy agreement',
        html: tenancyAgreement,
        exercises: { headings: 3, lists: true, nestedLists: true, pageBreaks: 1, signatureBlocks: 1 },
    },
    {
        id: 'commercial-agreement',
        title: 'Commercial agreement',
        html: commercialAgreement,
        exercises: {
            headings: 3, lists: true, nestedLists: true, tables: true, mergedCells: true,
            repeatedHeaderTable: true, placeholders: 3, signatureBlocks: 1, links: 1,
        },
    },
    {
        id: 'legal-opinion',
        title: 'Legal opinion',
        html: legalOpinion,
        exercises: { headings: 1, lists: true, links: 1 },
    },
    {
        id: 'long-memorandum',
        title: 'Long memorandum (50+ pages)',
        html: '', // generated — see buildLongMemorandum()
        exercises: { headings: 2, lists: true, pageBreaks: 12 },
    },
];

/** Deterministic 60-section memorandum ≈ 55+ printed pages: exercises section
 *  breaks, repeated page numbering, headings and long-paragraph performance. */
export function buildLongMemorandum(): string {
    const parts: string[] = [];
    parts.push('<h1>INTERNAL MEMORANDUM — LITIGATION READINESS REVIEW</h1>');
    parts.push('<p><strong>To:</strong> The Managing Partner<br/><strong>From:</strong> Litigation Department<br/><strong>Date:</strong> 17 December 2026</p>');
    for (let section = 1; section <= 60; section++) {
        parts.push(`<h2>${section}.0 SECTION ${section} — REVIEW OF RECORDS AND PROCEDURE</h2>`);
        for (let para = 1; para <= 4; para++) {
            parts.push(
                `<p>${section}.${para} The department has continued its review of the file in the light of the directions given at the last case-management conference. The record before us now includes the pleadings as amended, the witness statements on oath with their accompanying exhibits, the schedules of documents, and the pre-trial information sheet as filed by the registry. We have examined each item against the checklist maintained by the department, and we set out below our observations on the state of the file as at today's date, together with our recommendations for the steps which ought to be taken before the next adjourned date.</p>`,
            );
        }
        if (section % 5 === 0) {
            parts.push('<div class="page-break" data-type="page-break"></div>');
        }
    }
    parts.push('<h2>CONCLUSION</h2>');
    parts.push('<ol><li><p>Prosecute the outstanding applications before the next adjourned date.</p></li><li><p>Confirm the availability of counsel and witnesses for the trial window.</p></li><li><p>Re-verify the pre-trial information sheet against the registry copy.</p></li></ol>');
    parts.push("<p>We are satisfied that the file is in a state of readiness for trial subject to the outstanding items noted above, and we recommend that the firm's client be advised accordingly in writing before the end of the month.</p>");
    return parts.join('\n');
}

/** The full suite with the long memorandum generated. */
export function allFixtures(): Fixture[] {
    return FIXTURES.map((f) =>
        f.id === 'long-memorandum' ? { ...f, html: buildLongMemorandum() } : f,
    );
}
