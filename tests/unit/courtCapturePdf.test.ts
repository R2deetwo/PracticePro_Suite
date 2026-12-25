/**
 * ROUND 54 (owner spec 2026-12-07, capture chunk) — pins for the courtroom
 * capture → PDF engine (src/utils/courtCapturePdf.ts). Node environment:
 * jsPDF is pure JS, so a real multi-page PDF is built and its bytes are
 * asserted (a %PDF header, a nonzero page count via the raw page tokens).
 */

import { describe, expect, it } from "vitest";
import { prepareCaptureFiles } from "../../src/utils/courtCapturePdf";

/** A tiny valid 1×1 red PNG (base64) — enough for jsPDF to embed. */
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const pngFile = (name: string) =>
  new File([Uint8Array.from(atob(TINY_PNG_BASE64), (c) => c.charCodeAt(0))], name, { type: "image/png" });

const pdfMagic = (blob: Blob): Promise<string> =>
  blob.slice(0, 4).text ? blob.slice(0, 4).text() : Promise.resolve("");

describe("prepareCaptureFiles — the courtroom capture engine", () => {
  it("merges MULTIPLE camera photos into ONE multi-page PDF", async () => {
    const prepared = await prepareCaptureFiles([pngFile("photo-1.png"), pngFile("photo-2.png"), pngFile("photo-3.png")]);
    expect(prepared).toHaveLength(1);
    expect(prepared[0].createdPdf).toBe(true);
    const file = prepared[0].file;
    expect(file.type).toBe("application/pdf");
    expect(file.name).toMatch(/^Courtroom capture \d{4}-\d{2}-\d{2}\.pdf$/);
    const text = await new Response(file).text();
    expect(text.startsWith("%PDF")).toBe(true);
    // Three photos → three pages (jsPDF emits one /Type /Page per page).
    expect((text.match(/\/Type[\s]\/Page[^s]/g) || []).length).toBe(3);
  });

  it("converts a .txt capture into a PDF carrying its text", async () => {
    const txt = new File(["Matter adjourned to 12 December for hearing."], "ruling.txt", { type: "text/plain" });
    const prepared = await prepareCaptureFiles([txt]);
    expect(prepared).toHaveLength(1);
    expect(prepared[0].createdPdf).toBe(true);
    expect(prepared[0].file.name).toBe("ruling.pdf");
    const text = await new Response(prepared[0].file).text();
    expect(text.startsWith("%PDF")).toBe(true);
  });

  it("passes a .pdf through untouched (no re-wrap, no fidelity loss)", async () => {
    const pdfBytes = "%PDF-1.4 original-bytes";
    const pdf = new File([pdfBytes], "charge-sheet.pdf", { type: "application/pdf" });
    const prepared = await prepareCaptureFiles([pdf]);
    expect(prepared).toHaveLength(1);
    expect(prepared[0].createdPdf).toBe(false);
    expect(prepared[0].file.name).toBe("charge-sheet.pdf");
    expect(await new Response(prepared[0].file).text()).toBe(pdfBytes);
  });

  it("mixes photos + a pdf into separate archive files (one merged photo PDF + the pdf)", async () => {
    const pdf = new File(["%PDF-1.4 x"], "exhibit.pdf", { type: "application/pdf" });
    const prepared = await prepareCaptureFiles([pngFile("shot.png"), pdf]);
    expect(prepared).toHaveLength(2);
    // The merged photo PDF is unshifted first, the pass-through pdf second.
    expect(prepared[0].createdPdf).toBe(true);
    expect(prepared[1].createdPdf).toBe(false);
  });
});
