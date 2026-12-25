/**
 * 2026-12-12 — the four-chunk Applications & Orders brief: the shared
 * process-filing family for the ApplicationsCard and the CourtOrdersCard.
 *
 * WHAT IT OWNS (one implementation, two consumers):
 *   • archiveProcessDocument — the document a counsel attaches to a recorded
 *     application/order is uploaded and filed to the MATTER's Documents
 *     (tag 'process-filing', isCourtProcess, litigationStatus 'filed') the
 *     moment it exists, linked back to its Applications & Orders record via
 *     the document's own metadata (linkedKind + linkedRecordId — the convex
 *     _id the record mutation returned);
 *   • the background ALDIA pass — analyzeFiledProcess (the filed-process
 *     posture): the analysis runs fire-and-forget after the archive, its
 *     classification (application / order / ruling / judgment), key dates
 *     and RESPONSE-TIMING assessment land on the document row
 *     (analysisState 'complete' + aldiaReport); a failure sets
 *     analysisState 'failed' so the document's own "Run ALDIA Analysis"
 *     button can retry it;
 *   • findProcessDocument — the linked-document lookup the cards render
 *     from (documents linked by metadata, never a second source of truth);
 *   • buildResponseDraft — the DraftPro prefill (title + content) that
 *     carries the matter context, the record verbatim and the analyzed
 *     response obligations into a new draft.
 *
 * DISCIPLINE (kept from the C1/D2 family): nothing here computes a deadline,
 * re-words legal content or asserts a rule — the document's own dates and
 * ALDIA's flagged timeline are surfaced for counsel to verify; the record
 * keeps the court's own dates. The upload path is the same one the Court
 * Mode capture bar rides (uploadBlobToConvex → addItem('documents')).
 */
import { useMemo } from "react";
import { useMutation } from "convex/react";
import { v4 as uuidv4 } from "uuid";
import { api } from "../../convex/_generated/api";
import type { Document, DocumentCategory, Matter } from "../types";
import { useAuth } from "../contexts/AuthContext";
import { useDataActions, useDataState } from "../contexts/DataContext";
import { useUI } from "../contexts/UIContext";
import { uploadBlobToConvex } from "../utils/convexUpload";
import { lagosToday } from "../utils/lagosDate";
import { fileToDataUrl } from "../utils/courtCapturePdf";

/** The record kind a filed-process document links back to. */
export type ProcessRecordKind = "application" | "order";

/** Chunk 1 (the §7 plan): the extraction provenance an order document may
 *  carry — the text arrived via AI extraction and was HUMAN-REVIEWED on the
 *  record form before the order was saved. OCR is never a certified copy;
 *  this metadata is the honest audit trail of where the record's text came
 *  from (the record itself keeps the lawyer's reviewed text). */
export interface ProcessFilingExtraction {
  provider: "gemini" | "endpoint";
  model: string;
  mode: "text" | "file";
  /** ISO instant of the explicit Accept on the review panel. */
  reviewedAt: string;
  /** The user who accepted the extraction (display name). */
  reviewedBy: string;
  /** True when counsel edited the extracted text before applying it. */
  editedAfterExtraction: boolean;
}

/** The linkage metadata on the document row (the document is the link's
 * home — the record stays the court's own data, never a file pointer). */
export interface ProcessFilingMeta {
  linkedKind: ProcessRecordKind;
  /** The convex _id of the application/order row the document attaches to. */
  linkedRecordId: string;
  /** The record's instrument label, as recorded. */
  instrument: string;
  /** Applications only: 'ours' | 'opposing'. */
  party?: string;
  /** Chunk 1: present when the record's text came from a reviewed extraction. */
  extraction?: ProcessFilingExtraction;
}

/** The document attached to a given Applications & Orders record. */
export function findProcessDocument(
  documents: Document[] | undefined,
  kind: ProcessRecordKind,
  recordId: string
): Document | undefined {
  return (documents || []).find((d) => {
    const meta = (d as any).metadata as ProcessFilingMeta | undefined;
    return (
      meta?.linkedKind === kind &&
      String(meta.linkedRecordId) === String(recordId)
    );
  });
}

/** The ALDIA response-timing steps a linked document's analysis surfaced. */
export function responseStepsOf(doc: Document | undefined): { action: string; rationale?: string; deadline?: string | null }[] {
  const analysis = (doc as any)?.aldiaReport?.processAnalysis;
  const steps = analysis?.recommendedNextSteps;
  return Array.isArray(steps) ? steps : [];
}

