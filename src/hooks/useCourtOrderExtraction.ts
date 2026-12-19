/**
 * VEGA CHUNK 1 (the §7 scoped plan) — the extraction-review hook behind the
 * CourtOrdersCard record form.
 *
 * STATE MACHINE (per §7 item 3 — explicit Accept / Edit before save):
 *   idle → preparing (text-layer probe / storage upload) → extracting (AI)
 *        → review (side-by-side original vs EDITABLE extracted text)
 *        → applied (the reviewed text prefills the form)
 *   any step may fail → error (honest message; manual typing never blocked)
 *
 * DISCIPLINE:
 *   - The hook WRITES NOTHING to any table. The reviewed draft is applied
 *     into the card's own form state and travels through the sanctioned
 *     record path (useRecordCourtOrder) — the sole-writer guard is
 *     untouched and stays truthful.
 *   - The extraction carries provenance (provider / model / mode); the UI
 *     renders it with the standing "never a certified copy" notice, and the
 *     archived document's metadata records that the text was extracted and
 *     human-reviewed (Chunk 1's non-certified rule).
 *   - The AI consent gate (practicepro_ai_consent) is checked by the card
 *     BEFORE run() — same gate as every other AI surface.
 */
import { useCallback, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAuth } from "../contexts/AuthContext";
import {
  runCourtOrderExtractionPipeline,
  type ClientExtractionOutcome,
} from "../utils/courtOrderExtractionClient";
import { uploadBlobToConvex } from "../utils/convexUpload";

export type ExtractionPhase = "idle" | "preparing" | "extracting" | "review" | "applied" | "error";

/** The editable review draft (counsel's Accept / Edit surface, §7 item 3). */
export interface ExtractionDraft {
  text: string;
  orderType: string;
  madeOn: string;
  windowDays: string;
  counting: "days" | "months";
}

const EMPTY_DRAFT: ExtractionDraft = { text: "", orderType: "", madeOn: "", windowDays: "", counting: "days" };

export function useCourtOrderExtraction() {
  const { currentUser, bearerToken } = useAuth();
  const extractAction = useAction(api.courtOrderExtraction.extract);
  const generateUploadUrl = useMutation(api.myFunctions.generateUploadUrl);

  const [phase, setPhase] = useState<ExtractionPhase>("idle");
  const [outcome, setOutcome] = useState<ClientExtractionOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ExtractionDraft>(EMPTY_DRAFT);

  const reset = useCallback(() => {
    setPhase("idle");
    setOutcome(null);
    setError(null);
    setDraft(EMPTY_DRAFT);
  }, []);

  /** Back to idle but keep nothing of the previous review (the card keeps
   *  the attached file — the user can re-run or just type). */
  const discard = reset;

  const run = useCallback(
    async (file: File) => {
      if (currentUser?.email === "demo@practicepro.ng") {
        setPhase("error");
        setError("Sign in with your firm account to use AI extraction.");
        return;
      }
      if (!bearerToken) {
        setPhase("error");
        setError("Your session has expired — sign in again to use AI extraction.");
        return;
      }
      setError(null);
      setOutcome(null);
      setDraft(EMPTY_DRAFT);
      setPhase("preparing");
      try {
        const result = await runCourtOrderExtractionPipeline(file, {
          uploadFile: (f) =>
            uploadBlobToConvex(f, () => generateUploadUrl({ sessionToken: bearerToken ?? undefined })),
          callExtract: (args) =>
            extractAction({ sessionToken: bearerToken ?? undefined, ...args } as Parameters<typeof extractAction>[0]),
        });
        setOutcome(result);
        setDraft({
          text: result.result.verbatimText,
          orderType: result.result.fields.orderType || "",
          madeOn: result.result.fields.madeOn || "",
          windowDays: result.result.fields.windowDays != null ? String(result.result.fields.windowDays) : "",
          counting: result.result.fields.counting || "days",
        });
        setPhase("review");
      } catch (e: unknown) {
        setPhase("error");
        setError(e instanceof Error ? e.message : "The extraction failed — try again, or type / paste the order text manually.");
      }
    },
    [currentUser, bearerToken, extractAction, generateUploadUrl]
  );

  /** Accept: mark the reviewed draft as applied — the card copies it into
   *  its own form state (the record path's input), the provenance rides the
   *  archived document's metadata. */
  const markApplied = useCallback(() => {
    setPhase("applied");
  }, []);

  return {
    phase,
    outcome,
    error,
    draft,
    setDraft,
    run,
    reset,
    discard,
    markApplied,
    /** Shorthand for the busy states the button must disable on. */
    isBusy: phase === "preparing" || phase === "extracting",
  };
}
