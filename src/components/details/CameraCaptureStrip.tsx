/**
 * VEGA CHUNK 2 (the §7 scoped plan, 2026-12-20) — the multi-page camera
 * capture strip behind the CourtOrdersCard "Snap pages" action.
 *
 * FLOW: getUserMedia (rear camera) → capture pages one by one into a
 * reorderable strip (move / remove) → compose ONE multi-page PDF
 * (composeCapturePdf) → handed to the parent, which attaches it and feeds
 * the SAME extraction pipeline as every upload (Chunk 1's
 * runCourtOrderExtractionPipeline — one vision call over the whole
 * document; the verbatim contract sees the pages in strip order).
 *
 * DEGRADATION (§7, non-negotiable):
 *   - permission denied  → honest explanation + retry + the file-picker
 *     fallback (the phone's native camera app still feeds the same
 *     pipeline through the normal attachment route);
 *   - no camera / insecure context / busy device → the same fallback;
 *   - compose or capture failures are surfaced as honest errors — never a
 *     fake success; the record form stays editable throughout.
 *
 * The strip WRITES NOTHING: no upload, no mutation — the PDF only becomes
 * an attachment through the parent's sanctioned attachment path, and the
 * extraction only prefills the form through the sanctioned record path.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../ui";
import {
  cameraFailureMessage,
  cameraSupportLevel,
  captureBudgetState,
  captureVideoFrame,
  classifyCameraError,
  composeCapturePdf,
  MAX_CAPTURE_PAGES,
  moveCapturePage,
  removeCapturePage,
  type CameraFailureKind,
  type CapturePage,
} from "../../utils/courtOrderCapture";

interface CameraCaptureStripProps {
  /** The composed multi-page PDF + the page previews (data URLs) that the
   *  review panel renders as the extraction's source pane. */
  onComposed: (file: File, pagePreviews: string[]) => void;
  /** The §7 fallback — the parent opens its hidden file input. */
  onFallbackToFilePicker: () => void;
  onCancel: () => void;
}

type StripPhase = "requesting" | "live" | "denied" | "unavailable";

