/**
 * ROUND 1 — Workstream B2: the client wrapper around recordProceeding.
 * ─────────────────────────────────────────────────────────────────────────
 * The single sanctioned client entry to the server transaction
 * (convex/proceedings.ts recordProceeding — the sole writer of a matter's
 * nextAdjournedDate). Every surface that records a court sitting or
 * re-fixes the next date goes through THIS hook; nothing else in src/
 * constructs a nextAdjournedDate write (the B4 static guard enforces it).
 *
 * Identity always travels as the verified bearer sessionToken (the R16
 * identity rule) — never a caller-supplied email.
 */
import { useCallback } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAuth } from "../contexts/AuthContext";

/** The client-side argument shape (auth fields are filled by the hook). */
export type RecordProceedingInput = {
  firmId?: string;
  matterId: string;
  kind?: "sitting" | "refix";
  sittingDate?: string;
  endorsementText: string;
  noteType?: "endorsement" | "user";
  nextAdjournedDate?: string;
  nextAdjournedTime?: string;
  updateMatterNextDate?: boolean;
  purpose?: string;
  appearances?: string;
  addToDiary?: boolean;
  eventType?: string;
  eventTitle?: string;
  source?: string;
  idempotencyKey?: string;
};

export function useRecordProceeding() {
  const recordProceedingMutation = useMutation(api.proceedings.recordProceeding);
  const { currentUser, bearerToken } = useAuth();

  return useCallback(
    async (args: RecordProceedingInput) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to record court proceedings for your firm.");
      }
      return recordProceedingMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: args.firmId ?? currentUser.firmId,
        matterId: args.matterId,
        kind: args.kind,
        sittingDate: args.sittingDate,
        endorsementText: args.endorsementText,
        noteType: args.noteType,
        nextAdjournedDate: args.nextAdjournedDate ?? "",
        nextAdjournedTime: args.nextAdjournedTime,
        updateMatterNextDate: args.updateMatterNextDate,
        purpose: args.purpose,
        appearances: args.appearances,
        addToDiary: args.addToDiary,
        eventType: args.eventType,
        eventTitle: args.eventTitle,
        source: args.source,
        idempotencyKey: args.idempotencyKey,
      } as any);
    },
    [recordProceedingMutation, currentUser, bearerToken]
  );
}
