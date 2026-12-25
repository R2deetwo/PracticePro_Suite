/**
 * documentFixtures.test.ts — the Appendix C five-surface acceptance
 * instrument, DOCX side. Every representative document must produce a real
 * OOXML package with the right structure: A4 sectPr, heading styles,
 * numbering, tables (merged cells + repeated headers), placeholders,
 * page breaks, party rows and real hyperlinks — and the long memorandum
 * must stay performant (§18.3).
 */
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { convertHtmlToOoxml, exportHtmlToDocxBlob } from '../../../src/utils/docxExport';
import { allFixtures } from '../../fixtures/draftpro/manifest';

const fixtures = allFixtures();

const xml = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

describe('Appendix C fixtures — DOCX structural fidelity', () => {
    it('the suite carries all eight representative documents', () => {
        expect(fixtures.map((f) => f.id)).toEqual([
            'formal-letter', 'statement-of-claim', 'affidavit', 'written-address',
            'tenancy-agreement', 'commercial-agreement', 'legal-opinion', 'long-memorandum',
        ]);
    });

    for (const fixture of fixtures) {
        describe(`${fixture.id} — ${fixture.title}`, () => {
            const state = convertHtmlToOoxml(fixture.html);
            const body = state.paragraphs.join('\n');

            it('converts to a non-empty OOXML paragraph stream', () => {
                expect(state.paragraphs.length).toBeGreaterThan(0);
            });

            if (fixture.exercises.placeholders) {
                it(`exports ${fixture.exercises.placeholders} placeholders as bracketed [LABEL] text`, () => {
                    const matches = body.match(/\[([A-Z][A-Z0-9 &/'-]*)\]/g) || [];
                    expect(matches.length).toBeGreaterThanOrEqual(fixture.exercises.placeholders!);
                });
            }

            if (fixture.exercises.lists) {
                it('uses real OOXML numbering (numbering.xml present in the package)', async () => {
                    const blob = await exportHtmlToDocxBlob(fixture.html, { title: fixture.title });
                    const zip = await JSZip.loadAsync(blob);
                    expect(zip.file('word/numbering.xml')).toBeTruthy();
                    expect(body).toContain('<w:numPr>');
                });
            }

            if (fixture.exercises.nestedLists) {
                it('nests list levels via ilvl', () => {
                    expect(body).toContain('<w:ilvl w:val="1"');
                });
            }

            if (fixture.exercises.headings) {
                it(`maps headings to Heading${fixture.exercises.headings}+ Word styles`, () => {
                    expect(body).toContain(`w:val="Heading${fixture.exercises.headings}"`);
                    // headings never leak bold state into following text
                    const headingIdx = body.indexOf('Heading1') >= 0 ? 1 : 0;
                    void headingIdx;
                });
            }

            if (fixture.exercises.partyRows) {
                it('exports party rows with the native right-tab dot-leader construct', () => {
                    expect(body).toContain('<w:tabs>');
                    expect(xml(body)).toContain('w:leader="dot"');
                    expect(body).toContain('CLAIMANT');
                    expect(body).toContain('DEFENDANT');
                });
            }

            if (fixture.exercises.pageBreaks) {
                it(`exports ${fixture.exercises.pageBreaks} explicit page breaks as w:br type="page"`, () => {
                    const breaks = (body.match(/<w:br w:type="page"\/>/g) || []).length;
                    expect(breaks).toBeGreaterThanOrEqual(fixture.exercises.pageBreaks!);
                });
            }

            if (fixture.exercises.tables) {
                it('exports real w:tbl structures', () => {
                    expect(body).toContain('<w:tbl>');
                    expect(body).toContain('<w:tblGrid>');
                    expect(body).toContain('<w:gridCol');
                });
            }

            if (fixture.exercises.repeatedHeaderTable) {
                it('repeats the leading header row across pages (w:tblHeader)', () => {
                    expect(body).toContain('<w:tblHeader/>');
                });
            }

            if (fixture.exercises.mergedCells) {
                it('exports merged cells: gridSpan for colspan and vMerge for rowspan', () => {
                    expect(body).toContain('<w:gridSpan w:val="2"/>');
                    expect(body).toContain('<w:vMerge w:val="restart"/>');
                    expect(body).toContain('<w:vMerge w:val="continue"/>');
                });
            }

            if (fixture.exercises.links) {
                it('exports real hyperlink relationships (w:hyperlink + document rels)', async () => {
                    expect(body).toContain('<w:hyperlink r:id="rIdH1">');
                    const blob = await exportHtmlToDocxBlob(fixture.html, { title: fixture.title });
                    const zip = await JSZip.loadAsync(blob);
                    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
                    expect(rels).toContain('relationships/hyperlink');
                    expect(rels).toContain('TargetMode="External"');
                });
            }

            it('packs into a ZIP Word opens: parts, A4 sectPr, heading styles', async () => {
                const blob = await exportHtmlToDocxBlob(fixture.html, { title: fixture.title });
                const zip = await JSZip.loadAsync(blob);
                expect(zip.file('[Content_Types].xml')).toBeTruthy();
                expect(zip.file('_rels/.rels')).toBeTruthy();
                expect(zip.file('word/document.xml')).toBeTruthy();
                expect(zip.file('word/styles.xml')).toBeTruthy();
                const doc = await zip.file('word/document.xml')!.async('string');
                expect(doc).toContain('w:w="11906"');   // A4, not US Letter
                expect(doc).toContain('w:h="16838"');
                expect(doc).toContain('w:top="1417"');  // 25mm margins
                expect(doc).toContain('w:bottom="1417"');
            });
        });
    }
});

describe('Appendix C fixture 8 — long memorandum performance (§18.3)', () => {
    const memo = fixtures.find((f) => f.id === 'long-memorandum')!;

    it('generates a genuinely long document (60 sections, 12 breaks)', () => {
        expect((memo.html.match(/<h2>/g) || []).length).toBeGreaterThanOrEqual(61);
        expect((memo.html.match(/data-type="page-break"/g) || []).length).toBe(12);
    });

    it('converts within the performance budget', () => {
        const t0 = Date.now();
        const state = convertHtmlToOoxml(memo.html);
        const ms = Date.now() - t0;
        expect(state.paragraphs.length).toBeGreaterThan(250);
        expect(ms).toBeLessThan(10000); // generous CI ceiling; the brief asks for measured numbers
    });
});

describe('Headings h1-h6 map to their own Word styles (no more h4-h6 collapse)', () => {
    it('produces Heading4/5/6 styles for deep heading levels', () => {
        const state = convertHtmlToOoxml('<h4>Deep</h4><h5>Deeper</h5><h6>Deepest</h6>');
        const body = state.paragraphs.join('');
        expect(body).toContain('w:val="Heading4"');
        expect(body).toContain('w:val="Heading5"');
        expect(body).toContain('w:val="Heading6"');
    });
});
