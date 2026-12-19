/**
 * VEGA CHUNK 1 (the §7 scoped plan) — the client half of court-order
 * extraction: decide the route for the attached document, run it through
 * the extraction action, and hand the review screen everything it renders.
 *
 * ROUTING (per the §7 plan, "PDF text layer first"):
 *   .docx/.doc/.txt/.md  → text route — the document's own text layer
 *                          (extractContractText: pdfjs for PDFs, JSZip for
 *                          DOCX, direct read for txt) goes to the action;
 *   .pdf (text layer)    → text route, same as above;
 *   .pdf (no text layer) → file route — the scan rides Convex storage and
 *                          Gemini file-mode vision (the ALDIA supported set);
 *   images (png/jpg/webp/heic/heif) → file route, vision OCR;
 *   anything else        → refused, honestly.
 *
 * Tesseract is deliberately NOT in this path (owner decision: Gemini first,
 * dedicated-endpoint fallback server-side, no local OCR in the critical
 * route). Manual typing/pasting stays available throughout — a failed or
 * refused extraction never blocks the record form.
 *
 * This module WRITES NOTHING and knows nothing about the record family —
 * the reviewed text prefills the standalone form (the sanctioned record
 * path applies it; the sole-writer guard stays truthful).
 */

import type { ExtractionResult } from "../../convex/courtOrderExtraction";

/** Must match the action's file-bytes cap (the honest error comes first). */
export const MAX_EXTRACTION_FILE_BYTES = 8_000_000;
/** The record's own description cap — mirrored for the review counter. */
export const RECORD_TEXT_LIMIT = 20_000;

export type ExtractionRoute = "text" | "file" | "unsupported";

export interface RouteDecision {
  route: ExtractionRoute;
  /** The mime the action receives (allowlisted for the file route). */
  mimeType: string;
  reason?: string;
}

const IMAGE_MIMES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

const TEXT_MIMES: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  txt: "text/plain",
  md: "text/plain",
};

const extensionOf = (name: string): string =>
  String(name || "").toLowerCase().split(".").pop() || "";

/**
 * Decide the route from the file's own metadata (pure — no I/O, no pdfjs):
 * the pdfjs probe for a text layer happens later, in the pipeline, where a
 * failure downgrades the route from text to file with the honest note.
 */
export function decideExtractionRoute(file: { name: string; type?: string }): RouteDecision {
  const ext = extensionOf(file.name);
  const declared = String(file.type || "").toLowerCase();

  if (ext === "pdf" || declared === "application/pdf") return { route: "text", mimeType: "application/pdf" };
  if (TEXT_MIMES[ext]) return { route: "text", mimeType: TEXT_MIMES[ext] };
  if (declared.startsWith("text/")) return { route: "text", mimeType: "text/plain" };
  if (IMAGE_MIMES[ext] || IMAGE_MIMES[declared.split("/")[1]] === declared) {
    return { route: "file", mimeType: IMAGE_MIMES[ext] || declared };
  }
  return {
    route: "unsupported",
    mimeType: declared,
    reason: "AI extraction supports PDF, DOCX, TXT and photo/scan images (PNG, JPEG, WEBP, HEIC). Type or paste the order text instead — the form stays editable throughout.",
  };
}

/** The provenance line the review panel renders (OCR is never a certified copy). */
export function extractionProvenanceLabel(result: ExtractionResult): string {
  const providerLabel = result.provider === "endpoint" ? "the firm's dedicated extraction endpoint" : `Gemini (${result.model})`;
  const modeLabel = result.mode === "file" ? "vision OCR of the scan" : "the document's text layer";
  return `Extracted via ${providerLabel} from ${modeLabel}`;
}

export interface ClientExtractionOutcome {
  result: ExtractionResult;
  /** The route that actually served the extraction (pdf may downgrade). */
  route: "text" | "file";
  /** The text-layer text when the route started as text — the review's
   *  left pane shows it next to the extraction (side-by-side, §7). */
  rawTextLayer: string | null;
  /** Set when a text-layer pdf was re-routed to vision (scan). */
  downgradedToVision: boolean;
}

/**
 * The pipeline: decide → (probe the text layer for PDFs) → upload scans to
 * storage → call the extraction action. Every dependency is injected so the
 * battery can run it without pdfjs or a Convex connection.
 */
export async function runCourtOrderExtractionPipeline(
  file: File,
  deps: {
    extractText?: (f: File) => Promise<{ text: string; kind: string }>;
    uploadFile: (f: File) => Promise<string>;
    callExtract: (args: {
      text?: string;
      storageId?: string;
      fileName: string;
      mimeType: string;
    }) => Promise<ExtractionResult>;
  }
): Promise<ClientExtractionOutcome> {
  const decision = decideExtractionRoute(file);
  if (decision.route === "unsupported") {
    throw new Error(decision.reason);
  }
  if (file.size > MAX_EXTRACTION_FILE_BYTES) {
    throw new Error(
      `"${file.name}" is too large for AI extraction (8 MB limit). Split it into pages — or type / paste the order text manually (the form stays editable throughout).`
    );
  }

  let text: string | null = null;
  let route = decision.route;
  let downgraded = false;
  if (route === "text") {
    try {
      const extracted = await (deps.extractText
        ? deps.extractText(file)
        : import("./contractTextExtractor").then((m) => m.extractContractText(file)));
      text = extracted.text;
    } catch {
      // A scanned PDF (or an unreadable DOCX) has no usable text layer —
      // the honest downgrade: the file itself rides vision OCR instead.
      text = null;
      if (decision.mimeType === "application/pdf") {
        route = "file";
        downgraded = true;
      } else {
        throw new Error(
          "No readable text could be pulled from this document — try the scan/image directly, or type / paste the order text manually."
        );
      }
    }
  }

  if (route === "text" && text) {
    const result = await deps.callExtract({
      text,
      fileName: file.name,
      mimeType: decision.mimeType,
    });
    return { result, route: "text", rawTextLayer: text, downgradedToVision: false };
  }

  const storageId = await deps.uploadFile(file);
  const result = await deps.callExtract({
    storageId,
    fileName: file.name,
    mimeType: decision.mimeType,
  });
  return { result, route: "file", rawTextLayer: null, downgradedToVision: downgraded };
}
