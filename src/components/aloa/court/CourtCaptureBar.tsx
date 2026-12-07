/**
 * ROUND 54 (owner spec 2026-12-07, Court Mode capture chunk) — the courtroom
 * capture bar on the matter briefing.
 *
 * WHAT IT DOES (one press, never blocking Court Mode):
 *   • CAMERA — multi-page: every shot lands as one page of a single A4 PDF
 *     (photos are compressed before assembly, courtroom-legible, small).
 *   • ATTACH — .pdf / .docx / .txt / .png / .jpg / .jpeg: PDFs pass through
 *     untouched; docx/txt convert to a clean PDF; images join the same PDF
 *     pipeline as the camera.
 *   • INSTANT CREATE PDF + IMMEDIATE ARCHIVE — the file is filed to THIS
 *     matter's Documents (tag 'court-mode-capture') the moment it exists.
 *   • OFFLINE — the PDF is built locally and parked in the IndexedDB capture
 *     queue; the archive + the background ALDIA analysis replay when the
 *     app is back online. The lawyer keeps dictating; nothing blocks.
 *   • ALDIA IN THE BACKGROUND — the analysis runs fire-and-forget after the
 *     archive; a failure sets analysisState 'failed' so the document's own
 *     "Run ALDIA Analysis" button can retry it.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Camera, CheckCircle2, Loader2, Paperclip } from "lucide-react";
import { Button } from "../../ui";
// ROUND 54 (ADR-0004 — no raw form elements): the hidden file pickers use
// the ui/ Input primitive (forwardRef'd, type="file" passthrough).
import { Input as UIInput } from "../../ui";
import type { Document, DocumentCategory, Matter } from "../../../types";
import { useAuth } from "../../../contexts/AuthContext";
import { useDataActions } from "../../../contexts/DataContext";
import { useDataState } from "../../../contexts/DataContext";
import { useUI } from "../../../contexts/UIContext";
import { uploadBlobToConvex } from "../../../utils/convexUpload";
import { lagosToday } from "../../../utils/lagosDate";
import { fileToDataUrl, prepareCaptureFiles } from "../../../utils/courtCapturePdf";
import type { PendingCourtCapture } from "../../../utils/courtCaptureQueue";
import {
  courtCaptureQueueLength,
  courtCaptureQueueSupported,
  listCourtCaptures,
  removeCourtCapture,
} from "../../../utils/courtCaptureQueue";

type CapturePhase = "idle" | "capturing" | "archiving";

/** Resolve the archive category: the firm's Evidence folder when it has
 *  one, else the first category (firms rename/seed their own folders). */
const resolveCategoryId = (categories: DocumentCategory[]): string => {
  const evidence =
    categories.find((c) => c.name?.toLowerCase() === "evidence") ||
    categories.find((c) => c.id === "doc_evidence" || c.id === "doc_orders");
  return evidence?.id || categories[0]?.id || "";
};

interface CourtCaptureBarProps {
  matter: Matter;
}