/** Resolve the archive category: the firm's Evidence folder when it has
 *  one, else the first category (firms rename/seed their own folders). */
const resolveCategoryId = (categories: DocumentCategory[]): string => {
  const evidence =
    categories.find((c) => c.name?.toLowerCase() === "evidence") ||
    categories.find((c) => c.id === "doc_evidence" || c.id === "doc_orders");
  return evidence?.id || categories[0]?.id || "";
};

/** The filed-process archive + the background ALDIA analysis. */
export function useProcessFiling() {
  const { addToast } = useUI();
  const { addItem, updateItem } = useDataActions();
  const { appState } = useDataState();
  const { currentUser, bearerToken } = useAuth();
  const generateUploadUrl = useMutation(api.myFunctions.generateUploadUrl);

  const categoryId = useMemo(
    () => resolveCategoryId((appState.documentCategories as DocumentCategory[]) || []),
    [appState.documentCategories]
  );

  /** Background ALDIA — the filed-process posture, fire-and-forget, never
   *  blocks the record UX (the same contract as the capture bar's). */
  const runBackgroundAldia = async (docId: string, title: string, file: File, instrument: string) => {
    try {
      const dataUrl = await fileToDataUrl(file, file.type || "application/pdf");
      // DOCX/TXT ride text-mode (PII-redacted); binaries go as the file part.
      const extension = file.name.split(".").pop()?.toLowerCase();
      let extractedContent: string | undefined;
      if (extension === "docx" || extension === "txt") {
        try {
          const { extractContractText } = await import("../utils/contractTextExtractor");
          extractedContent = (await extractContractText(file)).text;
        } catch { /* the file part path still gets a shot */ }
      }
      const { analyzeFiledProcess } = await import("../agents/AdvancedLegalDocumentIntelligenceAgent");
      const analysis = await analyzeFiledProcess(
        {
          title,
          content: extractedContent,
          file: { name: file.name, size: file.size, type: file.type, dataUrl },
        } as Parameters<typeof analyzeFiledProcess>[0],
        instrument
      );
      await updateItem(
        "documents",
        { id: docId, ...analysis, aldiaReport: analysis, analysisState: "complete", analysisCompletedAt: new Date().toISOString() },
        "Document Analysis"
      );
      addToast(`ALDIA read the ${instrument} — response assessment ready.`, { type: "success" });
    } catch {
      // The row keeps its own retry affordance (DocumentDetailView's
      // "Run ALDIA Analysis" button renders for analysisState 'failed').
      await updateItem("documents", { id: docId, analysisState: "failed" }, "Document Analysis").catch(() => undefined);
    }
  };

  /**
   * Archive the document attached to a recorded application/order: upload →
   * the matter's Documents row (linked by metadata) → the background ALDIA
   * filed-process analysis. Returns the doc id (null when the upload fails
   * — the record itself is NEVER blocked by the document).
   */
  const archiveProcessDocument = async (params: {
    matter: Matter;
    file: File;
    meta: ProcessFilingMeta;
  }): Promise<{ docId: string } | null> => {
    const { matter, file, meta } = params;
    try {
      const docId = `process_filing_${uuidv4()}`;
      const row: Record<string, unknown> = {
        firmId: (currentUser?.firmId as string) || "",
        title: file.name.replace(/\.[^.]+$/, ""),
        matterId: matter.id,
        matter: { id: matter.id, title: matter.title },
        categoryId,
        tag: "process-filing",
        dateFiled: lagosToday(),
        file: { name: file.name, size: file.size, type: file.type, filePath: "" },
        assignedUsers: matter.assignedUsers || [],
        source: "upload",
        uploadedBy: currentUser?.id,
        analysisState: "pending",
        isCourtProcess: true,
        litigationStatus: "filed",
        processType: meta.instrument,
        metadata: meta,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const storageId = await uploadBlobToConvex(file, () =>
        generateUploadUrl({ sessionToken: bearerToken ?? undefined })
      );
      await addItem("documents", { ...row, file: { ...(row.file as Record<string, unknown>), storageId } }, row.title as string);
      // Fire-and-forget — the analysis toasts when it lands.
      void runBackgroundAldia(docId, row.title as string, file, meta.instrument);
      return { docId };
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Could not file the document.";
      addToast(`${message} The record itself is saved — attach the document again from the Documents tab when you're back online.`, { type: "error", duration: 6000 });
      return null;
    }
  };

  return { archiveProcessDocument, categoryId };
}

// ─── The DraftPro response prefill ─────────────────────────────────────────

/** The heading vocabulary the Applications & Orders records and the Aldia
 *  assessment share — the headings stay consistent across the record, the
 *  analysis panel and the draft (the brief's terminology-alignment rule). */
export const RESPONSE_DRAFT_HEADINGS = {
  assessment: "Response assessment (verify against the current rules before filing)",
  grounds: "Grounds of opposition",
  affidavit: "Affidavit in support",
  address: "Written address",
} as const;

/**
 * buildResponseDraft — the DraftPro prefill for a response to a recorded
 * application/order: the matter's own caption and parties, the record
 * verbatim, ALDIA's flagged response obligations, and the standard response
 * sections as placeholders. A drafting START — every placeholder says so.
 */
export function buildResponseDraft(params: {
  matter: Matter;
  /** The record's instrument label, as recorded. */
  instrument: string;
  /** The day the record was filed/made. */
  filedOn: string;
  /** Applications only: 'ours' | 'opposing' | null. */
  party?: string | null;
  /** The record's verbatim text, as recorded. */
  description?: string | null;
  /** The court's own return date, as recorded. */
  returnDate?: string | null;
  /** ALDIA's response-timing steps (the linked document's analysis). */
  responseSteps?: { action: string; rationale?: string; deadline?: string | null }[];
}): { draftTitle: string; draftContent: string } {
  const { matter, instrument, filedOn, party, description, returnDate, responseSteps } = params;

  const suitLine = matter.suitNumber || matter.referenceNumber || "";
  const courtLine = matter.court + (matter.judicialDivision ? ` (${matter.judicialDivision})` : "");

  // The parties, from the matter's own party records where present; the
  // matter title is the fallback (it usually carries both sides already).
  const partyLines = (matter.parties || [])
    .filter((p) => p && p.name)
    .map((p) => `${p.name.toUpperCase()}${p.role ? ` — ${p.role}` : ""}`);

  const lines: string[] = [];
  lines.push(`IN THE ${courtLine.toUpperCase()}`);
  if (suitLine) lines.push(`SUIT NO: ${suitLine}`);
  lines.push("");
  lines.push("BETWEEN");
  if (partyLines.length >= 1) {
    lines.push(...partyLines.slice(0, 4).map((l, i) => (i === 0 ? l : `AND\n${l}`)));
  } else {
    lines.push(matter.title);
  }
  lines.push("");
  const partyNote = party === "opposing" ? " (filed by the opposing party)" : party === "ours" ? " (filed by us)" : "";
  lines.push(`RESPONSE TO THE ${(instrument || "process").toUpperCase()} FILED ON ${filedOn}${partyNote}`);
  if (returnDate) lines.push(`Return date as recorded: ${returnDate}`);
  lines.push("");
  if (description && description.trim()) {
    lines.push(`The ${instrument || "process"}, as recorded on the matter, reads:`);
    lines.push(`"${description.trim().slice(0, 1200)}${description.trim().length > 1200 ? "…" : ""}"`);
    lines.push("");
  }
  if (responseSteps && responseSteps.length > 0) {
    lines.push(RESPONSE_DRAFT_HEADINGS.assessment);
    for (const step of responseSteps.slice(0, 6)) {
      const deadline = step.deadline ? ` — flagged deadline: ${step.deadline}` : "";
      lines.push(`• ${step.action}${deadline}`);
    }
    lines.push("");
  }
  lines.push(RESPONSE_DRAFT_HEADINGS.grounds);
  lines.push("1. [Ground of opposition — DraftPro placeholder]");
  lines.push("2. [Ground of opposition — DraftPro placeholder]");
  lines.push("3. [Ground of opposition — DraftPro placeholder]");
  lines.push("");
  lines.push(RESPONSE_DRAFT_HEADINGS.affidavit);
  lines.push("[Deponent and the facts within their knowledge — DraftPro placeholder]");
  lines.push("");
  lines.push(RESPONSE_DRAFT_HEADINGS.address);
  lines.push("[Introduction, issues for determination, argument on each issue, conclusion — DraftPro placeholder]");

  const draftTitle = `Response — ${instrument || "process"} filed ${filedOn} (${matter.title})`;
  return { draftTitle, draftContent: lines.join("\n") };
}
