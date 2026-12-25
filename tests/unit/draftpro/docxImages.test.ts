/**
 * docxImages.test.ts — Phase 4 output fidelity: images are embedded as real
 * Word media parts (not dropped, not a bracketed note) with dimensions from
 * the image header, sized inside the A4 text width.
 */
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { convertHtmlToOoxml, exportHtmlToDocxBlob } from '../../../src/utils/docxExport';
import { decodeDataUrl, probeDimensions, sizeEmu, imageKindFromBytes, TEXT_WIDTH_EMU, PX_TO_EMU } from '../../../src/utils/docxImages';

/** 1×1 transparent PNG (67 bytes) as a data URL. */
const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Minimal GIF header: 4×2 px, 1×1 transparent gif data. */
const GIF_4X2 = 'data:image/gif;base64,R0lGODdhBAACAHBAAP///ywAAAAABAACAAACAUwAOw==';

describe('DOCX images — helpers', () => {
    it('decodes data URLs and probes PNG dimensions', () => {
        const decoded = decodeDataUrl(PNG_1X1);
        expect(decoded?.mime).toBe('image/png');
        expect(decoded?.bytes.length).toBeGreaterThan(50);
        expect(imageKindFromBytes(decoded!.bytes)).toBe('png');
        expect(probeDimensions(decoded!.bytes, 'png')).toEqual({ width: 1, height: 1 });
    });
    it('probes GIF dimensions and rejects non-images', () => {
        const decoded = decodeDataUrl(GIF_4X2)!;
        expect(imageKindFromBytes(decoded.bytes)).toBe('gif');
        expect(probeDimensions(decoded.bytes, 'gif')).toEqual({ width: 4, height: 2 });
        expect(decodeDataUrl('https://example.com/a.png')).toBeNull();
        expect(imageKindFromBytes(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    });
    it('fits images inside the A4 text width', () => {
        const maxPx = TEXT_WIDTH_EMU / PX_TO_EMU;
        const wide = sizeEmu({ width: 5000, height: 3000 }, null);
        expect(wide.cx).toBe(Math.round(maxPx * PX_TO_EMU));
        expect(wide.cy).toBeLessThan(wide.cx);
        const explicit = sizeEmu({ width: 200 }, { width: 400, height: 100 });
        expect(explicit.cx).toBe(200 * PX_TO_EMU);
        expect(explicit.cy).toBe(50 * PX_TO_EMU); // aspect preserved
        const natural = sizeEmu({}, { width: 400, height: 300 });
        expect(natural).toEqual({ cx: 400 * PX_TO_EMU, cy: 300 * PX_TO_EMU });
        // 800px at 96dpi is wider than the 6.3in text column → clamped, aspect kept
        const big = sizeEmu({}, { width: 800, height: 600 });
        expect(big.cx).toBe(Math.round((TEXT_WIDTH_EMU / PX_TO_EMU) * PX_TO_EMU));
        expect(big.cy).toBe(Math.round(big.cx * 0.75));
    });
});

describe('DOCX images — package', () => {
    it('embeds a data-URL image as a media part with a relationship, content type and drawing', async () => {
        const html = `<p>Plan of the property:</p><p><img src="${PNG_1X1}" width="300" alt="plan"></p><p>End.</p>`;
        const state = convertHtmlToOoxml(html);
        expect(state.images).toHaveLength(1);
        expect(state.images[0].id).toBe('img1');
        expect(state.images[0].width).toBe(300);
        // before packaging the drawing is a token
        expect(state.paragraphs.join('')).toContain('[[DPIMG:img1]]');

        const blob = await exportHtmlToDocxBlob(html, { title: 'Plan' });
        const zip = await JSZip.loadAsync(blob);
        const media = zip.file('word/media/image1.png');
        expect(media).toBeTruthy();
        expect((await media!.async('uint8array')).length).toBeGreaterThan(50);

        const doc = await zip.file('word/document.xml')!.async('string');
        expect(doc).not.toContain('[[DPIMG:');
        expect(doc).toContain('<w:drawing>');
        expect(doc).toContain('r:embed="rIdImg1"');
        expect(doc).toContain('xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"');
        // explicit width 300px → 2,857,500 EMU; 1×1 source keeps a square
        expect(doc).toContain(`cx="${300 * PX_TO_EMU}"`);

        const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
        expect(rels).toContain('Id="rIdImg1"');
        expect(rels).toContain('relationships/image" Target="media/image1.png"');
        const types = await zip.file('[Content_Types].xml')!.async('string');
        expect(types).toContain('<Default Extension="png" ContentType="image/png"/>');
    });

    it('keeps an honest [image] note when the source cannot be resolved', async () => {
        const html = '<p><img src="https://invalid.invalid/plan.png"></p>';
        const blob = await exportHtmlToDocxBlob(html);
        const doc = await (await JSZip.loadAsync(blob)).file('word/document.xml')!.async('string');
        expect(doc).toContain('[image]');
        expect(doc).not.toContain('<w:drawing>');
    });

    it('does not add media rels or content types to documents without images', async () => {
        const blob = await exportHtmlToDocxBlob('<p>Plain.</p>');
        const zip = await JSZip.loadAsync(blob);
        expect(zip.file('word/media/image1.png')).toBeFalsy();
        const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
        expect(rels).not.toContain('relationships/image');
        const types = await zip.file('[Content_Types].xml')!.async('string');
        expect(types).not.toContain('ContentType="image/png"');
    });
});