export const CourtCaptureBar: React.FC<CourtCaptureBarProps> = ({ matter }) => {
  const { addToast, isOnline } = useUI();
  const { addItem, updateItem } = useDataActions();
  const { appState } = useDataState();
  const { currentUser, bearerToken } = useAuth();
  const generateUploadUrl = useMutation(api.myFunctions.generateUploadUrl);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const [phase, setPhase] = useState<CapturePhase>("idle");
  const [queuedCount, setQueuedCount] = useState(0);
  const [lastFiled, setLastFiled] = useState<string | null>(null);

  const categoryId = useMemo(
    () => resolveCategoryId((appState.documentCategories as DocumentCategory[]) || []),
    [appState.documentCategories],
  );

  /** The document row a capture becomes (idempotent client id — a drain
   *  retry can never double-file the same capture). */
  const rowFor = (file: File, id: string): Omit<Document, "id"> => ({
    firmId: (currentUser?.firmId as string) || "",
    title: file.name.replace(/\.[^.]+$/, ""),
    matterId: matter.id,
    matter: { id: matter.id, title: matter.title },
    categoryId,
    tag: "court-mode-capture",
    dateFiled: lagosToday(),
    file: { name: file.name, size: file.size, type: file.type, filePath: "" },
    assignedUsers: matter.assignedUsers || [],
    source: "upload",
    uploadedBy: currentUser?.id,
    analysisState: "pending",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as unknown as Omit<Document, "id">);

  /** Background ALDIA — fire-and-forget, never blocks the archive UX. */
  const runBackgroundAldia = async (docId: string, title: string, file: File) => {
    try {
      const dataUrl = await fileToDataUrl(file, file.type || "application/pdf");
      const { analyzeDocument } = await import("../../../agents/AdvancedLegalDocumentIntelligenceAgent");
      const analysis = await analyzeDocument({
        title,
        content: "",
        file: { name: file.name, size: file.size, type: file.type, dataUrl },
      } as Parameters<typeof analyzeDocument>[0]);
      await updateItem(
        "documents",
        { id: docId, ...analysis, analysisState: "complete", analysisCompletedAt: new Date().toISOString() },
        "Document Analysis",
      );
      if (mountedRef.current) addToast(`ALDIA analysis ready — ${title}.`, { type: "success" });
    } catch {
      // The row keeps its own retry affordance (DocumentDetailView's
      // "Run ALDIA Analysis" button renders for analysisState 'failed').
      await updateItem("documents", { id: docId, analysisState: "failed" }, "Document Analysis").catch(() => undefined);
    }
  };

  /** The online archive: upload → row → background analysis. */
  const archiveOnline = async (file: File, row: Record<string, unknown>, docId: string) => {
    const storageId = await uploadBlobToConvex(file, () => generateUploadUrl({ sessionToken: bearerToken ?? undefined }));
    await addItem("documents", { ...row, file: { ...(row.file as Record<string, unknown>), storageId } }, row.title as string);
    // Fire-and-forget — the toast stream continues while ALDIA works.
    void runBackgroundAldia(docId, row.title as string, file);
  };

  /** One capture selection → PDF(s) → archive (or park offline). */
  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setPhase("capturing");
    try {
      const prepared = await prepareCaptureFiles(files);
      let pdfCreated = false;
      for (const { file, createdPdf } of prepared) {
        pdfCreated = pdfCreated || createdPdf;
        const docId = `court_capture_${uuidv4()}`;
        const row = rowFor(file, docId) as unknown as Record<string, unknown>;
        if (!isOnline) {
          // Park in the IndexedDB capture queue — the drain replays the
          // archive (and the background ALDIA) when connectivity returns.
          const { enqueueCourtCapture } = await import("../../../utils/courtCaptureQueue");
          await enqueueCourtCapture({ id: docId, blob: file, doc: row });
          setQueuedCount((n) => n + 1);
          continue;
        }
        setPhase("archiving");
        await archiveOnline(file, row, docId);
        setLastFiled(file.name);
      }
      if (mountedRef.current) {
        if (isOnline) {
          addToast(
            `${pdfCreated ? "PDF created" : "File captured"} and filed to ${matter.title}'s documents.${prepared.length > 1 ? ` (${prepared.length} files)` : ""}`,
            { type: "success" },
          );
        } else {
          addToast(`Offline — ${prepared.length} capture${prepared.length > 1 ? "s" : ""} queued to file when you reconnect.`, { type: "info", duration: 6000 });
        }
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Could not file the capture.";
      if (mountedRef.current) addToast(message, { type: "error" });
    } finally {
      if (mountedRef.current) setPhase("idle");
    }
  };

  /** The reconnect drain: park → upload → row → analysis → un-park. */
  const drainQueue = async () => {
    if (!courtCaptureQueueSupported()) return;
    const pending: PendingCourtCapture[] = await listCourtCaptures();
    for (const item of pending) {
      try {
        const file = new File([item.blob], (item.doc as { file?: { name?: string } }).file?.name || "capture.pdf", {
          type: item.blob.type || "application/pdf",
        });
        await archiveOnline(file, item.doc, item.id);
        await removeCourtCapture(item.id);
        if (mountedRef.current) {
          addToast(`Filed to ${matter.title}'s documents: ${file.name} (was queued offline).`, { type: "success" });
        }
      } catch {
        // Still offline / the upload failed — the capture stays parked and
        // the next online event retries it.
        break;
      }
    }
    if (mountedRef.current) setQueuedCount(await courtCaptureQueueLength());
  };

  useEffect(() => {
    mountedRef.current = true;
    void courtCaptureQueueLength().then((n) => mountedRef.current && setQueuedCount(n));
    const onOnline = () => void drainQueue();
    window.addEventListener("online", onOnline);
    if (isOnline) void drainQueue();
    return () => {
      mountedRef.current = false;
      window.removeEventListener("online", onOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  const busy = phase !== "idle";

  return (
    <div className="rounded-md border border-hairline bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-center justify-between gap-2">
        <p className="text-2xs font-black uppercase tracking-widest text-subtle">Courtroom capture</p>
        {busy ? (
          <span className="flex items-center gap-1 text-2xs font-semibold text-primary-600 dark:text-primary-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            {phase === "capturing" ? "Creating PDF…" : "Filing…"}
          </span>
        ) : lastFiled ? (
          <span className="flex items-center gap-1 text-2xs font-semibold text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Filed
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-body">
        Snap or attach — it becomes a PDF filed to this matter&apos;s documents. ALDIA analyzes it in the background.
      </p>
      <div className="mt-2 flex items-center gap-2">
        <UIInput
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          multiple
          className="hidden"
          onChange={(e: any) => {
            void handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <UIInput
          ref={fileInputRef}
          type="file"
          accept=".pdf,.docx,.txt,.png,.jpg,.jpeg"
          multiple
          className="hidden"
          onChange={(e: any) => {
            void handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <Button
          variant="secondary"
          size="sm"
          type="button"
          disabled={busy}
          icon={Camera}
          onClick={() => cameraInputRef.current?.click()}
          className="flex-1"
        >
          Camera
        </Button>
        <Button
          variant="secondary"
          size="sm"
          type="button"
          disabled={busy}
          icon={Paperclip}
          onClick={() => fileInputRef.current?.click()}
          className="flex-1"
        >
          Attach files
        </Button>
      </div>
      {queuedCount > 0 ? (
        <p className="mt-2 text-2xs font-semibold text-amber-600 dark:text-amber-400">
          {queuedCount} capture{queuedCount === 1 ? "" : "s"} queued offline — they file automatically when you reconnect.
        </p>
      ) : null}
    </div>
  );
};

export default CourtCaptureBar;
