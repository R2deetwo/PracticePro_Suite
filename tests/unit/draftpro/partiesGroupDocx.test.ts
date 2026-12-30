// @vitest-environment jsdom
/**
 * DOCX brace-group fallback (owner brief 2026-12-29 §2.5): Word has no
 * reliable stretched right-brace shape, so the export keeps every party row
 * and the group designation; the brace itself is a print/PDF visual only.
 */
import { describe, it, expect } from 'vitest';
import { convertHtmlToOoxml } from '../../../src/utils/docxExport';

describe('DOCX parties group — fallback keeps rows + designation', () => {
    it('exports every member and the group label', () => {
        const html = `
          <div data-type="legal-parties-group" data-label="1ST – 5TH DEFENDANTS" data-count="5" data-presentation="brace">
            <div data-type="party-row" data-designation="1ST DEFENDANT"><div>Alpha Ltd</div><div>1 Example Street</div></div>
            <div data-type="party-row" data-designation="2ND DEFENDANT"><div>Beta Ltd</div><div>2 Example Street</div></div>
            <div data-type="party-row" data-designation="3RD DEFENDANT"><div>Gamma Ltd</div><div>3 Example Street</div></div>
            <div data-type="party-row" data-designation="4TH DEFENDANT"><div>Delta Ltd</div><div>4 Example Street</div></div>
            <div data-type="party-row" data-designation="5TH DEFENDANT"><div>Epsilon Ltd</div><div>5 Example Street</div></div>
          </div>`;
        const state = convertHtmlToOoxml(html);
        const xml = state.paragraphs.join('');
        expect(xml).toContain('Alpha Ltd');
        expect(xml).toContain('Epsilon Ltd');
        expect(xml).toContain('1ST – 5TH DEFENDANTS');
        // The fallback has no drawing/shape; the brace is print/PDF-only.
        expect(xml).not.toContain('<w:drawing');
    });

    it('exports the golden <li> names column and the group label', () => {
        const html = `
          <div class="group" data-type="legal-parties-group" data-label="1ST – 3RD DEFENDANTS/RESPONDENTS" data-count="3" data-presentation="brace">
            <ol class="names"><li><span class="n">1.</span><span>Meridian Agro Processing Ltd.</span></li><li><span class="n">2.</span><span>Sunrise Logistics Ltd.</span></li><li><span class="n">3.</span><span>Kola Adewale</span></li></ol>
            <div class="brace"></div><div class="glabel">1ST – 3RD DEFENDANTS/RESPONDENTS</div>
          </div>`;
        const state = convertHtmlToOoxml(html);
        const xml = state.paragraphs.join('');
        expect(xml).toContain('Meridian Agro Processing Ltd.');
        expect(xml).toContain('Kola Adewale');
        expect(xml).toContain('1ST – 3RD DEFENDANTS/RESPONDENTS');
        expect(xml).not.toContain('<w:drawing');
    });
});
