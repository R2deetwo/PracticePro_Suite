/**
 * VEGA CHUNK 2 (the §7 scoped plan, 2026-12-20) — the CAMERA half of the
 * court-order attachment workflow: snap the order's pages one by one on the
 * phone, keep them in a reorderable strip, and compose them into ONE
 * multi-page PDF that rides the SAME extraction pipeline as every other
 * upload (Chunk 1's runCourtOrderExtractionPipeline — text-layer probe →
 * honest downgrade to file route → Gemini file-mode vision OCR). No second
 * AI path, no special-casing: the composed PDF is just another attached
 * document.
 *
 * ── DEGRADATION CONTRACT (§7) ────────────────────────────────────────────
 * getUserMedia denied  → "denied" state with an honest explanation and the
 *                        file-picker fallback (the native camera app still
 *                        works through <input type="file" capture>).
 * No mediaDevices / insecure context / no camera → "unavailable" state,
 *                        same fallback. The capture strip never blocks the
 *                        record form: manual typing/pasting and the normal
 *                        attach flow stay available throughout (§7 item 4).
 *
 * ── DISCIPLINE (carried from Chunk 1) ────────────────────────────────────
 * This module WRITES NOTHING and knows nothing about any table. Every
 * dependency that touches a browser API is injectable, so the node test
 * battery can pin the wiring without a DOM. jsPDF composes the pages
 * client-side; nothing is uploaded until the reviewed record path fires.
 * Tesseract stays out of the path (owner decision).
 */

import { MAX_EXTRACTION_FILE_BYTES } from "./courtOrderExtractionClient";

/** Sane strip cap — a court order rarely exceeds this; more pages should be
 *  merged into fewer, clearer captures (vision OCR reads page by page). */
export const MAX_CAPTURE_PAGES = 12;
/** Capture downscale target — plenty for OCR at a fraction of the bytes. */
export const CAPTURE_MAX_EDGE_PX = 1600;
/** Capture JPEG quality — visually clean, keeps 12 pages well under 8 MB. */
export const CAPTURE_JPEG_QUALITY = 0.8;
/** CSS pixel → PDF point (72pt = 96px). */
const PX_TO_PT = 0.75;

/** One captured page in the strip. */
export interface CapturePage {
  id: string;
  /** JPEG data URL of the (scaled) frame — the strip's thumbnail AND the
   *  review panel's source pane, and what the PDF embeds. */
  dataUrl: string;
  /** Scaled pixel dimensions of the frame (the PDF page is sized to this). */
  width: number;
  height: number;
  /** Approximate byte size of the JPEG (the strip's running budget). */
  bytes: number;
  capturedAt: number;
}

// ─── Pure helpers (node-testable) ───────────────────────────────────────────