export const CameraCaptureStrip: React.FC<CameraCaptureStripProps> = ({ onComposed, onFallbackToFilePicker, onCancel }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [phase, setPhase] = useState<StripPhase>("requesting");
  const [failure, setFailure] = useState<CameraFailureKind | null>(null);
  const [pages, setPages] = useState<CapturePage[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const startStream = useCallback(async () => {
    setFailure(null);
    setNotice(null);
    const support = cameraSupportLevel({
      mediaDevices: typeof navigator !== "undefined" ? navigator.mediaDevices : undefined,
      isSecureContext: typeof window !== "undefined" ? window.isSecureContext : undefined,
    });
    if (support === "unavailable") {
      setPhase("unavailable");
      setFailure("camera-error");
      return;
    }
    setPhase("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        try {
          await videoRef.current.play();
        } catch {
          // Autoplay can refuse while the element is still mounting — the
          // stream is live regardless; the frame grab waits for dimensions.
        }
      }
      setPhase("live");
    } catch (error: unknown) {
      stopStream();
      const kind = classifyCameraError(error as { name?: string } | null);
      setFailure(kind);
      setPhase(kind === "denied" ? "denied" : "unavailable");
    }
  }, [stopStream]);

  useEffect(() => {
    void startStream();
    return () => stopStream();
  }, [startStream, stopStream]);

  const capturePage = async () => {
    setNotice(null);
    if (!videoRef.current || phase !== "live") return;
    if (pages.length >= MAX_CAPTURE_PAGES) {
      setNotice(`The strip holds the maximum of ${MAX_CAPTURE_PAGES} pages — remove one before adding another.`);
      return;
    }
    try {
      const page = await captureVideoFrame(videoRef.current);
      setPages((prev) => [...prev, page]);
    } catch (e: unknown) {
      setNotice(e instanceof Error ? e.message : "The page could not be captured — try again.");
    }
  };

  const compose = async () => {
    setNotice(null);
    const budget = captureBudgetState(pages);
    if (!budget.canCompose) {
      setNotice(budget.reason || "Capture at least one page first.");
      return;
    }
    setComposing(true);
    try {
      const file = await composeCapturePdf(pages);
      stopStream();
      onComposed(file, pages.map((p) => p.dataUrl));
    } catch (e: unknown) {
      setNotice(e instanceof Error ? e.message : "The pages could not be composed into a document — try again.");
    } finally {
      setComposing(false);
    }
  };

  const budget = captureBudgetState(pages);
  const stripLabel = pages.length === 1 ? "Use 1 page" : `Use ${pages.length} pages`;

  return (
    <div className="space-y-2 rounded border border-hairline p-2.5 dark:border-zinc-700" data-testid="camera-capture-strip">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5">
          <p className="text-xs font-bold text-strong dark:text-zinc-100">Snap the order pages</p>
          {phase === "live" ? (
            <span className="flex items-center gap-1 text-2xs font-semibold text-emerald-700 dark:text-emerald-400">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" /> camera live
            </span>
          ) : phase === "requesting" ? (
            <span className="flex items-center gap-1 text-2xs text-status-info" role="status">
              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
              starting the camera…
            </span>
          ) : null}
        </div>
        <Button variant="ghost" size="sm" type="button" onClick={() => { stopStream(); onCancel(); }}>
          Cancel
        </Button>
      </div>

      <div className="relative overflow-hidden rounded border border-hairline bg-black dark:border-zinc-700">
        <video
          ref={videoRef}
          className="aspect-video w-full object-contain"
          playsInline
          muted
          aria-label="The order pages, live from the camera"
        />
        {phase === "requesting" ? (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-xs text-zinc-200">
            <span className="flex items-center gap-2" role="status">
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
              Starting the camera…
            </span>
          </div>
        ) : null}
        {(phase === "denied" || phase === "unavailable") && failure ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/75 p-3 text-center">
            <p className="max-w-md text-xs leading-relaxed text-zinc-200" role="alert">{cameraFailureMessage(failure)}</p>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {phase === "denied" ? (
                <Button variant="secondary" size="sm" type="button" onClick={() => void startStream()}>
                  Try camera again
                </Button>
              ) : null}
              <Button variant="secondary" size="sm" type="button" onClick={onFallbackToFilePicker}>
                Attach files instead
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="secondary" size="sm" type="button"
          disabled={phase !== "live" || composing}
          onClick={() => void capturePage()}
          title="Adds the current frame to the strip"
        >
          Capture page
        </Button>
        <Button
          variant="primary" size="sm" type="button"
          disabled={!budget.canCompose || composing}
          onClick={() => void compose()}
          title="Composes the pages, in strip order, into one PDF for AI extraction — you review the result before anything saves"
        >
          {composing ? "Composing…" : stripLabel}
        </Button>
        <Button variant="ghost" size="sm" type="button" disabled={composing} onClick={onFallbackToFilePicker}>
          Attach files instead
        </Button>
        <span className={`text-2xs ${budget.overByteBudget || budget.overPageCap ? "font-semibold text-status-danger" : "text-subtle dark:text-zinc-400"}`}>
          {pages.length} page{pages.length === 1 ? "" : "s"} · {(budget.bytes / 1_000_000).toFixed(1)} MB of 8 MB
        </span>
      </div>

      <p className="text-2xs text-subtle dark:text-zinc-400" aria-live="polite">
        {notice
          ? notice
          : budget.canCompose
            ? "Pages compose in strip order — drag order matters; use the arrows to fix it before composing."
            : "Capture each page of the order in sequence — the pages feed the same AI extraction as uploads, and you always review the result before anything saves."}
      </p>

      {pages.length > 0 ? (
        <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Captured pages, in compose order">
          {pages.map((page, index) => (
            <li key={page.id} className="flex-none">
              <figure className="w-28 space-y-1">
                <img
                  src={page.dataUrl}
                  alt={`Captured page ${index + 1}`}
                  className="h-36 w-28 rounded border border-hairline object-cover dark:border-zinc-700"
                />
                <figcaption className="text-center text-2xs text-subtle dark:text-zinc-400">p.{index + 1}</figcaption>
                <div className="flex items-center justify-center gap-0.5">
                  <Button
                    variant="ghost" size="sm" type="button"
                    disabled={index === 0}
                    onClick={() => setPages((prev) => moveCapturePage(prev, index, index - 1))}
                    aria-label={`Move page ${index + 1} earlier`}
                    title="Move earlier"
                  >
                    ◄
                  </Button>
                  <Button
                    variant="ghost" size="sm" type="button"
                    disabled={index === pages.length - 1}
                    onClick={() => setPages((prev) => moveCapturePage(prev, index, index + 1))}
                    aria-label={`Move page ${index + 1} later`}
                    title="Move later"
                  >
                    ►
                  </Button>
                  <Button
                    variant="ghost" size="sm" type="button"
                    onClick={() => setPages((prev) => removeCapturePage(prev, index))}
                    aria-label={`Remove page ${index + 1}`}
                    title="Remove this page"
                    className="text-rose-600"
                  >
                    ✕
                  </Button>
                </div>
              </figure>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};
