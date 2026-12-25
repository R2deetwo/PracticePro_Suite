/**
 * ROUND 54 (owner spec 2026-12-07, Court Mode capture chunk) — capture →
 * ONE archive-ready PDF, client-side, fully offline.
 *
 * The courtroom capture bar (CourtCaptureBar) turns what the lawyer points
 * at into a single filed PDF for the matter's Documents:
 *   • camera photos (multi-page) → one multi-page A4 PDF, one photo per page;
 *   • .txt / .docx (mammoth extracts the text) → a clean text PDF;
 *   • .pdf → passed through untouched (re-wrapping a PDF would only bloat
 *     it and risk fidelity loss).
 *
 * Photos are downscaled/compressed (≤1600px long edge, JPEG q≈0.72) BEFORE
 * assembly so a multi-page capture PDF stays small enough to archive (and
 * to queue offline through IndexedDB) without losing courtroom legibility.
 *
 * Pure async module: no React, no Convex — unit-testable in
 * tests/unit/courtCapturePdf.test.ts (node environment; jsPDF is pure JS).
 */
import { ensureBrowserSafeImage, isHeicFile } from "./heicConvert";

const IMAGE_MAX_EDGE = 1600;
const IMAGE_JPEG_QUALITY = 0.72;

const isImageType = (type: string) => /^image\/(?:jpeg|png|jpg)$/i.test(type);

/** A data URL without FileReader (Node tests have none; browsers gain a
 *  dependency-free path) — arrayBuffer → base64 works everywhere.
 *  Exported for the capture bar's background-ALDIA read. */
export async function fileToDataUrl(file: Blob, mime: string): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const base64 = typeof btoa === "function" ? btoa(binary) : Buffer.from(bytes).toString("base64");
  return `data:${mime};base64,${base64}`;
}

/** Downscale + compress a photo File to a JPEG data URL. */
async function compressImage(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  const originalUrl = await fileToDataUrl(file, file.type || "image/jpeg");
  // Node/test path: no DOM canvas — the raw image is passed through to the
  // PDF engine (jsPDF embeds the bytes directly); browsers compress below.
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") {
    return { dataUrl: originalUrl, width: 0, height: 0 };
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { dataUrl: originalUrl, width: bitmap.width, height: bitmap.height };
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    return { dataUrl: canvas.toDataURL("image/jpeg", IMAGE_JPEG_QUALITY), width, height };
  } catch {
    return { dataUrl: originalUrl, width: 0, height: 0 };
  }
}

/** Ensure jsPDF is loaded exactly once (the reportGenerator precedent). */
let pdfLib: Promise<typeof import("jspdf")> | null = null;
async function ensureJsPdf(): Promise<typeof import("jspdf")> {
  if (!pdfLib) pdfLib = import("jspdf");
  return pdfLib;
}

/** Extract readable text from a .docx via mammoth (the DocumentDetailView
 *  precedent); other text types read as UTF-8. */
async function extractText(file: File): Promise<string> {
  if (/\.docx$/i.test(file.name) || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const mammoth = await import("mammoth");
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.convertToHtml({ arrayBuffer });
    // HTML → text: strip tags, keep block separation for paragraph breaks.
    const text = result.value
      .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return text;
  }
  return (await file.text()).trim();
}

const A4 = { widthMm: 210, heightMm: 297, marginMm: 14 };

/** Lay image files out as one multi-page A4 PDF (one photo per page). */
async function imagesToPdfBlob(files: File[]): Promise<Blob> {
  const { jsPDF } = await ensureJsPdf();
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
  const usableW = A4.widthMm - A4.marginMm * 2;
  const usableH = A4.heightMm - A4.marginMm * 2;
  for (let i = 0; i < files.length; i++) {
    const { dataUrl, width, height } = await compressImage(files[i]);
    if (i > 0) doc.addPage();
    if (!dataUrl) continue;
    if (width > 0 && height > 0) {
      // Fit inside the usable box, centred.
      const scale = Math.min(usableW / width, usableH / height);
      const w = width * scale;
      const h = height * scale;
      const x = (A4.widthMm - w) / 2;
      const y = (A4.heightMm - h) / 2;
      doc.addImage(dataUrl, "JPEG", x, y, w, h, undefined, "FAST");
    } else {
      // Unknown dimensions (node/test path): full usable box.
      doc.addImage(dataUrl, "JPEG", A4.marginMm, A4.marginMm, usableW, usableH, undefined, "FAST");
    }
  }
  return doc.output("blob");
}

/** Text content → a clean multi-page A4 PDF. */
async function textToPdfBlob(text: string, heading: string): Promise<Blob> {
  const { jsPDF } = await ensureJsPdf();
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
  const usableW = A4.widthMm - A4.marginMm * 2;
  if (heading) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.text(heading, A4.marginMm, A4.marginMm + 4, { maxWidth: usableW });
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  const bodyStartY = A4.marginMm + (heading ? 14 : 4);
  const lines = doc.splitTextToSize(text || "(empty file)", usableW) as string[];
  const pageBottom = A4.heightMm - A4.marginMm;
  let y = bodyStartY;
  for (const line of lines) {
    if (y > pageBottom) {
      doc.addPage();
      y = A4.marginMm + 4;
    }
    doc.text(line, A4.marginMm, y);
    y += 5.4;
  }
  return doc.output("blob");
}

export interface PreparedCapture {
  /** The archive-ready file (always a PDF for images/text; a .pdf passes
   *  through untouched; .docx/.txt become PDFs too). */
  file: File;
  /** True when the capture was converted into a PDF (drives the toast). */
  createdPdf: boolean;
}

/**
 * Turn a capture selection into the ONE archive file. Images (any order,
 * multi-page) merge into a single PDF; text/docx convert; PDFs pass through.
 */
export async function prepareCaptureFiles(files: File[]): Promise<PreparedCapture[]> {
  const out: PreparedCapture[] = [];
  const images: File[] = [];
  for (const file of files) {
    // ROUND 55 (owner spec Chunk 5.1): iPhone court captures arrive as
    // HEIC — they were SILENTLY DROPPED here (no branch matched) and the
    // camera accept="image/*" still invites them. Convert to JPEG first;
    // a decode failure passes the original through rather than losing it.
    let work = file;
    if (isHeicFile(file)) {
      const { file: converted } = await ensureBrowserSafeImage(file);
      work = converted;
    }
    if (isImageType(work.type) || /\.(jpe?g|png)$/i.test(work.name)) {
      images.push(work);
    } else if (/\.pdf$/i.test(work.name) || work.type === "application/pdf") {
      out.push({ file: work, createdPdf: false });
    } else if (/\.(txt|docx)$/i.test(work.name) || work.type.startsWith("text/") || work.type.includes("wordprocessingml")) {
      const text = await extractText(work);
      const blob = await textToPdfBlob(text, work.name.replace(/\.[^.]+$/, ""));
      const pdfFile = new File([blob], `${work.name.replace(/\.[^.]+$/, "")}.pdf`, { type: "application/pdf" });
      out.push({ file: pdfFile, createdPdf: true });
    }
  }
  if (images.length > 0) {
    const stamp = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const name = `Courtroom capture ${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}.pdf`;
    const blob = await imagesToPdfBlob(images);
    out.unshift({ file: new File([blob], name, { type: "application/pdf" }), createdPdf: true });
  }
  return out;
}