/** Scale to fit maxEdge, preserving aspect; never upscale. */
export function computeScaledDimensions(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  const longest = Math.max(w, h);
  if (!w || !h || longest <= maxEdge) return { width: w, height: h };
  const scale = maxEdge / longest;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** Byte size of a base64 data URL (the actual JPEG payload, not the prefix). */
export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return 0;
  const b64 = dataUrl.slice(comma + 1);
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

export function captureStripBytes(pages: Array<Pick<CapturePage, "bytes">>): number {
  return pages.reduce((sum, p) => sum + (Number(p.bytes) || 0), 0);
}

/** The strip's honest budget state — rendered live; compose is refused
 *  BEFORE the pipeline has to refuse it again. */
export function captureBudgetState(pages: Array<Pick<CapturePage, "bytes">>): {
  pageCount: number;
  bytes: number;
  overPageCap: boolean;
  overByteBudget: boolean;
  canCompose: boolean;
  reason: string | null;
} {
  const pageCount = pages.length;
  const bytes = captureStripBytes(pages);
  const overPageCap = pageCount > MAX_CAPTURE_PAGES;
  const overByteBudget = bytes > MAX_EXTRACTION_FILE_BYTES;
  const reason = overPageCap
    ? `The strip holds more than ${MAX_CAPTURE_PAGES} pages — remove the blurry or duplicate pages first.`
    : overByteBudget
      ? `The pages are ${(bytes / 1_000_000).toFixed(1)} MB — over the 8 MB extraction limit. Retake the blurriest pages or remove extras.`
      : null;
  return { pageCount, bytes, overPageCap, overByteBudget, canCompose: pageCount > 0 && !reason, reason };
}

/** Reorder within the strip (the ▲/▼ controls); out-of-range is a no-op. */
export function moveCapturePage<T>(pages: T[], from: number, to: number): T[] {
  if (from < 0 || from >= pages.length || to < 0 || to >= pages.length || from === to) return pages;
  const next = pages.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function removeCapturePage<T>(pages: T[], index: number): T[] {
  if (index < 0 || index >= pages.length) return pages;
  return pages.slice(0, index).concat(pages.slice(index + 1));
}

/** The composed PDF's name — stable, sortable, honest about its origin. */
export function captureFileName(now: Date): string {
  const p = (n: number, w = 2) => String(Math.max(0, n)).padStart(w, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `court-order-capture-${stamp}.pdf`;
}

// ─── Camera support + error classification (the §7 degradation contract) ───

export type CameraSupport = "available" | "unavailable";

/** Feature detection: a live camera needs a secure context AND getUserMedia. */
export function cameraSupportLevel(env: { mediaDevices?: { getUserMedia?: unknown } | null; isSecureContext?: boolean }): CameraSupport {
  if (env.isSecureContext === false) return "unavailable";
  const getUserMedia = env.mediaDevices?.getUserMedia;
  return typeof getUserMedia === "function" ? "available" : "unavailable";
}

export type CameraFailureKind =
  | "denied"        // the user (or the device policy) refused access
  | "no-camera"     // no camera / no matching device
  | "camera-busy"   // the camera is held by another app
  | "camera-error"; // anything else — surfaced honestly

/** Map a getUserMedia DOMException to the honest failure kind. */
export function classifyCameraError(error: { name?: string; message?: string } | null | undefined): CameraFailureKind {
  const name = String(error?.name || "");
  if (name === "NotAllowedError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return "no-camera";
  if (name === "NotReadableError" || name === "TrackStartError") return "camera-busy";
  return "camera-error";
}

/** The honest copy for each failure kind (the UI renders exactly this). */
export function cameraFailureMessage(kind: CameraFailureKind): string {
  switch (kind) {
    case "denied":
      return "Camera access was blocked. Allow the camera for this site in your browser settings to capture pages here — or use the file picker (your phone's camera app still works from there).";
    case "no-camera":
      return "No camera was found on this device. Use the file picker instead — photos from any camera app feed the same extraction.";
    case "camera-busy":
      return "The camera is in use by another app. Close it and try again — or use the file picker.";
    default:
      return "The camera could not be started on this device. Use the file picker instead — the extraction is identical.";
  }
}

// ─── Frame capture (browser; injectable for the node battery) ──────────────

export interface CaptureCanvas {
  width: number;
  height: number;
  getContext(): { drawImage(image: unknown, dx: number, dy: number, dw: number, dh: number): void } | null;
  toDataURL(mime: string, quality?: number): string;
}

/**
 * Grab the current video frame as a scaled JPEG page. Throws honestly when
 * the stream has not produced a frame yet (videoWidth 0).
 */
export async function captureVideoFrame(
  video: { videoWidth: number; videoHeight: number },
  deps?: {
    createCanvas?: (width: number, height: number) => CaptureCanvas;
    maxEdge?: number;
    quality?: number;
    newId?: () => string;
    now?: () => number;
  }
): Promise<CapturePage> {
  const vw = Math.floor(Number(video.videoWidth) || 0);
  const vh = Math.floor(Number(video.videoHeight) || 0);
  if (!vw || !vh) {
    throw new Error("The camera frame is not ready yet — hold steady for a moment and try again.");
  }
  const maxEdge = deps?.maxEdge ?? CAPTURE_MAX_EDGE_PX;
  const quality = deps?.quality ?? CAPTURE_JPEG_QUALITY;
  const { width, height } = computeScaledDimensions(vw, vh, maxEdge);
  const createCanvas =
    deps?.createCanvas ??
    ((w: number, h: number) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      return canvas as unknown as CaptureCanvas;
    });
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext();
  if (!ctx) throw new Error("The capture canvas could not be initialised on this device.");
  ctx.drawImage(video, 0, 0, width, height);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  if (!dataUrl || dataUrl.indexOf(",") < 0) {
    throw new Error("The captured page came back empty — retake it.");
  }
  const newId = deps?.newId ?? (() => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `p-${Date.now()}-${Math.random()}`));
  return {
    id: newId(),
    dataUrl,
    width,
    height,
    bytes: dataUrlBytes(dataUrl),
    capturedAt: (deps?.now ?? (() => Date.now()))(),
  };
}

// ─── Multi-page PDF composition (the bridge into the Chunk 1 pipeline) ─────

export interface PdfFactoryDoc {
  addPage(format: [number, number]): void;
  addImage(dataUrl: string, format: "JPEG", x: number, y: number, w: number, h: number): void;
  output(): ArrayBuffer | Uint8Array;
}

const orientationOf = (format: [number, number]) => (format[0] > format[1] ? "landscape" : "portrait");

/** The real jsPDF factory — dynamic import keeps it out of the first paint. */
async function defaultPdfFactory(format: [number, number]): Promise<PdfFactoryDoc> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format, orientation: orientationOf(format), compress: true });
  return {
    addPage: (f) => doc.addPage(f, orientationOf(f)),
    addImage: (...args) => doc.addImage(...args),
    output: () => doc.output("arraybuffer"),
  };
}

/**
 * Compose the strip into ONE multi-page PDF (page k = capture k, in strip
 * order — the document order the verbatim contract depends on). This File
 * is then attached exactly like any upload and fed to
 * runCourtOrderExtractionPipeline; the extraction is one vision call over
 * the whole document, never per-page calls.
 */
export async function composeCapturePdf(
  pages: Array<Pick<CapturePage, "dataUrl" | "width" | "height">>,
  deps?: { createPdf?: (format: [number, number]) => Promise<PdfFactoryDoc>; fileName?: string }
): Promise<File> {
  if (!pages.length) {
    throw new Error("No captured pages to compose — capture at least one page first.");
  }
  const firstFormat: [number, number] = [pages[0].width * PX_TO_PT, pages[0].height * PX_TO_PT];
  const doc = deps?.createPdf
    ? await deps.createPdf(firstFormat)
    : await defaultPdfFactory(firstFormat);
  pages.forEach((page, i) => {
    const format: [number, number] = [page.width * PX_TO_PT, page.height * PX_TO_PT];
    if (i > 0) doc.addPage(format);
    doc.addImage(page.dataUrl, "JPEG", 0, 0, format[0], format[1]);
  });
  const output = doc.output();
  return new File([output as BlobPart], deps?.fileName ?? captureFileName(new Date()), { type: "application/pdf" });
}
